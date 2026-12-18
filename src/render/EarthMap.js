// 地球 2D 矢量地图：Canvas 2D 渲染，纯矢量线条，无位图素材
// 数据：Natural Earth 1:10m 陆地/湖泊/河流/冰川/建成区/公路（真实数据内嵌）+ ETOPO1 高程格网
// 等距圆柱投影（Equirectangular），支持平移/缩放；海拔/云层/晨昏线为世界空间缓存图层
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
import { elevationAt, elevationColor, elevationLabel, landElevation, oceanDepth, landFineDetail, seafloorDetail } from '../core/terrain.js';
import { subsolarPoint } from '../core/astro.js';
import { helioPositionOf } from '../core/ephemeris.js';
import { mulberry32 } from '../core/astro.js';

const WORLD_W = 2048, WORLD_H = 1024;   // 世界缓存图层分辨率
const DN_W = 512, DN_H = 256;           // 晨昏线缓存分辨率
const MAJOR_CITIES = ['北京', '纽约', '伦敦', '东京', '巴黎', '悉尼', '开罗', '莫斯科'];
const ELEV_VIEW_ZOOM = 4.2;    // 缩放超过此值时改用「视图自适应」高程渲染（避免放大世界缓存造成模糊）
const PATCH_MAX_PX = 1500000;  // 视图补丁像素上限（约 1.5 M 像素，按窗口自适应分辨率）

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
    if (!this.offscreen) this.resize();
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

  /** 经纬度 -> 屏幕像素 */
  project(lon, lat) {
    const s = this.pxPerRad * Math.PI / 180;
    return [
      this.w / 2 + (lon - this.cam.lon) * s,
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

  /** 陆地掩膜（evenodd 含湖泊洞） */
  buildLandMask(w = WORLD_W, h = WORLD_H) {
    const mask = document.createElement('canvas');
    mask.width = w; mask.height = h;
    const m = mask.getContext('2d', { willReadFrequently: true });
    m.fillStyle = '#000'; m.fillRect(0, 0, w, h);
    m.fillStyle = '#fff';
    m.beginPath();
    for (const poly of getLandPolygons()) {
      const rings = [poly.outer, ...poly.holes];
      for (const dx of [-w, 0, w]) {
        for (const ring of rings) {
          ring.forEach(([lon, lat], i) => {
            const x = (lon + 180) / 360 * w + dx, y = (90 - lat) / 180 * h;
            i ? m.lineTo(x, y) : m.moveTo(x, y);
          });
          m.closePath();
        }
      }
    }
    m.fill('evenodd');
    // 内陆湖泊（蓝 = 湖泊；红通道 > 127 判定陆地，蓝通道 > 127 判定湖泊）
    m.fillStyle = '#00f';
    for (const poly of getLakePolygons()) {
      const rings = [poly.outer, ...poly.holes];
      let mn = 999, mx = -999;
      for (const p of poly.outer) { if (p[0] < mn) mn = p[0]; if (p[0] > mx) mx = p[0]; }
      const xMin = (mn + 180) / 360 * w, xMax = (mx + 180) / 360 * w;
      for (const dx of [-w, 0, w]) {
        if (xMax + dx < 0 || xMin + dx > w) continue;
        m.beginPath();
        for (const ring of rings) {
          ring.forEach(([lon, lat], i) => {
            const x = (lon + 180) / 360 * w + dx, y = (90 - lat) / 180 * h;
            i ? m.lineTo(x, y) : m.moveTo(x, y);
          });
          m.closePath();
        }
        m.fill('evenodd');
      }
    }
    // 冰面（绿 = 冰川/冰盖，青 = 浮冰架；红通道 > 127 判定无冰陆地，蓝通道 > 127 判定湖泊）
    for (const ice of getIcePolygons()) {
      const rings = [ice.outer, ...ice.holes];
      let mn = 999, mx = -999;
      for (const p of ice.outer) { if (p[0] < mn) mn = p[0]; if (p[0] > mx) mx = p[0]; }
      const xMin = (mn + 180) / 360 * w, xMax = (mx + 180) / 360 * w;
      m.fillStyle = ice.shelf ? '#0ff' : '#0f0';
      for (const dx of [-w, 0, w]) {
        if (xMax + dx < 0 || xMin + dx > w) continue;
        m.beginPath();
        for (const ring of rings) {
          ring.forEach(([lon, lat], i) => {
            const x = (lon + 180) / 360 * w + dx, y = (90 - lat) / 180 * h;
            i ? m.lineTo(x, y) : m.moveTo(x, y);
          });
          m.closePath();
        }
        m.fill('evenodd');
      }
    }
    return m.getImageData(0, 0, w, h).data;
  }

  /** 海拔分层设色世界图（一次性生成，真实 ETOPO1 高程 + 山体阴影） */
  buildElevationWorld() {
    if (this._elevWorld) return this._elevWorld;
    const w = WORLD_W, h = WORLD_H;
    const md = this.buildLandMask(w, h);

    const world = document.createElement('canvas');
    world.width = w; world.height = h;
    const c = world.getContext('2d');
    const img = c.createImageData(w, h);
    const d = img.data;
    const hs = new Float32Array(w * h);   // 高程缓存（用于山体阴影）
    for (let y = 0; y < h; y++) {
      const lat = 90 - (y + 0.5) / h * 180;
      for (let x = 0; x < w; x++) {
        const lon = (x + 0.5) / w * 360 - 180;
        const px = (y * w + x) * 4;
        const rC = md[px], gC = md[px + 1], bC = md[px + 2];
        const isLake = rC <= 127 && gC <= 127 && bC > 127;
        const isShelf = rC <= 127 && gC > 127 && bC > 127;
        const isIce = rC <= 127 && gC > 127 && bC <= 127;
        const isLand = rC > 127 && !isLake;
        hs[y * w + x] = (isLand || isIce) ? landElevation(lon, lat) : 0;
      }
    }
    for (let y = 0; y < h; y++) {
      const lat = 90 - (y + 0.5) / h * 180;
      for (let x = 0; x < w; x++) {
        const lon = (x + 0.5) / w * 360 - 180;
        const i = (y * w + x) * 4;
        const rC = md[i], gC = md[i + 1], bC = md[i + 2];
        const isLake = rC <= 127 && gC <= 127 && bC > 127;
        const isShelf = rC <= 127 && gC > 127 && bC > 127;
        const isIce = rC <= 127 && gC > 127 && bC <= 127;
        const isLand = rC > 127 && !isLake;
        let rgb; let shade = 1;
        const xl = hs[y * w + Math.max(0, x - 1)];
        const xr = hs[y * w + Math.min(w - 1, x + 1)];
        const yu = hs[Math.max(0, y - 1) * w + x];
        const yd = hs[Math.min(h - 1, y + 1) * w + x];
        if (isLake) {
          rgb = elevationColor(0, false);
          rgb = [rgb[0] * 0.9 + 24, rgb[1] * 0.9 + 52, rgb[2] * 0.9 + 76];
        } else if (isIce || isShelf) {
          // 冰面：冰川/冰盖为亮白微蓝，浮冰架更偏蓝灰；保留山体阴影以呈现冰盖起伏
          rgb = isShelf ? [212, 231, 243] : [229, 241, 250];
          shade = Math.max(0.72, Math.min(1.18, 1 + ((xl - xr) + (yu - yd)) * 0.0009));
        } else if (isLand) {
          rgb = elevationColor(hs[y * w + x], true);
          // 西北向山体阴影
          shade = Math.max(0.58, Math.min(1.28, 1 + ((xl - xr) + (yu - yd)) * 0.0011));
        } else {
          rgb = elevationColor(oceanDepth(lon, lat), false);
        }
        d[i] = Math.min(255, rgb[0] * shade);
        d[i + 1] = Math.min(255, rgb[1] * shade);
        d[i + 2] = Math.min(255, rgb[2] * shade);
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
    const w = DN_W, h = DN_H;
    const ss = subsolarPoint({ ...negV(helioPositionOf('earth', jd)) }, jd);
    const lonS = ss.lon * Math.PI / 180, latS = ss.lat * Math.PI / 180;

    const world = this._dnWorld || document.createElement('canvas');
    world.width = w; world.height = h;
    const c = world.getContext('2d');
    const img = c.createImageData(w, h);
    const d = img.data;
    const cl = Math.cos(latS), sl = Math.sin(latS);
    for (let y = 0; y < h; y++) {
      const lat = 90 - (y + 0.5) / h * 180;
      const la = lat * Math.PI / 180;
      const slat = Math.sin(la), clat = Math.cos(la);
      const cosZBase = sl * slat;                       // 与经度无关部分
      for (let x = 0; x < w; x++) {
        const lon = (x + 0.5) / w * 360 - 180;
        const dLon = lon * Math.PI / 180 - lonS;
        const cosZ = cosZBase + cl * clat * Math.cos(dLon);   // 太阳高度角余弦
        // 夜面：0°（晨昏线）→ -18°（天文暮光结束）渐变压暗
        const night = Math.max(0, Math.min(1, (-cosZ) / 0.18));
        const a = Math.pow(night, 0.8) * 0.62;
        const i = (y * w + x) * 4;
        d[i] = 4; d[i + 1] = 8; d[i + 2] = 22;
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
    const ss = subsolarPoint({ ...negV(helioPositionOf('earth', this.jd)) }, this.jd);
    const lonS = ss.lon * Math.PI / 180, latS = ss.lat * Math.PI / 180;
    const sl = Math.sin(latS), cl = Math.cos(latS);
    const z = this.cam.zoom;
    // 低倍时城市光斑代表都市圈光晕；自 z>2.5 起快速收缩为点状光斑，同时随缩放提升点光源亮度（小半径光斑在暗底上加色叠加需要更高不透明度才可见）
    const rGlow = Math.max(4.5, Math.min(40, 4.5 + z * 1.45));
    const zk = z > 2.5 ? Math.pow(2.5 / z, 0.9) : 1;
    const rMax = Math.max(4.5, rGlow * zk);
    const aScale = z > 3 ? Math.min(1.8, Math.pow(z / 3, 0.28)) : 1;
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
    const nc = decodeNightCities();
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
    const [, yTop] = this.project(0, 90);
    const k0 = Math.floor((this.cam.lon - 180) / 360);
    ctx.globalAlpha = this.opacity * alpha;
    for (let k = k0 - 1; k <= k0 + 2; k++) {
      const [xLeft] = this.project(-180 + 360 * k, 0);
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

  // ---------- 视图自适应高程渲染（高倍缩放） ----------
  /**
   * 按当前视口逐像素重采样真实高程（ETOPO1 双三次 + 分形细节 + 山体阴影），
   * 陆地/海洋边界用矢量多边形在补丁分辨率下光栅化，与海岸线严格对齐。
   * 补丁按相机状态缓存；平移/缩放过程中的过渡帧按经纬偏移摆放旧补丁（节流 ~110ms）。
   */
  drawElevationView(ctx) {
    // 分辨率按窗口自适应（上限约 1.5 M 像素），低倍时提升到 1.0~1.4 采样/像素，避免放大补丁发糊
    const scale = Math.min(1.4, Math.sqrt(PATCH_MAX_PX / Math.max(1, this.w * this.h)));
    const pw = Math.max(4, Math.ceil(this.w * scale));
    const ph = Math.max(4, Math.ceil(this.h * scale));
    const now = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    const key = `${this.cam.lon.toFixed(4)}|${this.cam.lat.toFixed(4)}|${this.cam.zoom.toFixed(4)}|${pw}x${ph}`;
    const meta = this._elevMeta;
    const need = !meta || meta.key !== key;
    if (need && (!meta || now - meta.built > 140 || Math.abs(Math.log(this.cam.zoom / meta.zoom)) > 0.22)) {
      this.buildElevationPatch(pw, ph, scale);
    }
    const m = this._elevMeta;
    if (!m || !this._elevPatch) return;
    const s = this.pxPerRad * Math.PI / 180;
    const dx = (m.lon - this.cam.lon) * s * scale;
    const dy = (this.cam.lat - m.lat) * s * scale;
    ctx.globalAlpha = this.opacity * 0.86;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this._elevPatch, dx, dy, pw / scale, ph / scale);
    ctx.globalAlpha = this.opacity;
  }

  buildElevationPatch(pw, ph, scale) {
    const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    // 1) 矢量陆地掩膜（补丁分辨率，evenodd 含湖泊洞 + 环绕副本）
    if (!this._elevMask) this._elevMask = document.createElement('canvas');
    const mask = this._elevMask;
    mask.width = pw; mask.height = ph;
    const mc = mask.getContext('2d', { willReadFrequently: true });
    mc.setTransform(1, 0, 0, 1, 0, 0);
    mc.fillStyle = '#000'; mc.fillRect(0, 0, pw, ph);
    mc.setTransform(scale, 0, 0, scale, 0, 0);
    const s = this.pxPerRad * Math.PI / 180;
    const halfLon = (this.w / 2) / s + 180;
    const latTop = this.cam.lat + (this.h / 2) / s + 0.5;
    const latBot = this.cam.lat - (this.h / 2) / s - 0.5;
    mc.fillStyle = '#fff';
    for (const land of getLandPolygons()) {
      const bb = polyBBox(land);
      for (let off = -360; off <= 360; off += 360) {
        if (bb[1] + off < this.cam.lon - halfLon || bb[0] + off > this.cam.lon + halfLon) continue;
        mc.beginPath();
        for (const ring of [land.outer, ...land.holes]) {
          ring.forEach(([lon, lat], i) => {
            const x = this.w / 2 + (lon + off - this.cam.lon) * s;
            const y = this.h / 2 - (lat - this.cam.lat) * s;
            i ? mc.lineTo(x, y) : mc.moveTo(x, y);
          });
          mc.closePath();
        }
        mc.fill('evenodd');
      }
    }
    mc.fillStyle = '#00f';
    for (const lake of getLakePolygons()) {
      const lbb = polyBBox(lake);
      for (let off = -360; off <= 360; off += 360) {
        if (lbb[1] + off < this.cam.lon - halfLon || lbb[0] + off > this.cam.lon + halfLon) continue;
        mc.beginPath();
        for (const ring of [lake.outer, ...lake.holes]) {
          ring.forEach(([lon, lat], i) => {
            const x = this.w / 2 + (lon + off - this.cam.lon) * s;
            const y = this.h / 2 - (lat - this.cam.lat) * s;
            i ? mc.lineTo(x, y) : mc.moveTo(x, y);
          });
          mc.closePath();
        }
        mc.fill('evenodd');
      }
    }
    // 冰面掩膜（绿 = 冰川/冰盖，青 = 浮冰架）
    for (const ice of getIcePolygons()) {
      const bb = polyBBox(ice);
      if (bb[3] < latBot || bb[2] > latTop) continue;
      mc.fillStyle = ice.shelf ? '#0ff' : '#0f0';
      for (let off = -360; off <= 360; off += 360) {
        if (bb[1] + off < this.cam.lon - halfLon || bb[0] + off > this.cam.lon + halfLon) continue;
        mc.beginPath();
        for (const ring of [ice.outer, ...ice.holes]) {
          ring.forEach(([lon, lat], i) => {
            const x = this.w / 2 + (lon + off - this.cam.lon) * s;
            const y = this.h / 2 - (lat - this.cam.lat) * s;
            i ? mc.lineTo(x, y) : mc.moveTo(x, y);
          });
          mc.closePath();
        }
        mc.fill('evenodd');
      }
    }
    const md = mc.getImageData(0, 0, pw, ph).data;

    // 2) 逐像素真实高程采样（双三次格网 + 细节噪声 + 高倍细部地形）
    const hs = new Float32Array(pw * ph);
    const cellDeg = 1 / (s * scale);
    for (let y = 0; y < ph; y++) {
      const lat = this.cam.lat - ((y + 0.5) / scale - this.h / 2) / s;
      const laOk = Math.max(-89.99, Math.min(89.99, lat));
      // 当前补丁像素对应的地面米数（随纬度余弦收缩）
      const mpp = cellDeg * 111320 * Math.max(0.02, Math.cos(laOk * Math.PI / 180));
      for (let x = 0; x < pw; x++) {
        const lonRaw = this.cam.lon + ((x + 0.5) / scale - this.w / 2) / s;
        const lon = ((lonRaw + 540) % 360) - 180;
        const mp4 = (y * pw + x) * 4;
        const rC = md[mp4], gC = md[mp4 + 1], bC = md[mp4 + 2];
        const isLake = rC <= 127 && gC <= 127 && bC > 127;
        const isShelf = rC <= 127 && gC > 127 && bC > 127;
        const isIce = rC <= 127 && gC > 127 && bC <= 127;
        const isLand = rC > 127 && !isLake;
        if (isLake) {
          hs[y * pw + x] = 0;
        } else if (isShelf) {
          hs[y * pw + x] = 0;                    // 浮冰架：海平面上，表面近乎平坦
        } else if (isIce) {
          // 冰盖/冰川：保留真实冰面高程与少量细部起伏（冰流纹理被真实高程坡度调制）
          const base = landElevation(lon, laOk);
          hs[y * pw + x] = base + landFineDetail(lon, laOk, base, mpp) * 0.28;
        } else if (isLand) {
          const base = landElevation(lon, laOk);
          hs[y * pw + x] = base + landFineDetail(lon, laOk, base, mpp);
        } else {
          const base = oceanDepth(lon, laOk);
          hs[y * pw + x] = base + seafloorDetail(lon, laOk, base, mpp);
        }
      }
    }

    // 3) 分层设色 + 山体阴影（按真实坡度，与像素尺度无关）+ 裸岩/雪线 + 极地冰盖
    if (!this._elevPatch) this._elevPatch = document.createElement('canvas');
    const patch = this._elevPatch;
    patch.width = pw; patch.height = ph;
    const pc = patch.getContext('2d');
    const img = pc.createImageData(pw, ph);
    const d = img.data;
    const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
    const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
    for (let y = 0; y < ph; y++) {
      const lat = this.cam.lat - ((y + 0.5) / scale - this.h / 2) / s;
      const laRad = lat * Math.PI / 180;
      const rowMpp = cellDeg * 111320 * Math.max(0.02, Math.cos(laRad));
      const polar = Math.max(0, Math.min(1, (Math.abs(lat) - 66) / 12));
      // 雪线：低纬约 5500 m，随纬度升高按 110 m/° 下降（46° 约 3200 m、60° 约 1700 m）
      const absLat = Math.abs(lat);
      const snowline = absLat <= 25 ? 5500 : Math.max(0, 5500 - (absLat - 25) * 110);
      for (let x = 0; x < pw; x++) {
        const i = (y * pw + x) * 4;
        const rC = md[i], gC = md[i + 1], bC = md[i + 2];
        const isLake = rC <= 127 && gC <= 127 && bC > 127;
        const isShelf = rC <= 127 && gC > 127 && bC > 127;
        const isIce = rC <= 127 && gC > 127 && bC <= 127;
        const isLand = rC > 127 && !isLake;
        let rgb; let shade = 1;
        const h = hs[y * pw + x];
        const xm = x > 0 ? x - 1 : 0, xp = x < pw - 1 ? x + 1 : pw - 1;
        const ym = y > 0 ? y - 1 : 0, yp = y < ph - 1 ? y + 1 : ph - 1;
        const xl = hs[y * pw + xm], xr = hs[y * pw + xp];
        const yu = hs[ym * pw + x], yd = hs[yp * pw + x];
        // 坡度（无量纲，m/m，x 向东、y 向南）
        const gx = (xr - xl) / (2 * rowMpp);
        const gy = (yd - yu) / (2 * rowMpp);
        const slope = Math.hypot(gx, gy);
        if (isLake) {
          rgb = elevationColor(0, false);
          rgb = [rgb[0] * 0.9 + 24, rgb[1] * 0.9 + 52, rgb[2] * 0.9 + 76];
        } else if (isIce || isShelf) {
          // 冰面：冰川/冰盖呈亮白微蓝，浮冰架偏蓝灰；光照与沟谷遮蔽减半，陡坡处透出淡蓝冰裂隙
          const illum = -(gx + gy) * 0.34;
          const curv = (xl + xr + yu + yd - 4 * h) / (4 * rowMpp);
          shade = 1 + Math.max(-0.24, Math.min(0.26, illum)) + Math.max(-0.08, Math.min(0.07, curv * 0.3));
          shade = Math.max(0.72, Math.min(1.22, shade));
          const b0 = isShelf ? [212, 232, 244] : [232, 243, 251];
          const crev = isShelf ? 0 : smooth(0.35, 1.3, slope) * 0.5;
          rgb = [b0[0] + (150 - b0[0]) * crev, b0[1] + (196 - b0[1]) * crev, b0[2] + (229 - b0[2]) * crev];
          // 低海拔冰缘（消融带）略偏灰蓝
          const edge = isShelf ? 0 : (1 - smooth(0, 700, h)) * 0.35;
          if (edge > 0.01) {
            rgb = [rgb[0] + (196 - rgb[0]) * edge, rgb[1] + (212 - rgb[1]) * edge, rgb[2] + (222 - rgb[2]) * edge];
          }
        } else if (isLand) {
          rgb = elevationColor(h, true);
          // 西北向照明 + 沟谷环境遮蔽（凹处压暗、山脊提亮）
          const illum = -(gx + gy) * 0.72;
          const curv = (xl + xr + yu + yd - 4 * h) / (4 * rowMpp);
          shade = 1 + Math.max(-0.42, Math.min(0.46, illum)) + Math.max(-0.12, Math.min(0.10, curv * 0.5));
          shade = Math.max(0.52, Math.min(1.40, shade));
          // 裸岩：很陡的坡面（约 30° 以上）植被难以附着，向岩灰色轻微过渡
          const rock = smooth(0.58, 1.6, slope) * 0.58;
          if (rock > 0.01) {
            const rr = Math.min(206, 116 + h * 0.016);
            const rg = Math.min(196, 108 + h * 0.014);
            const rb = Math.min(186, 98 + h * 0.012);
            rgb = [
              rgb[0] + (rr - rgb[0]) * rock,
              rgb[1] + (rg - rgb[1]) * rock,
              rgb[2] + (rb - rgb[2]) * rock
            ];
          }
          // 雪线：只覆盖雪线以上的山脊与平缓面，陡崖不易积雪
          if (h > snowline - 120) {
            const snow = clamp01((h - snowline) / 260) * (1 - 0.75 * smooth(0.9, 1.8, slope)) * 0.86;
            if (snow > 0.01) {
              rgb = [
                rgb[0] + (246 - rgb[0]) * snow,
                rgb[1] + (249 - rgb[1]) * snow,
                rgb[2] + (253 - rgb[2]) * snow
              ];
            }
          }
          if (polar > 0) {
            const w = polar * 0.88;
            rgb = [rgb[0] + (238 - rgb[0]) * w, rgb[1] + (243 - rgb[1]) * w, rgb[2] + (250 - rgb[2]) * w];
          }
        } else {
          rgb = elevationColor(h, false);
          // 海底地形阴影：极弱的方向光照，保留水深设色为主
          shade = Math.max(0.84, Math.min(1.16, 1 - (gx + gy) * 0.32));
        }
        d[i] = Math.min(255, rgb[0] * shade);
        d[i + 1] = Math.min(255, rgb[1] * shade);
        d[i + 2] = Math.min(255, rgb[2] * shade);
        d[i + 3] = 255;
      }
    }
    pc.putImageData(img, 0, 0);
    this._elevMeta = {
      key: `${this.cam.lon.toFixed(4)}|${this.cam.lat.toFixed(4)}|${this.cam.zoom.toFixed(4)}|${pw}x${ph}`,
      lon: this.cam.lon, lat: this.cam.lat, zoom: this.cam.zoom,
      built: (typeof performance !== 'undefined' ? performance.now() : Date.now()),
      ms: (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0
    };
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
      const ss = subsolarPoint({ ...negV(helioPositionOf('earth', this.jd)) }, this.jd);
      lonS = ss.lon * Math.PI / 180;
      sl = Math.sin(ss.lat * Math.PI / 180); cl = Math.cos(ss.lat * Math.PI / 180);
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
      const ss = subsolarPoint({ ...negV(helioPositionOf('earth', this.jd)) }, this.jd);
      lonS = ss.lon * Math.PI / 180;
      sl = Math.sin(ss.lat * Math.PI / 180); cl = Math.cos(ss.lat * Math.PI / 180);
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
      // 夜面：暖色灯光面（越深夜越亮，屏幕面积越大越亮）；昼面：浅灰建成区覆盖
      const sizeBoost = Math.min(1, 0.5 + Math.sqrt(wpx * hpx) / 26);
      const warmA = Math.min(0.72, (0.10 + 0.42 * night) * fade * sizeBoost);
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
    const lonEnd = Math.min(180, lonMax);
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
        const rings = [lake.outer, ...lake.holes];
        const dec = (ring) => {
          const out = [];
          let lx = 1e9, ly = 1e9;
          for (let i = 0; i < ring.length; i++) {
            const [lon, lat] = ring[i];
            const x = (lon + off - this.cam.lon) * s + this.w / 2;
            const y = this.h / 2 - (lat - this.cam.lat) * s;
            if (i === 0 || Math.abs(x - lx) + Math.abs(y - ly) >= 0.6 || i === ring.length - 1) {
              out.push([x, y]); lx = x; ly = y;
            }
          }
          return out;
        };
        ctx.beginPath();
        for (const ring of rings) {
          dec(ring).forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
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
    // 按屏幕像素抽稀：视场远时跳过投影距离 < 0.8px 的点（大幅降低每帧路径成本）
    const s = this.pxPerRad * Math.PI / 180;
    const minPx = z > 60 ? 0.25 : z > 12 ? 0.5 : 0.9;
    const decimate = (ring) => {
      const out = [];
      let lx = 1e9, ly = 1e9;
      for (let i = 0; i < ring.length; i++) {
        const [lon, lat] = ring[i];
        const x = (lon + off - this.cam.lon) * s + this.w / 2;
        const y = this.h / 2 - (lat - this.cam.lat) * s;
        if (i === 0 || Math.abs(x - lx) + Math.abs(y - ly) >= minPx || i === ring.length - 1) {
          out.push([x, y]);
          lx = x; ly = y;
        }
      }
      return out;
    };

    ctx.beginPath();
    for (const ring of [land.outer, ...land.holes]) {
      const pts = decimate(ring);
      pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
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
    const { elevation, lake } = elevationAt(lon, lat);
    const text = `${elevationLabel(elevation, lake)} · ${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(((lon + 540) % 360) - 180).toFixed(2)}°${lon >= 0 ? 'E' : 'W'}`;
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

// 求负向量（小工具，避免依赖 THREE）
function negV(v) { return v ? { x: -v.x, y: -v.y, z: -v.z } : { x: 1, y: 0, z: 0 }; }
