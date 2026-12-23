// 地球 2D 矢量地图：Canvas 2D 渲染，纯矢量线条，无位图素材
// 数据：Natural Earth 1:10m 陆地/湖泊/河流/冰川/建成区/公路 + 0.1° 全球高程/水深格网（Mapzen/AWS Terrain Tiles 重采样，真实数据内嵌）
// 等距圆柱投影（Equirectangular）；海拔世界图/视图补丁、云层、晨昏线为缓存图层。
// 多边形掩膜用扫描线光栅化（raster.js），避免 Canvas2D 大面积 evenodd 填充在软件光栅化下的秒级开销。
import { getLandPolygons, getLakePolygons, getRivers, decodeNightCities, getIcePolygons, getUrbanPolygons, getRoads, CITIES, FEATURE_LABELS } from '../data/coastlines.js';

/** 多边形包围盒（按对象缓存，避免每帧重复扫描顶点） */
function polyBBox(poly) {
  if (poly._bb) return poly._bb;
  const o = poly.outer;
  let mnLon = o[0][0], mxLon = o[0][0], mnLat = o[0][1], mxLat = o[0][1];
  for (let i = 1; i < o.length; i++) {
    const x = o[i][0], y = o[i][1];
    if (x < mnLon) mnLon = x; if (x > mxLon) mxLon = x;
    if (y < mnLat) mnLat = y; if (y > mxLat) mxLat = y;
  }
  return (poly._bb = [mnLon, mxLon, mnLat, mxLat]);
}
import { elevationAt, elevationColorLUT, elevationLabel, elevationWorldFast, landElevation, oceanDepth, landFineDetail, seafloorDetail } from '../core/terrain.js';
import { rasterTypes } from './raster.js';
import { subsolarPoint } from '../core/astro.js';
import { helioPositionOf } from '../core/ephemeris.js';
import { mulberry32 } from '../core/astro.js';

const WORLD_W = 2048, WORLD_H = 1024;   // 世界缓存图层分辨率
const DN_W = 1024, DN_H = 512;          // 晨昏线缓存分辨率（0.35°/px，暮光过渡更平滑）
const MAJOR_CITIES = ['北京', '纽约', '伦敦', '东京', '巴黎', '悉尼', '开罗', '莫斯科'];
const ELEV_VIEW_ZOOM = 4.2;    // 缩放超过此值时改用「视图自适应」高程渲染（避免放大世界缓存造成模糊）
const PATCH_MAX_PX = 1800000;  // 视图补丁像素上限（按窗口自适应分辨率）

export class EarthMap {
  constructor(canvas, layers = null, opts = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.layers = layers;
    // offscreen = 作为球面细节纹理源（不上屏、不显示鼠标读数浮标），由 EarthDetail 驱动
    this.offscreen = !!opts.offscreen;
    this.cam = { lon: 105, lat: 30, zoom: 1.5 };
    this.trace = null;
    this.opacity = 0;
    this.mouse = null;
    this.jd = null;              // 当前仿真时刻（App 每帧注入）
    this._dnJd = null;           // 晨昏线缓存对应的时刻
    this.dpr = this.offscreen ? 1 : Math.min(devicePixelRatio, 2);
    this.w = 300; this.h = 150;
    this._nc = null;                 // decodeNightCities 缓存（避免每次绘制重复解码）
    this._ssJd = NaN; this._ss = null; // 当前帧太阳下点缓存
    // ---- 高倍高程补丁：异步分帧任务（draft 0.35 档 / full 1 档），主线程每帧 ≤ ~7 ms ----
    this.quality = 1;                // 期望档位（EarthDetail 每帧注入：交互 0.35 / 静止 1）
    this._job = null;                // 正在分帧计算的补丁任务
    this._elevPatch = null;          // 当前显示的补丁画布
    this._elevMeta = null;           // { baseKey, q, lon, lat, zoom, scale, pw, ph, ms }
    this._worldTypes = null;         // 世界栅格类型图缓存（0 海洋 / 1 陆地 / 2 湖泊 / 3 冰川 / 4 浮冰架）
    this._patchAlt = null;           // 备用画布（后台绘制，完成后交换）
    this._hsBuf = null;
    this._patchDirty = false;        // 新补丁完成通知（EarthDetail 合成窗口纹理后清除）
    this._dnBuiltAt = -1e9;
    if (!this.offscreen) this.resize();
  }

  /** 当前时刻太阳下点缓存（同一 jd 多次图层绘制只算一次星历） */
  solarState(jd) {
    if (this._ss && this._ssJd === jd) return this._ss;
    const e = helioPositionOf('earth', jd);
    const ss = subsolarPoint({ x: -e.x, y: -e.y, z: -e.z }, jd);
    const latR = ss.lat * Math.PI / 180;
    this._ssJd = jd;
    this._ss = {
      lon: ss.lon, lat: ss.lat,
      lonS: ss.lon * Math.PI / 180, latS: latR,
      sl: Math.sin(latR), cl: Math.cos(latR)
    };
    return this._ss;
  }

  layer(id) { return !this.layers || this.layers.get(id); }

  resize(w = innerWidth, h = innerHeight) {
    this.w = w; this.h = h;
    this.canvas.width = w * this.dpr;
    this.canvas.height = h * this.dpr;
    if (!this.offscreen) {
      this.canvas.style.width = w + 'px';
      this.canvas.style.height = h + 'px';
    }
  }

  /**
   * 球面细节窗口：中心经纬度 + 像素尺寸 + 每度像素数（等距圆柱，各向同性）。
   * 注意：离屏画布保持固定 MAX 尺寸，只把窗口绘制在上/左子矩形（tw×th），
   * 避免 Canvas 改尺寸导致 WebGL 纹理不可变存储无法刷新（纹理内容更新失效）。
   */
  setWindow(cLon, cLat, tw, th, pxPerDeg) {
    this.w = tw; this.h = th;
    this.cam.lon = cLon; this.cam.lat = cLat;
    this.cam.zoom = pxPerDeg * 360 / Math.min(tw, th);
    this.opacity = 1;
  }

  /** 每弧度多少屏幕像素 */
  get pxPerRad() { return Math.min(this.w, this.h) / (Math.PI * 2) * this.cam.zoom; }

  /** 每像素代表多少米（当前中心纬度） */
  get metersPerPixel() {
    const pxPerDeg = this.pxPerRad * Math.PI / 180;
    return 111320 * Math.max(0.02, Math.cos(this.cam.lat * Math.PI / 180)) / pxPerDeg;
  }

  /** 经纬度 -> 屏幕像素（经度差按 ±180° 归一，跨日界线窗口内城市/标注/灯光不丢失） */
  project(lon, lat) {
    const s = this.pxPerRad * Math.PI / 180;
    let dLon = lon - this.cam.lon;
    dLon = ((dLon + 540) % 360) - 180;
    return [
      this.w / 2 + dLon * s,
      this.h / 2 - (lat - this.cam.lat) * s
    ];
  }

  /** 屏幕像素 -> 经纬度 */
  unproject(px, py) {
    const s = this.pxPerRad * Math.PI / 180;
    return [
      (px - this.w / 2) / s + this.cam.lon,
      -(py - this.h / 2) / s + this.cam.lat
    ];
  }

  zoomBy(factor, px = this.w / 2, py = this.h / 2) {
    const [lon0, lat0] = this.unproject(px, py);
    this.cam.zoom = Math.max(0.75, Math.min(220000, this.cam.zoom * factor));
    const [lon1, lat1] = this.unproject(px, py);
    this.cam.lon += lon0 - lon1;
    this.cam.lat += lat0 - lat1;
    this.clampCam();
  }

  panBy(dx, dy) {
    const s = this.pxPerRad * Math.PI / 180;
    this.cam.lon -= dx / s;
    this.cam.lat += dy / s;
    this.clampCam();
  }

  clampCam() {
    this.cam.lat = Math.max(-85, Math.min(85, this.cam.lat));
    if (this.cam.lon > 180) this.cam.lon -= 360;
    if (this.cam.lon < -180) this.cam.lon += 360;
  }

  flyTo(lon, lat, zoom = 40) {
    // 经度取最短路径
    let fromLon = this.cam.lon;
    let d = lon - fromLon;
    while (d > 180) d -= 360;
    while (d < -180) d += 360;
    this.trace = {
      from: { ...this.cam },
      to: { lon: fromLon + d, lat, zoom },
      t: 0, dur: 1.15
    };
  }

  update(dt) {
    if (!this.trace) return;
    this.trace.t += dt / this.trace.dur;
    const t = Math.min(1, this.trace.t);
    const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
    const { from, to } = this.trace;
    this.cam.lon = from.lon + (to.lon - from.lon) * e;
    this.cam.lat = from.lat + (to.lat - from.lat) * e;
    this.cam.zoom = Math.exp(Math.log(from.zoom) + (Math.log(to.zoom) - Math.log(from.zoom)) * e);
    if (t >= 1) {
      this.trace = null;
      this.clampCam();
    }
  }

  // ---------- 世界空间缓存图层 ----------

  /** 世界栅格类型图（扫描线光栅化，0 海洋 / 1 陆地 / 2 湖泊 / 3 冰川冰盖 / 4 浮冰架） */
  buildWorldTypes(w = WORLD_W, h = WORLD_H) {
    if (this._worldTypes && this._worldTypes.w === w && this._worldTypes.h === h) return this._worldTypes.types;
    const types = new Uint8Array(w * h);
    const ax = w / 360, bx = w / 2, ay = -h / 180, by = h / 2;
    rasterTypes(types, w, h, getLandPolygons(), ax, bx, ay, by, 1, w);
    rasterTypes(types, w, h, getLakePolygons(), ax, bx, ay, by, 2, w);
    rasterTypes(types, w, h, getIcePolygons(), ax, bx, ay, by, (p) => (p.shelf ? 4 : 3), w);
    this._worldTypes = { w, h, types };
    return types;
  }

  /** 海拔分层设色世界图（一次性生成，真实 0.1° 高程 + 山体阴影；单遍采样、按类型设色） */
  buildElevationWorld() {
    if (this._elevWorld) return this._elevWorld;
    const w = WORLD_W, h = WORLD_H;
    const types = this.buildWorldTypes(w, h);
    const world = document.createElement('canvas');
    world.width = w; world.height = h;
    const c = world.getContext('2d');
    const img = c.createImageData(w, h);
    const d = img.data;
    const hs = new Float32Array(w * h);   // 带符号高程缓存（陆地/冰 ≥0，海洋 ≤0），兼作山体阴影
    const lut = elevationColorLUT();
    const landLut = lut.land, seaLut = lut.sea;
    // 第一遍：逐像素快速高程采样（双线性 + 2 倍频程细节，与世界图 20 km/px 尺度匹配）
    for (let y = 0; y < h; y++) {
      const lat = 90 - (y + 0.5) / h * 180;
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const tp = types[row + x];
        if (tp === 2 || tp === 4) { hs[row + x] = 0; continue; }
        const lon = (x + 0.5) / w * 360 - 180;
        hs[row + x] = elevationWorldFast(lon, lat, tp);
      }
    }
    // 第二遍：设色 + 山体阴影
    for (let y = 0; y < h; y++) {
      const row = y * w;
      const ym = (y > 0 ? y - 1 : 0) * w, yp = (y < h - 1 ? y + 1 : h - 1) * w;
      for (let x = 0; x < w; x++) {
        const idx = row + x, i = idx * 4;
        const tp = types[idx];
        let cr, cg, cb, shade = 1;
        if (tp === 2) {
          cr = 24 + 0.9 * ((seaLut[0] >> 16) & 255);
          cg = 52 + 0.9 * ((seaLut[0] >> 8) & 255);
          cb = 76 + 0.9 * (seaLut[0] & 255);
        } else {
          const h0 = hs[idx];
          const xm = x > 0 ? idx - 1 : idx, xp = x < w - 1 ? idx + 1 : idx;
          if (tp === 3 || tp === 4) {
            const xl = hs[xm] > 0 ? hs[xm] : 0, xr = hs[xp] > 0 ? hs[xp] : 0;
            const yu = hs[ym + x] > 0 ? hs[ym + x] : 0, yd = hs[yp + x] > 0 ? hs[yp + x] : 0;
            cr = 229; cg = 241; cb = 250;
            if (tp === 4) { cr = 212; cg = 231; cb = 243; }
            shade = Math.max(0.72, Math.min(1.18, 1 + ((xl - xr) + (yu - yd)) * 0.0009));
          } else if (tp === 1) {
            const xl = hs[xm] > 0 ? hs[xm] : 0, xr = hs[xp] > 0 ? hs[xp] : 0;
            const yu = hs[ym + x] > 0 ? hs[ym + x] : 0, yd = hs[yp + x] > 0 ? hs[yp + x] : 0;
            const packed = landLut[h0 >= 6400 ? 6400 : (h0 <= 0 ? 0 : h0 | 0)];
            cr = (packed >> 16) & 255; cg = (packed >> 8) & 255; cb = packed & 255;
            shade = Math.max(0.58, Math.min(1.28, 1 + ((xl - xr) + (yu - yd)) * 0.0011));
          } else {
            const packed = seaLut[h0 <= -12000 ? 12000 : (h0 >= 0 ? 0 : (-h0) | 0)];
            cr = (packed >> 16) & 255; cg = (packed >> 8) & 255; cb = packed & 255;
          }
        }
        d[i] = Math.min(255, cr * shade);
        d[i + 1] = Math.min(255, cg * shade);
        d[i + 2] = Math.min(255, cb * shade);
        d[i + 3] = 255;
      }
    }
    c.putImageData(img, 0, 0);
    this._elevWorld = world;
    return world;
  }

  /** 云层世界图（确定性斑块） */
  buildCloudWorld() {
    if (this._cloudWorld) return this._cloudWorld;
    const w = WORLD_W, h = WORLD_H;
    const world = document.createElement('canvas');
    world.width = w; world.height = h;
    const c = world.getContext('2d');
    const rnd = mulberry32(998877);
    const n = 420;
    for (let i = 0; i < n; i++) {
      const lon = rnd() * 360 - 180;
      // 纬度分布稍向赤道/中纬集中
      const lat = Math.sin((rnd() - 0.5) * Math.PI) * 85;
      const x = (lon + 180) / 360 * w;
      const y = (90 - lat) / 180 * h;
      const r = 10 + rnd() * 60;
      const a = 0.05 + rnd() * 0.13;
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, `rgba(255,255,255,${a})`);
      g.addColorStop(0.6, `rgba(250,252,255,${a * 0.4})`);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g;
      // 横向拉长，模拟纬向云带
      c.save();
      c.translate(x, y); c.scale(2.2, 0.85); c.translate(-x, -y);
      c.fillRect(x - r, y - r, r * 2, r * 2);
      c.restore();
    }
    this._cloudWorld = world;
    return world;
  }

  /**
   * 昼夜晨昏线世界缓存：按太阳下点计算每像素太阳高度角，夜面压暗。
   * 仿真时刻变化超过 ~7 分钟才重算（jd 播放时每帧变化，缓存按需刷新）。
   */
  buildDayNightWorld(jd) {
    if (this._dnWorld && this._dnJd !== null && Math.abs(jd - this._dnJd) < 0.005) return this._dnWorld;
    // 仿真时间高速播放时限制重建频率（≥120 ms 一次），避免逐帧重算晨昏线造成卡顿
    const nowMs = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    if (this._dnWorld && nowMs - this._dnBuiltAt < 120) return this._dnWorld;
    this._dnBuiltAt = nowMs;
    const w = DN_W, h = DN_H;
    const st = this.solarState(jd);
    const lonS = st.lonS, sl = st.sl, cl = st.cl;

    const world = this._dnWorld || document.createElement('canvas');
    world.width = w; world.height = h;
    const c = world.getContext('2d');
    const img = c.createImageData(w, h);
    const d = img.data;
    for (let y = 0; y < h; y++) {
      const lat = 90 - (y + 0.5) / h * 180;
      const la = lat * Math.PI / 180;
      const slat = Math.sin(la), clat = Math.cos(la);
      const cosZBase = sl * slat;                       // 与经度无关部分
      for (let x = 0; x < w; x++) {
        const lon = (x + 0.5) / w * 360 - 180;
        const dLon = lon * Math.PI / 180 - lonS;
        const cosZ = cosZBase + cl * clat * Math.cos(dLon);   // 太阳高度角余弦
        // 夜面压暗 + 晨昏线暮光带：太阳高度 -3°~-12° 之间偏暖橙，深夜为冷暗蓝
        const night = cosZ < 0 ? Math.min(1, -cosZ / 0.30) : 0;
        const twx = (cosZ + 0.055) / 0.075;
        const tw = Math.exp(-twx * twx);   // 高斯暮光带（中心约太阳高度 -3°）
        const a = Math.min(0.80, Math.pow(night, 0.72) * 0.66 + tw * 0.15);
        const i = (y * w + x) * 4;
        d[i] = 4 + tw * 208;
        d[i + 1] = 8 + tw * 74;
        d[i + 2] = 22 + tw * 22;
        d[i + 3] = Math.round(a * 255);
      }
    }
    c.putImageData(img, 0, 0);
    this._dnJd = jd;
    this._dnWorld = world;
    return world;
  }

  /** 夜面城市灯光（屏幕空间绘制，半径固定像素，避免高倍缩放下光晕被放大成整屏色块） */
  drawNightLights(ctx) {
    if (this.jd == null) return;
    const st = this.solarState(this.jd);
    const lonS = st.lonS, sl = st.sl, cl = st.cl;
    const z = this.cam.zoom;
    // 低倍时城市光斑代表都市圈光晕；随缩放收缩为点状光斑（高倍下半径下限 1.4 px 保持锐利），并提升点亮度
    const rGlow = Math.min(38, 4.2 + z * 1.3);
    const zk = z > 2.5 ? Math.pow(2.5 / z, 0.95) : 1;
    const rMax = Math.max(1.4, rGlow * zk);
    const aScale = z > 3 ? Math.min(1.9, Math.pow(z / 3, 0.3)) : 1;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    // 预渲染光晕贴图（替代每城每帧创建径向渐变，12000 城下每帧成本大幅下降）
    let sp = this._glowSprite;
    if (!sp) {
      sp = this._glowSprite = document.createElement('canvas');
      sp.width = sp.height = 32;
      const sc = sp.getContext('2d');
      const g = sc.createRadialGradient(16, 16, 0, 16, 16, 16);
      g.addColorStop(0, 'rgba(255,210,138,1)');
      g.addColorStop(0.38, 'rgba(255,192,116,0.55)');
      g.addColorStop(1, 'rgba(255,180,100,0)');
      sc.fillStyle = g;
      sc.fillRect(0, 0, 32, 32);
    }
    const nc = this._nc || (this._nc = decodeNightCities());
    const d2r = Math.PI / 180;
    for (let i = 0; i < nc.length; i += 3) {
      const lon = nc[i], lat = nc[i + 1], pw = nc[i + 2];
      const [x, y] = this.project(lon, lat);
      if (x < -rMax || x > this.w + rMax || y < -rMax || y > this.h + rMax) continue;
      const dLon = lon * d2r - lonS;
      const cosZ = sl * Math.sin(lat * d2r) + cl * Math.cos(lat * d2r) * Math.cos(dLon);
      const night = Math.max(0, Math.min(1, (-cosZ) / 0.12));
      if (night <= 0.02) continue;
      const r = rMax * (0.30 + pw * 0.72);
      // 小半径光点因贴图缩放采样损失亮度，按面积补偿，保持点状光源的观感与能量
      const comp = Math.max(1, Math.min(1.9, 3.0 / r));
      const a = (0.075 + pw * 0.32) * night * this.opacity * aScale * 0.92 * comp;
      ctx.globalAlpha = Math.min(1, a);
      ctx.drawImage(sp, x - r, y - r, r * 2, r * 2);
    }
    ctx.restore();
  }

  /** 将世界空间图层按当前相机精确绘制（支持经度环绕） */
  drawWorldLayer(ctx, img, alpha) {
    const s = this.pxPerRad * Math.PI / 180;      // px / deg
    const widthPx = 360 * s, heightPx = 180 * s;
    const yTop = this.h / 2 - (90 - this.cam.lat) * s;
    const k0 = Math.floor((this.cam.lon - 180) / 360);
    ctx.globalAlpha = this.opacity * alpha;
    for (let k = k0 - 1; k <= k0 + 2; k++) {
      const xLeft = (this.w / 2 + (-180 + 360 * k - this.cam.lon) * s);
      if (xLeft > this.w || xLeft + widthPx < 0) continue;
      ctx.drawImage(img, xLeft, yTop, widthPx, heightPx);
    }
    ctx.globalAlpha = this.opacity;
  }

  // ---------- 主渲染 ----------

  render() {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.clearRect(0, 0, this.w, this.h);
    ctx.globalAlpha = this.opacity;
    if (this.opacity <= 0.001) { ctx.globalAlpha = 1; return; }

    // 海洋底色（随纬度略有明暗）
    const bg = ctx.createLinearGradient(0, 0, 0, this.h);
    bg.addColorStop(0, '#08172b');
    bg.addColorStop(0.5, '#0a2138');
    bg.addColorStop(1, '#08172b');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, this.w, this.h);

    if (this.layer('elevation')) {
      if (this.cam.zoom >= ELEV_VIEW_ZOOM) {
        // 低分辨率世界图兜底 + 高精度视图补丁叠加
        this.drawWorldLayer(ctx, this.buildElevationWorld(), 0.86);
        this.drawElevationView(ctx);
      } else {
        this.drawWorldLayer(ctx, this.buildElevationWorld(), 0.86);
      }
    }
    if (this.layer('graticule')) this.drawGraticule(ctx);
    if (this.layer('coast')) this.drawLand(ctx);
    // 河流与冰面绘制在陆地填色之后，否则关闭海拔图层时会被不透明陆地色覆盖
    if (this.layer('rivers')) this.drawRivers(ctx);
    if (this.layer('ice')) this.drawIce(ctx);
    if (this.layer('clouds')) {
      // 云层为世界空间缓存图：放大后会被拉伸成大片模糊色块，故随缩放淡出并在高倍下停用
      const cz = this.cam.zoom;
      if (cz < 8) this.drawWorldLayer(ctx, this.buildCloudWorld(), 0.5 * Math.max(0, 1 - Math.max(0, cz - 3) / 5));
    }
    if (this.layer('dayNight') && this.jd != null) {
      this.drawWorldLayer(ctx, this.buildDayNightWorld(this.jd), 1);
      this.drawNightLights(ctx);
    }
    // 人造地物（路网/建成区）绘制在晨昏线遮罩之后：夜面以自发光色呈现，昼面呈自然色
    if (this.layer('roads')) this.drawRoads(ctx);
    if (this.layer('urban')) this.drawUrban(ctx);
    if (this.layer('places')) this.drawLabels(ctx);
    if (this.layer('cities')) this.drawCities(ctx);
    this.drawCursorElevation(ctx);

    ctx.globalAlpha = 1;
  }

  // ---------- 视图自适应高程渲染（高倍缩放，异步分帧） ----------
  /** 当前补丁对应的相机/窗口键（固定窗口中心，因此平移不会触发重建） */
  patchBaseKey() {
    return `${this.cam.lon.toFixed(5)}|${this.cam.lat.toFixed(5)}|${this.cam.zoom.toFixed(5)}|${this.w}x${this.h}`;
  }

  /** 是否需要（升级）补丁：期望档位 vs 当前显示/正在构建 */
  patchNeedsUpgrade() {
    const baseKey = this.patchBaseKey();
    const q = this.quality >= 0.99 ? 1 : 0.35;
    const meta = this._elevMeta;
    if (meta && meta.baseKey === baseKey && meta.q >= q - 0.01) return false;
    const wantQ = (meta && meta.baseKey === baseKey) ? q : 0.35;
    const j = this._job;
    if (j && j.baseKey === baseKey && j.q === wantQ) return false;
    return true;
  }

  consumePatchDirty() { const d = this._patchDirty; this._patchDirty = false; return d; }

  drawElevationView(ctx) {
    const baseKey = this.patchBaseKey();
    const qDes = this.quality >= 0.99 ? 1 : 0.35;
    const meta = this._elevMeta;
    const satisfied = meta && meta.baseKey === baseKey && meta.q >= qDes - 0.01;
    if (!satisfied) {
      // 新窗口首次先给 draft 档（快速出图），静止后再升级 full 档
      const wantQ = (meta && meta.baseKey === baseKey) ? qDes : 0.35;
      const j = this._job;
      if (!j || j.baseKey !== baseKey || j.q !== wantQ) this.startPatchJob(baseKey, wantQ);
    }
    const m = this._elevMeta;
    if (!m || !this._elevPatch) return;
    const s = this.pxPerRad * Math.PI / 180;
    const dx = (m.lon - this.cam.lon) * s * m.scale;
    const dy = (this.cam.lat - m.lat) * s * m.scale;
    ctx.globalAlpha = this.opacity * 0.86;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this._elevPatch, dx, dy, m.pw / m.scale, m.ph / m.scale);
    ctx.globalAlpha = this.opacity;
  }

  /** 建立补丁任务：同步只做矢量掩膜（快），逐像素高程采样/设色由 stepPatch 分帧完成 */
  startPatchJob(baseKey, q) {
    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const budget = PATCH_MAX_PX * (q < 0.99 ? 0.35 : 1);
    const scale = Math.min(1.4, Math.sqrt(budget / Math.max(1, this.w * this.h)));
    const pw = Math.max(4, Math.ceil(this.w * scale));
    const ph = Math.max(4, Math.ceil(this.h * scale));

    // 1) 矢量陆海/湖泊/冰面类型图（扫描线光栅化，补丁分辨率；含湖泊洞与经度环绕副本）
    const types = new Uint8Array(pw * ph);
    const s = this.pxPerRad * Math.PI / 180;      // 屏幕 px / 度
    const k = s * scale;                          // 补丁 px / 度
    const ax = k, bx = (this.w / 2 - this.cam.lon * s) * scale;
    const ay = -k, by = (this.h / 2 + this.cam.lat * s) * scale;
    rasterTypes(types, pw, ph, getLandPolygons(), ax, bx, ay, by, 1, 360 * k);
    rasterTypes(types, pw, ph, getLakePolygons(), ax, bx, ay, by, 2, 360 * k);
    rasterTypes(types, pw, ph, getIcePolygons(), ax, bx, ay, by, (p) => (p.shelf ? 4 : 3), 360 * k);

    let alt = this._patchAlt;
    if (!alt) alt = this._patchAlt = document.createElement('canvas');
    alt.width = pw; alt.height = ph;
    const pc = alt.getContext('2d');
    const img = pc.createImageData(pw, ph);
    let hs = this._hsBuf;
    if (!hs || hs.length < pw * ph) hs = this._hsBuf = new Float32Array(pw * ph);

    this._job = {
      baseKey, q, lon: this.cam.lon, lat: this.cam.lat, zoom: this.cam.zoom,
      pw, ph, scale, types, hs, img, alt, pc,
      phase: 0, row: 0, t0: now
    };
  }

  /** 每帧推进补丁任务（App.loop 调用）：时间片内完成若干行，全部完成后交换补丁并置脏 */
  stepPatch(budgetMs = 7) {
    const j = this._job;
    if (!j) return;
    const pnow = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const t0 = pnow();
    const pw = j.pw, ph = j.ph, scale = j.scale, types = j.types, hs = j.hs, d = j.img.data;
    const s = this.pxPerRad * Math.PI / 180;
    const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
    const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };

    // ---- 阶段 0：逐像素真实高程采样（双三次格网 + 细节噪声，按类型分支） ----
    if (j.phase === 0) {
      const cellDeg = 1 / (s * scale);
      while (j.row < ph) {
        const y = j.row;
        const lat = this.cam.lat - ((y + 0.5) / scale - this.h / 2) / s;
        const laOk = Math.max(-89.99, Math.min(89.99, lat));
        const mpp = cellDeg * 111320 * Math.max(0.02, Math.cos(laOk * Math.PI / 180));
        const base = y * pw;
        for (let x = 0; x < pw; x++) {
          const lonRaw = this.cam.lon + ((x + 0.5) / scale - this.w / 2) / s;
          const lon = ((lonRaw + 540) % 360) - 180;
          const tp = types[base + x];
          if (tp === 2 || tp === 4) {
            hs[base + x] = 0;                       // 湖泊 / 浮冰架：海平面
          } else if (tp === 3) {
            const b = landElevation(lon, laOk);
            hs[base + x] = b + landFineDetail(lon, laOk, b, mpp) * 0.28;
          } else if (tp === 1) {
            const b = landElevation(lon, laOk);
            hs[base + x] = b + landFineDetail(lon, laOk, b, mpp);
          } else {
            const b = oceanDepth(lon, laOk);
            hs[base + x] = b + seafloorDetail(lon, laOk, b, mpp);
          }
        }
        j.row++;
        if (pnow() - t0 >= budgetMs) return;
      }
      j.phase = 1; j.row = 0;
    }

    // ---- 阶段 1：分层设色 + 山体阴影 + 裸岩/雪线 + 冰川/冰盖 ----
    if (j.phase === 1) {
      const cellDeg = 1 / (s * scale);
      const lut = elevationColorLUT();
      const landLut = lut.land, seaLut = lut.sea;
      const LAKE_R = 51, LAKE_G = 131, LAKE_B = 202;
      while (j.row < ph) {
        const y = j.row;
        const lat = this.cam.lat - ((y + 0.5) / scale - this.h / 2) / s;
        const laRad = lat * Math.PI / 180;
        const rowMpp = cellDeg * 111320 * Math.max(0.02, Math.cos(laRad));
        const polar = Math.max(0, Math.min(1, (Math.abs(lat) - 66) / 12));
        const absLat = Math.abs(lat);
        // 雪线：低纬约 5500 m，随纬度升高按 110 m/° 下降（46° 约 3200 m、60° 约 1700 m）
        const snowline = absLat <= 25 ? 5500 : Math.max(0, 5500 - (absLat - 25) * 110);
        const base = y * pw;
        for (let x = 0; x < pw; x++) {
          const i = (base + x) * 4;
          const tp = types[base + x];
          let cr, cg, cb; let shade = 1;
          const h = hs[base + x];
          const xm = x > 0 ? x - 1 : 0, xp = x < pw - 1 ? x + 1 : pw - 1;
          const ym = y > 0 ? y - 1 : 0, yp = y < ph - 1 ? y + 1 : ph - 1;
          const xl = hs[base + xm], xr = hs[base + xp];
          const yu = hs[ym * pw + x], yd = hs[yp * pw + x];
          // 坡度（无量纲，m/m，x 向东、y 向南）
          const gx = (xr - xl) / (2 * rowMpp);
          const gy = (yd - yu) / (2 * rowMpp);
          const slope = Math.sqrt(gx * gx + gy * gy);
          if (tp === 2) {
            cr = LAKE_R; cg = LAKE_G; cb = LAKE_B;
          } else if (tp === 3 || tp === 4) {
            const curv = (xl + xr + yu + yd - 4 * h) / (4 * rowMpp);
            const sun = clamp01(0.5 - (gx + gy) * 1.8 + curv * 0.95);
            const sr = 158 + 97 * sun, sg = 180 + 74 * sun, sb = 214 + 38 * sun;
            if (tp === 4) {
              // 浮冰架：偏蓝灰的平坦冰面，陡坎处透出淡蓝冰裂隙
              shade = 1 + Math.max(-0.2, Math.min(0.22, -(gx + gy) * 0.34)) + Math.max(-0.08, Math.min(0.07, curv * 0.3));
              shade = Math.max(0.74, Math.min(1.2, shade));
              const crev = smooth(0.25, 1.1, slope) * 0.45;
              cr = 212 + (150 - 212) * crev; cg = 232 + (196 - 232) * crev; cb = 244 + (229 - 244) * crev;
            } else {
              // 冰川/冰盖：按真实高程与坡度决定冰雪覆盖——高纬冰盖与极高海拔为冰雪，
              // 冰川末端、冰缘与陡崖露出裸岩；冰雪面按坡度做强烈明暗（受光暖白、背阴冷蓝）
              const lc = landLut[h <= 0 ? 0 : h >= 6400 ? 6400 : h | 0];
              let lr = (lc >> 16) & 255, lg = (lc >> 8) & 255, lb = lc & 255;
              const rock = smooth(0.58, 1.6, slope) * 0.58;
              if (rock > 0.01) {
                lr += (Math.min(206, 116 + h * 0.016) - lr) * rock;
                lg += (Math.min(196, 108 + h * 0.014) - lg) * rock;
                lb += (Math.min(186, 98 + h * 0.012) - lb) * rock;
              }
              const cover = Math.max(smooth(60, 68, absLat), smooth(1800, 3600, h)) * (1 - 0.5 * smooth(1.0, 2.2, slope));
              const crev = smooth(0.55, 1.5, slope) * 0.35;
              const ir = sr + (150 - sr) * crev, ig = sg + (196 - sg) * crev, ib = sb + (229 - sb) * crev;
              cr = lr + (ir - lr) * cover; cg = lg + (ig - lg) * cover; cb = lb + (ib - lb) * cover;
              shade = 1 + Math.max(-0.34, Math.min(0.36, -(gx + gy) * 0.85)) + Math.max(-0.1, Math.min(0.09, curv * 0.6));
              shade = Math.max(0.62, Math.min(1.3, shade));
            }
          } else if (tp === 1) {
            const lc = landLut[h <= 0 ? 0 : h >= 6400 ? 6400 : h | 0];
            cr = (lc >> 16) & 255; cg = (lc >> 8) & 255; cb = lc & 255;
            // 西北向照明 + 沟谷环境遮蔽（凹处压暗、山脊提亮）
            const illum = -(gx + gy) * 1.15;
            const curv = (xl + xr + yu + yd - 4 * h) / (4 * rowMpp);
            shade = 1 + Math.max(-0.44, Math.min(0.48, illum)) + Math.max(-0.15, Math.min(0.13, curv * 0.85));
            shade = Math.max(0.5, Math.min(1.42, shade));
            // 裸岩：很陡的坡面（约 30° 以上）植被难以附着，向岩灰色轻微过渡
            const rock = smooth(0.58, 1.6, slope) * 0.58;
            if (rock > 0.01) {
              const rr = Math.min(206, 116 + h * 0.016);
              const rg = Math.min(196, 108 + h * 0.014);
              const rb = Math.min(186, 98 + h * 0.012);
              cr += (rr - cr) * rock; cg += (rg - cg) * rock; cb += (rb - cb) * rock;
            }
            // 雪线：只覆盖雪线以上的山脊与平缓面；阴坡（冬半球偏北坡）雪线更低，阳坡更高
            const aspect = Math.max(-1, Math.min(1, -gy * 3.2)) * (lat >= 0 ? -1 : 1);
            const snowH = snowline + aspect * 420;
            if (h > snowH - 180) {
              // 宽过渡带（约 900 m）+ 坡度抑制，避免细部起伏把雪线撕成锯齿状噪点
              const snow = smooth(snowH - 180, snowH + 720, h) * (1 - 0.72 * smooth(0.95, 2.2, slope));
              if (snow > 0.01) {
                // 积雪自身的光照响应：受光暖白、背阴冷蓝（雪面高反照率，明暗对比强于裸地）
                const sun = clamp01(0.5 - (gx + gy) * 1.9 + curv * 0.95);
                const sr = 158 + 97 * sun, sg = 180 + 74 * sun, sb = 214 + 38 * sun;
                const sw = snow * 0.94;
                cr += (sr - cr) * sw; cg += (sg - cg) * sw; cb += (sb - cb) * sw;
              }
            }
            if (polar > 0) {
              const w = polar * 0.88;
              cr += (238 - cr) * w; cg += (243 - cg) * w; cb += (250 - cb) * w;
            }
          } else {
            const sc = seaLut[h >= 0 ? 0 : h <= -12000 ? 12000 : (-h) | 0];
            cr = (sc >> 16) & 255; cg = (sc >> 8) & 255; cb = sc & 255;
            // 海底地形阴影：极弱的方向光照，保留水深设色为主
            shade = Math.max(0.84, Math.min(1.16, 1 - (gx + gy) * 0.32));
          }
          d[i] = cr * shade;
          d[i + 1] = cg * shade;
          d[i + 2] = cb * shade;
          d[i + 3] = 255;
        }
        j.row++;
        if (pnow() - t0 >= budgetMs) return;
      }
      // 完成：写入备用画布并交换为当前补丁
      j.pc.putImageData(j.img, 0, 0);
      const old = this._elevPatch;
      this._elevPatch = j.alt;
      this._patchAlt = old;
      this._elevMeta = {
        key: `${j.baseKey}|q${j.q}`, baseKey: j.baseKey, q: j.q,
        lon: j.lon, lat: j.lat, zoom: j.zoom, scale: j.scale, pw: j.pw, ph: j.ph,
        ms: pnow() - j.t0
      };
      this._job = null;
      this._patchDirty = true;
    }
  }

  /** 真实河流（Natural Earth 1:10m 中心线）：按缩放自适应线宽与透明度，高倍下可见真实河曲 */
  drawRivers(ctx) {
    const z = this.cam.zoom;
    const s = this.pxPerRad * Math.PI / 180;
    const halfLon = (this.w / 2) / s + 1;
    const latTop = this.cam.lat + (this.h / 2) / s + 1;
    const latBot = this.cam.lat - (this.h / 2) / s - 1;
    const a = Math.min(0.60, 0.22 + Math.log10(Math.max(1, z)) * 0.13);
    const baseW = z < 3 ? 0.55 : z < 15 ? 0.8 : z < 120 ? 1.05 : 1.35;
    const minPx = z > 60 ? 0.3 : z > 12 ? 0.6 : 1.0;
    const rivers = getRivers();
    ctx.save();
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.strokeStyle = `rgba(100,166,218,${a})`;
    for (let r = 0; r < rivers.length; r++) {
      const rv = rivers[r];
      if (rv.maxLat < latBot || rv.minLat > latTop) continue;
      const rank = rv.rank;
      ctx.lineWidth = baseW * (rank <= 1 ? 1.35 : rank <= 3 ? 1.0 : rank <= 5 ? 0.85 : rank <= 7 ? 0.70 : 0.58);
      ctx.beginPath();
      let any = false;
      for (let off = -360; off <= 360; off += 360) {
        if (rv.maxLon + off < this.cam.lon - halfLon || rv.minLon + off > this.cam.lon + halfLon) continue;
        any = true;
        const pts = rv.pts, n = pts.length >> 1;
        let lx = 0, ly = 0;
        for (let k = 0; k < n; k++) {
          const x = (pts[k * 2] + off - this.cam.lon) * s + this.w / 2;
          const y = this.h / 2 - (pts[k * 2 + 1] - this.cam.lat) * s;
          if (k === 0) { ctx.moveTo(x, y); lx = x; ly = y; }
          else if (Math.abs(x - lx) + Math.abs(y - ly) >= minPx || k === n - 1) { ctx.lineTo(x, y); lx = x; ly = y; }
        }
      }
      if (any) ctx.stroke();
    }
    ctx.restore();
  }

  /** 冰川 / 冰盖 / 冰架矢量覆盖（关闭海拔图层时使用；开启时由高程世界图与高倍补丁内置冰面设色） */
  drawIce(ctx) {
    if (this.layer('elevation')) return;
    const z = this.cam.zoom;
    const s = this.pxPerRad * Math.PI / 180;
    const halfLon = (this.w / 2) / s + 180;
    const latTop = this.cam.lat + (this.h / 2) / s + 0.5;
    const latBot = this.cam.lat - (this.h / 2) / s - 0.5;
    const minScr = z < 4 ? 0.6 : 0.25;
    ctx.save();
    ctx.globalAlpha = this.opacity;
    for (const ice of getIcePolygons()) {
      const bb = polyBBox(ice);
      if (bb[3] < latBot || bb[2] > latTop) continue;
      if ((bb[1] - bb[0]) * s < minScr && (bb[3] - bb[2]) * s < minScr) continue;
      for (let off = -360; off <= 360; off += 360) {
        if (bb[1] + off < this.cam.lon - halfLon || bb[0] + off > this.cam.lon + halfLon) continue;
        ctx.beginPath();
        for (const ring of [ice.outer, ...ice.holes]) {
          ring.forEach(([lon, lat], i) => {
            const x = (lon + off - this.cam.lon) * s + this.w / 2;
            const y = this.h / 2 - (lat - this.cam.lat) * s;
            i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
          });
          ctx.closePath();
        }
        ctx.fillStyle = ice.shelf ? 'rgba(198,224,241,0.82)' : 'rgba(230,242,251,0.90)';
        ctx.fill('evenodd');
      }
    }
    ctx.restore();
  }

  /** 太阳高度角余弦 -> 夜面因子（0 昼 / 1 深夜），供人造地物着色 */
  nightAt(lon, lat, lonS, sl, cl) {
    const d2r = Math.PI / 180;
    const cosZ = sl * Math.sin(lat * d2r) + cl * Math.cos(lat * d2r) * Math.cos(lon * d2r - lonS);
    return Math.max(0, Math.min(1, (-cosZ) / 0.12));
    }

  /** 主要公路网（Natural Earth 1:10m）：昼面浅灰黄、夜面暗琥珀色；按缩放自适应线宽 */
  drawRoads(ctx) {
    const z = this.cam.zoom;
    if (z < 10) return;
    const s = this.pxPerRad * Math.PI / 180;
    const halfLon = (this.w / 2) / s + 1;
    const latTop = this.cam.lat + (this.h / 2) / s + 1;
    const latBot = this.cam.lat - (this.h / 2) / s - 1;
    const dnOn = this.layer('dayNight') && this.jd != null;
    let sl = 0, cl = 0, lonS = 0;
    if (dnOn) {
      const st = this.solarState(this.jd);
      lonS = st.lonS; sl = st.sl; cl = st.cl;
    }
    const fade = Math.min(1, (z - 10) / 14);
    const baseW = z < 30 ? 0.55 : z < 100 ? 0.85 : 1.1;
    const minPx = z > 80 ? 0.6 : 1.4;
    const roads = getRoads();
    ctx.save();
    ctx.globalAlpha = this.opacity;
    ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    // 四趟：次级/主干 × 昼/夜（同一路径内样式一致，避免逐线切换样式）
    for (let major = 0; major <= 1; major++) {
      for (let nightPass = 0; nightPass <= 1; nightPass++) {
        if (nightPass && !dnOn) break;
        ctx.strokeStyle = major
          ? (nightPass ? `rgba(255,186,98,${0.34 * fade})` : `rgba(238,226,198,${0.44 * fade})`)
          : (nightPass ? `rgba(255,176,92,${0.16 * fade})` : `rgba(214,206,188,${0.26 * fade})`);
        ctx.lineWidth = baseW * (major ? 1.5 : 0.82);
        ctx.beginPath();
        let any = false;
        for (let i = 0; i < roads.length; i++) {
          const rd = roads[i];
          if ((rd.cls === 1) !== (major === 1)) continue;
          if (rd.maxLat < latBot || rd.minLat > latTop) continue;
          const nfac = dnOn ? this.nightAt((rd.minLon + rd.maxLon) / 2, (rd.minLat + rd.maxLat) / 2, lonS, sl, cl) : 0;
          if ((nfac >= 0.5) !== (nightPass === 1)) continue;
          for (let off = -360; off <= 360; off += 360) {
            if (rd.maxLon + off < this.cam.lon - halfLon || rd.minLon + off > this.cam.lon + halfLon) continue;
            any = true;
            const pts = rd.pts, n = pts.length >> 1;
            let lx = 0, ly = 0;
            for (let k = 0; k < n; k++) {
              const x = (pts[k * 2] + off - this.cam.lon) * s + this.w / 2;
              const y = this.h / 2 - (pts[k * 2 + 1] - this.cam.lat) * s;
              if (k === 0) { ctx.moveTo(x, y); lx = x; ly = y; }
              else if (Math.abs(x - lx) + Math.abs(y - ly) >= minPx || k === n - 1) { ctx.lineTo(x, y); lx = x; ly = y; }
            }
          }
        }
        if (any) ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** 城市建成区（Natural Earth 1:10m）：夜面暖色灯光面，昼面浅灰建成区覆盖；随缩放淡入 */
  drawUrban(ctx) {
    const z = this.cam.zoom;
    if (z < 5) return;
    const s = this.pxPerRad * Math.PI / 180;
    const halfLon = (this.w / 2) / s + 180;
    const latTop = this.cam.lat + (this.h / 2) / s + 0.5;
    const latBot = this.cam.lat - (this.h / 2) / s - 0.5;
    const dnOn = this.layer('dayNight') && this.jd != null;
    let sl = 0, cl = 0, lonS = 0;
    if (dnOn) {
      const st = this.solarState(this.jd);
      lonS = st.lonS; sl = st.sl; cl = st.cl;
    }
    const fade = Math.min(1, (z - 5) / 5);
    const minPx = 1.8 / fade;
    const minSeg = z > 60 ? 0.5 : 1.2;
    ctx.save();
    ctx.globalAlpha = this.opacity;
    for (const poly of getUrbanPolygons()) {
      const bb = polyBBox(poly);
      if (bb[3] < latBot || bb[2] > latTop) continue;
      const wpx = (bb[1] - bb[0]) * s, hpx = (bb[3] - bb[2]) * s;
      if (wpx < minPx && hpx < minPx) continue;
      const night = dnOn ? this.nightAt((bb[0] + bb[1]) / 2, (bb[2] + bb[3]) / 2, lonS, sl, cl) : 0;
      // 夜面：暖色灯光面（越深夜越亮，屏幕面积越大越亮）；高倍时压薄成片色块，让位给点状城市灯光
      const zThin = z > 8 ? Math.max(0.14, Math.pow(12 / z, 0.55)) : 1;
      const sizeBoost = Math.min(1, 0.5 + Math.sqrt(wpx * hpx) / 26);
      const warmA = Math.min(0.72, (0.06 + 0.38 * night) * fade * sizeBoost * zThin);
      const dayA = 0.17 * fade * (1 - night);
      ctx.fillStyle = night >= 0.35
        ? `rgba(255,198,124,${warmA})`
        : `rgba(178,174,160,${dayA})`;
      for (let off = -360; off <= 360; off += 360) {
        if (bb[1] + off < this.cam.lon - halfLon || bb[0] + off > this.cam.lon + halfLon) continue;
        ctx.beginPath();
        for (const ring of [poly.outer, ...poly.holes]) {
          let lx = 1e9, ly = 1e9;
          for (let k = 0; k < ring.length; k++) {
            const x = (ring[k][0] + off - this.cam.lon) * s + this.w / 2;
            const y = this.h / 2 - (ring[k][1] - this.cam.lat) * s;
            if (k === 0) { ctx.moveTo(x, y); lx = x; ly = y; }
            else if (Math.abs(x - lx) + Math.abs(y - ly) >= minSeg || k === ring.length - 1) { ctx.lineTo(x, y); lx = x; ly = y; }
          }
          ctx.closePath();
        }
        ctx.fill('evenodd');
      }
    }
    ctx.restore();
  }

  drawGraticule(ctx) {
    const z = this.cam.zoom;
    const step = z < 2.5 ? 30 : z < 8 ? 10 : z < 30 ? 5 : z < 120 ? 1 : z < 600 ? 0.25 : 0.05;
    const s = this.pxPerRad * Math.PI / 180;
    const lonMin = this.cam.lon - (this.w / 2) / s - step;
    const lonMax = this.cam.lon + (this.w / 2) / s + step;
    const latMin = this.cam.lat - (this.h / 2) / s - step;
    const latMax = this.cam.lat + (this.h / 2) / s + step;

    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(120,170,220,0.12)';
    ctx.beginPath();
    const lonStart = Math.ceil(lonMin / step) * step;
    const lonEnd = lonMax;
    for (let lon = lonStart; lon <= lonEnd; lon += step) {
      const [x] = this.project(lon, 0);
      ctx.moveTo(x, 0); ctx.lineTo(x, this.h);
    }
    const latStart = Math.max(-85, Math.ceil(latMin / step) * step);
    const latEnd = Math.min(85, latMax);
    for (let lat = latStart; lat <= latEnd; lat += step) {
      const [, y] = this.project(0, lat);
      ctx.moveTo(0, y); ctx.lineTo(this.w, y);
    }
    ctx.stroke();

    // 赤道与回归线
    ctx.strokeStyle = 'rgba(255,196,100,0.30)';
    ctx.beginPath();
    const [, eqY] = this.project(0, 0);
    if (eqY > -5 && eqY < this.h + 5) { ctx.moveTo(0, eqY); ctx.lineTo(this.w, eqY); }
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255,196,100,0.10)';
    ctx.beginPath();
    for (const lat of [23.44, -23.44, 66.56, -66.56]) {
      const [, y] = this.project(0, lat);
      if (y < -5 || y > this.h + 5) continue;
      ctx.moveTo(0, y); ctx.lineTo(this.w, y);
    }
    ctx.stroke();
  }

  drawLand(ctx) {
    const z = this.cam.zoom;
    const s = this.pxPerRad * Math.PI / 180;
    const halfLon = (this.w / 2) / s + 180;
    const latTop = this.cam.lat + (this.h / 2) / s + 0.5;
    const latBot = this.cam.lat - (this.h / 2) / s - 0.5;
    const polys = getLandPolygons();
    for (const land of polys) {
      const bb = polyBBox(land);
      if (bb[3] < latBot || bb[2] > latTop) continue;
      // 小于约 0.45 屏幕像素的微型岛屿在低倍下跳过（高倍时自然显现），节省路径成本
      const wpx = (bb[1] - bb[0]) * s, hpx = (bb[3] - bb[2]) * s;
      if (wpx < 0.45 && hpx < 0.45) continue;
      for (let off = -360; off <= 360; off += 360) {
        // 多边形按 ±360° 环形副本判断与可视经度带是否相交
        if (bb[1] + off < this.cam.lon - halfLon || bb[0] + off > this.cam.lon + halfLon) continue;
        this.drawLandmass(ctx, land, off, z);
      }
    }
    // 内陆湖泊：轮廓高亮 + 水面覆盖，避免被陆地填色淹没
    const elevOn = this.layer('elevation');
    const hiDetail = elevOn && z >= ELEV_VIEW_ZOOM;
    for (const lake of getLakePolygons()) {
      const lbb = polyBBox(lake);
      if (lbb[3] < latBot || lbb[2] > latTop) continue;
      if ((lbb[1] - lbb[0]) * s < 0.35 && (lbb[3] - lbb[2]) * s < 0.35) continue;
      for (let off = -360; off <= 360; off += 360) {
        if (lbb[1] + off < this.cam.lon - halfLon || lbb[0] + off > this.cam.lon + halfLon) continue;
        ctx.beginPath();
        for (const ring of [lake.outer, ...lake.holes]) {
          let lx = 1e9, ly = 1e9;
          let pen = false;
          for (let k = 0; k < ring.length; k++) {
            const x = (ring[k][0] + off - this.cam.lon) * s + this.w / 2;
            const y = this.h / 2 - (ring[k][1] - this.cam.lat) * s;
            if (!pen) { ctx.moveTo(x, y); lx = x; ly = y; pen = true; }
            else if (Math.abs(x - lx) + Math.abs(y - ly) >= 0.6 || k === ring.length - 1) {
              ctx.lineTo(x, y); lx = x; ly = y;
            }
          }
          ctx.closePath();
        }
        ctx.fillStyle = elevOn ? 'rgba(26,74,104,0.55)' : 'rgba(22,66,96,0.92)';
        ctx.fill('evenodd');
        ctx.lineWidth = hiDetail ? 0.8 : (z < 10 ? 0.9 : 1.3);
        ctx.strokeStyle = hiDetail ? 'rgba(130,186,222,0.42)' : 'rgba(120,190,230,0.72)';
        ctx.stroke();
      }
    }
  }

  drawLandmass(ctx, land, off, z) {
    // 按屏幕像素抽稀：视场远时跳过投影距离 < 0.9px 的点（直接写入路径，避免逐环分配数组）
    const s = this.pxPerRad * Math.PI / 180;
    const minPx = z > 60 ? 0.25 : z > 12 ? 0.5 : 0.9;
    ctx.beginPath();
    for (const ring of [land.outer, ...land.holes]) {
      let lx = 1e9, ly = 1e9, pen = false;
      for (let i = 0; i < ring.length; i++) {
        const lon = ring[i][0], lat = ring[i][1];
        const x = (lon + off - this.cam.lon) * s + this.w / 2;
        const y = this.h / 2 - (lat - this.cam.lat) * s;
        if (!pen) { ctx.moveTo(x, y); lx = x; ly = y; pen = true; }
        else if (Math.abs(x - lx) + Math.abs(y - ly) >= minPx || i === ring.length - 1) {
          ctx.lineTo(x, y); lx = x; ly = y;
        }
      }
      ctx.closePath();
    }
    const elevOn = this.layer('elevation');
    const hiDetail = elevOn && z >= ELEV_VIEW_ZOOM;
    ctx.fillStyle = hiDetail ? 'rgba(40,78,62,0)' : (elevOn ? 'rgba(40,78,62,0.10)' : (z < 3 ? 'rgba(38,74,62,0.88)' : 'rgba(32,64,54,0.92)'));
    ctx.fill('evenodd');
    ctx.lineJoin = 'round';
    ctx.lineWidth = hiDetail ? 1.0 : (z < 10 ? 1.1 : 1.4);
    ctx.strokeStyle = hiDetail ? 'rgba(150,214,192,0.50)' : 'rgba(126,210,174,0.86)';
    ctx.stroke();
  }

  drawLabels(ctx) {
    const z = this.cam.zoom;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const f of FEATURE_LABELS) {
      const [x, y] = this.project(f.lon, f.lat);
      if (x < -80 || x > this.w + 80 || y < -30 || y > this.h + 30) continue;
      if (f.type === 'feature' && z < 4) continue;
      const isOcean = f.type === 'ocean';
      const px = isOcean ? Math.min(24, 11 + z * 2.2) : f.type === 'feature' ? Math.min(13, 9 + z * 0.6) : Math.min(20, 11 + z * 1.6);
      ctx.font = isOcean
        ? `italic 500 ${px}px "PingFang SC","Microsoft YaHei",sans-serif`
        : `${f.type === 'feature' ? 400 : 600} ${px}px "PingFang SC","Microsoft YaHei",sans-serif`;
      ctx.fillStyle = isOcean
        ? 'rgba(120,175,230,0.62)'
        : f.type === 'feature'
          ? 'rgba(200,214,196,0.62)'
          : 'rgba(206,232,214,0.80)';
      // 文字描边提高可读性
      if (!isOcean) {
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(4,10,18,0.45)';
        ctx.strokeText(f.name, x, y);
      }
      ctx.fillText(f.name, x, y);
    }
  }

  drawCities(ctx) {
    const z = this.cam.zoom;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const showAll = z > 5.5;
    const labelSize = Math.min(14, 10 + Math.log10(Math.max(1, z)) * 2.2);
    for (const c of CITIES) {
      const [x, y] = this.project(c.lon, c.lat);
      if (x < -60 || x > this.w + 60 || y < -30 || y > this.h + 30) continue;
      const major = MAJOR_CITIES.includes(c.name);
      if (!showAll && !major) continue;
      if (z < 1.2 && !major) continue;

      // 光点
      const r = major ? 3.4 : 2.4;
      const glow = ctx.createRadialGradient(x, y, 0, x, y, r * 4);
      glow.addColorStop(0, 'rgba(255,208,120,0.55)');
      glow.addColorStop(1, 'rgba(255,208,120,0)');
      ctx.fillStyle = glow;
      ctx.beginPath(); ctx.arc(x, y, r * 4, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = '#ffd77a'; ctx.fill();

      if (z > 3.2 || major) {
        ctx.font = `500 ${labelSize}px "PingFang SC","Microsoft YaHei",sans-serif`;
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(4,10,18,0.6)';
        ctx.strokeText(c.name, x + 7, y - 1);
        ctx.fillStyle = major ? 'rgba(255,236,196,0.95)' : 'rgba(255,226,180,0.85)';
        ctx.fillText(c.name, x + 7, y - 1);
      }
    }
  }

  /** 鼠标位置海拔 / 坐标读数 */
  drawCursorElevation(ctx) {
    if (!this.mouse || !this.layer('elevation')) return;
    const [lon, lat] = this.unproject(this.mouse.x, this.mouse.y);
    if (lat < -90 || lat > 90) return;
    const lonN = ((lon + 540) % 360) - 180;
    const { elevation, lake } = elevationAt(lonN, lat);
    const text = `${elevationLabel(elevation, lake)} · ${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lonN).toFixed(2)}°${lonN >= 0 ? 'E' : 'W'}`;
    ctx.font = '11px ui-monospace,SFMono-Regular,Menlo,monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    const tw = ctx.measureText(text).width;
    const bx = Math.min(this.mouse.x + 14, this.w - tw - 24);
    const by = Math.max(24, this.mouse.y - 16);
    ctx.fillStyle = 'rgba(8,14,24,0.82)';
    ctx.strokeStyle = 'rgba(150,190,240,0.22)';
    ctx.lineWidth = 1;
    this.roundRect(ctx, bx - 8, by - 11, tw + 16, 22, 7);
    ctx.fill(); ctx.stroke();
    ctx.fillStyle = 'rgba(255,214,130,0.95)';
    ctx.fillText(text, bx, by + 1);
  }

  roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
}
