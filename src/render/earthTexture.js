// 代码生成地球 3D 纹理（等距圆柱投影）：
//   地表：真实海岸线（NE 10m）+ NE 湖泊 + 冰川/冰架 + ETOPO1 0.25° 高程设色 + 山体阴影（4096×2048 逐像素采样）
//   夜灯：GeoNames 12000 城真实人口权重 + NE 建成区轮廓 + 程序化聚落分布（供夜面城市灯光着色）
// 运行期用 Canvas 绘制并上传为 WebGL 纹理 —— 无任何外部图片素材。
//
// 性能要点：4096×2048 = 8.4M 像素，因此
//   1) 双三次插值拆成「经向预重采样 + 纬向 4 抽头」两次可分离计算，逐像素不再做边界判断与 16 抽头插值；
//   2) 细节噪声按纹理实际可分辨的最高频率截断到 3 个倍频程（更高倍频程在 0.088°/px 下已欠采样）；
//   3) 分层设色改用 1 m 分辨率查表，避免逐像素临时数组分配。
import * as THREE from 'three';
import { getLandPolygons, getLakePolygons, getRivers, decodeNightCities, getIcePolygons, getUrbanPolygons, CITIES } from '../data/coastlines.js';
import { landElevation, elevationDetail, elevationColorLUT, elevGrid } from '../core/terrain.js';
import { ELEV_W, ELEV_H, ELEV_LAT0, ELEV_LON0, ELEV_DEG } from '../data/elevation.js';
import { mulberry32 } from '../core/astro.js';

const LOW_W = 1024, LOW_H = 512;
const TEX_W = 4096, TEX_H = 2048;
const LIGHT_W = 2048, LIGHT_H = 1024;

function traceRings(ctx, poly, w, h) {
  const rings = [poly.outer, ...poly.holes];
  // 经度已按 ±360° 展开：仅当多边形超出 [-180,180] 时才补绘环绕副本，
  // 避免对 404k 点做 3 倍无谓光栅化（绝大多数多边形只有一个副本）。
  const outer = poly.outer;
  let minLon = Infinity, maxLon = -Infinity;
  for (let i = 0; i < outer.length; i++) {
    const lo = outer[i][0];
    if (lo < minLon) minLon = lo;
    if (lo > maxLon) maxLon = lo;
  }
  const offs = [0];
  if (maxLon > 180) offs.push(-w);
  if (minLon < -180) offs.push(w);
  for (const dx of offs) {
    for (const ring of rings) {
      ring.forEach(([lon, lat], i) => {
        const x = (lon + 180) / 360 * w + dx;
        const y = (90 - lat) / 180 * h;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      });
      ctx.closePath();
    }
  }
}

/** 陆地掩膜（含湖泊洞，evenodd） */
function buildMaskCanvas(w, h) {
  const mask = document.createElement('canvas');
  mask.width = w; mask.height = h;
  const ctx = mask.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#fff';
  ctx.beginPath();
  for (const poly of getLandPolygons()) traceRings(ctx, poly, w, h);
  ctx.fill('evenodd');
  // 内陆湖泊（NE 10m lakes）：红色 = 湖泊，白色 = 陆地，黑色 = 海洋
  ctx.fillStyle = '#f00';
  for (const poly of getLakePolygons()) {
    let minLon = Infinity, maxLon = -Infinity;
    for (let i = 0; i < poly.outer.length; i++) {
      const lo = poly.outer[i][0];
      if (lo < minLon) minLon = lo;
      if (lo > maxLon) maxLon = lo;
    }
    const offs = [0];
    if (maxLon > 180) offs.push(-w);
    if (minLon < -180) offs.push(w);
    for (const dx of offs) {
      ctx.beginPath();
      for (const ring of [poly.outer, ...poly.holes]) {
        ring.forEach(([lon, lat], i) => {
          const x = (lon + 180) / 360 * w + dx;
          const y = (90 - lat) / 180 * h;
          i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        });
        ctx.closePath();
      }
      ctx.fill('evenodd');
    }
  }
  // 冰面（NE 10m glaciated_areas + antarctic_ice_shelves）：绿 = 冰川/冰盖，青 = 浮冰架
  for (const poly of getIcePolygons()) {
    let minLon = Infinity, maxLon = -Infinity;
    for (let i = 0; i < poly.outer.length; i++) {
      const lo = poly.outer[i][0];
      if (lo < minLon) minLon = lo;
      if (lo > maxLon) maxLon = lo;
    }
    const offs = [0];
    if (maxLon > 180) offs.push(-w);
    if (minLon < -180) offs.push(w);
    ctx.fillStyle = poly.shelf ? '#0ff' : '#0f0';
    for (const dx of offs) {
      ctx.beginPath();
      for (const ring of [poly.outer, ...poly.holes]) {
        ring.forEach(([lon, lat], i) => {
          const x = (lon + 180) / 360 * w + dx;
          const y = (90 - lat) / 180 * h;
          i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        });
        ctx.closePath();
      }
      ctx.fill('evenodd');
    }
  }
  return mask;
}

/** 夜面城市灯光贴图：48 城真实坐标锚点 + 确定性程序化聚落 */
function buildLightsTexture(maskCanvas) {
  const c = document.createElement('canvas');
  c.width = LIGHT_W; c.height = LIGHT_H;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, LIGHT_W, LIGHT_H);
  const rnd = mulberry32(2033511);

  // 预渲染暖/冷两种光斑贴图，避免逐城创建渐变（城市数上万时开销明显）
  const mkSprite = (stops) => {
    const sp = document.createElement('canvas');
    sp.width = sp.height = 64;
    const sc = sp.getContext('2d');
    const g = sc.createRadialGradient(32, 32, 0, 32, 32, 32);
    for (const [t, c] of stops) g.addColorStop(t, c);
    sc.fillStyle = g;
    sc.fillRect(0, 0, 64, 64);
    return sp;
  };
  const sprWarm = mkSprite([[0, 'rgba(255,216,146,0.95)'], [0.4, 'rgba(255,200,120,0.20)'], [1, 'rgba(255,190,110,0)']]);
  const sprCool = mkSprite([[0, 'rgba(255,232,180,0.50)'], [0.4, 'rgba(255,200,120,0.20)'], [1, 'rgba(255,190,110,0)']]);
  const dot = (x, y, r, warm) => {
    ctx.drawImage(warm ? sprWarm : sprCool, x - r, y - r, r * 2, r * 2);
  };

  // 真实城市锚点（GeoNames top 12000，按人口对数权重缩放光斑与亮度）
  const nc = decodeNightCities();
  for (let i = 0; i < nc.length; i += 3) {
    const lon = nc[i], lat = nc[i + 1], pw = nc[i + 2];
    const x = (lon + 180) / 360 * LIGHT_W;
    const y = (90 - lat) / 180 * LIGHT_H;
    const big = pw > 0.72;
    dot(x, y, (1.5 + pw * 4.4) * LIGHT_W / 1024, big);
    if (big) dot(x, y, (0.9 + pw * 2.1) * LIGHT_W / 1024, true);
  }

  // 程序化聚落：低海拔 + 中低纬 + 噪声聚簇（简化「人口分布」，非真实人口数据）
  // 复用已光栅化的高分辨率掩膜缩放到 LOW_W×LOW_H，避免再次遍历 40 万点路径
  const lowMask = document.createElement('canvas');
  lowMask.width = LOW_W; lowMask.height = LOW_H;
  const lctx = lowMask.getContext('2d', { willReadFrequently: true });
  lctx.drawImage(maskCanvas, 0, 0, LOW_W, LOW_H);
  const land = lctx.getImageData(0, 0, LOW_W, LOW_H).data;
  const N = 9000;
  for (let i = 0; i < N; i++) {
    const x = (rnd() * LOW_W) | 0, y = (rnd() * LOW_H) | 0;
    if (!land[(y * LOW_W + x) * 4]) continue;
    const lat = 90 - (y + 0.5) / LOW_H * 180;
    if (Math.abs(lat) > 62) continue;                      // 极地无聚落
    const lon = (x + 0.5) / LOW_W * 360 - 180;
    const elev = landElevation(lon, lat);
    if (elev > 3200) continue;                             // 高原高山稀少
    const lon2 = ((x + 1) % LOW_W + LOW_W) % LOW_W;
    const elev2 = landElevation((lon2 + 0.5) / LOW_W * 360 - 180, lat);
    if (elev2 - elev > 900) continue;                      // 陡坡无聚落
    const px = (x + 0.5) / LOW_W * LIGHT_W, py = (y + 0.5) / LOW_H * LIGHT_H;
    dot(px, py, (0.6 + rnd() * 1.8) * LIGHT_W / 1024, false);
  }

  // 真实建成区轮廓（NE 10m urban_areas）：叠加成片暖色光斑，大城市呈现真实城市形状
  ctx.globalCompositeOperation = 'lighter';
  ctx.fillStyle = 'rgba(255,190,110,0.26)';
  for (const poly of getUrbanPolygons()) {
    ctx.beginPath();
    for (const ring of [poly.outer, ...poly.holes]) {
      ring.forEach(([lon, lat], i) => {
        const x = (lon + 180) / 360 * LIGHT_W, y = (90 - lat) / 180 * LIGHT_H;
        i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
      });
      ctx.closePath();
    }
    ctx.fill('evenodd');
  }
  ctx.globalCompositeOperation = 'source-over';
  return c;
}

// ---------- 可分离双三次重采样 ----------
const CR = (p0, p1, p2, p3, t) =>
  p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));

/** 生成一条轴上的 Catmull-Rom 索引与权重表（与 realElevation 的夹紧规则一致） */
function axisTable(count, toFrac, n) {
  const i0 = new Int32Array(count), im = new Int32Array(count);
  const i1 = new Int32Array(count), ip = new Int32Array(count);
  const t = new Float32Array(count);
  for (let k = 0; k < count; k++) {
    let f = toFrac(k);
    if (f < 0) f = 0; else if (f > n - 1.0001) f = n - 1.0001;
    const a = f | 0;
    i0[k] = a; t[k] = f - a;
    im[k] = a > 0 ? a - 1 : 0;
    i1[k] = a + 1 < n ? a + 1 : a;
    ip[k] = a + 2 < n ? a + 2 : n - 1;
  }
  return { i0, im, i1, ip, t };
}

export function buildEarthTextures(maxAnisotropy = 4) {
  // 1) 4096×2048 地表掩膜：直接以 10m 多边形光栅化，得到像素级海岸线；湖泊为类型 2
  const maskCanvas = buildMaskCanvas(TEX_W, TEX_H);
  const md = maskCanvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, TEX_W, TEX_H).data;
  const landMap = new Uint8Array(TEX_W * TEX_H);   // 0 = 海洋，1 = 陆地，2 = 内陆湖泊，3 = 冰川/冰盖，4 = 浮冰架
  for (let i = 0, p = 0; i < landMap.length; i++, p += 4) {
    const r = md[p], g = md[p + 1], b = md[p + 2];
    landMap[i] = r > 126 ? (g > 126 ? 1 : 2) : (g > 126 ? (b > 126 ? 4 : 3) : 0);
  }

  // 2) 高程场：经向把高程格点行重采样到 4096 列，纬向再对每行做 4 抽头插值
  const g = elevGrid();
  const xT = axisTable(TEX_W, (x) => (((x + 0.5) / TEX_W * 360 - 180) - ELEV_LON0) / ELEV_DEG, ELEV_W);
  const hr = new Float32Array(ELEV_H * TEX_W);
  for (let j = 0; j < ELEV_H; j++) {
    const grow = j * ELEV_W, out = j * TEX_W;
    for (let x = 0; x < TEX_W; x++) {
      hr[out + x] = CR(
        g[grow + xT.im[x]], g[grow + xT.i0[x]], g[grow + xT.i1[x]], g[grow + xT.ip[x]], xT.t[x]
      );
    }
  }
  const yT = axisTable(TEX_H, (y) => (((90 - (y + 0.5) / TEX_H * 180) - ELEV_LAT0) / ELEV_DEG), ELEV_H);
  const lonRow = new Float32Array(TEX_W);
  for (let x = 0; x < TEX_W; x++) lonRow[x] = (x + 0.5) / TEX_W * 360 - 180;
  const lut = elevationColorLUT();

  // 某一行像素的最终高程（真实基础高程 + 细节噪声，按陆海夹紧）
  const evalRow = (y) => {
    const lat = 90 - (y + 0.5) / TEX_H * 180;
    const rym = yT.im[y] * TEX_W, ry0 = yT.i0[y] * TEX_W, ry1 = yT.i1[y] * TEX_W, ryp = yT.ip[y] * TEX_W;
    const ty = yT.t[y];
    const base = new Float32Array(TEX_W);
    for (let x = 0; x < TEX_W; x++) {
      base[x] = CR(hr[rym + x], hr[ry0 + x], hr[ry1 + x], hr[ryp + x], ty);
    }
    const rowOff = y * TEX_W;
    const out = new Float32Array(TEX_W);
    for (let x = 0; x < TEX_W; x++) {
      const b = base[x];
      const t = landMap[rowOff + x];
      if (t === 2 || t === 4) { out[x] = 0; continue; }  // 湖面 / 浮冰架：海平面平坦面
      const land = t === 1;
      const ice = t === 3;
      const h = b + elevationDetail(lonRow[x], lat, land || ice, b, 3) * (ice ? 0.3 : 1);
      out[x] = (land || ice) ? (h > 0 ? h : 0) : (h < 0 ? h : 0);
    }
    return out;
  };

  const tex = document.createElement('canvas');
  tex.width = TEX_W; tex.height = TEX_H;
  const tctx = tex.getContext('2d');
  const img = tctx.createImageData(TEX_W, TEX_H);
  const d = img.data;
  let rPrev = evalRow(0);
  let rCur = evalRow(0);
  let rNext = evalRow(1);
  for (let y = 0; y < TEX_H; y++) {
    const lat = 90 - (y + 0.5) / TEX_H * 180;
    const polar = Math.max(0, Math.min(1, (Math.abs(lat) - 68) / 14));
    const rowOff = y * TEX_W;
    const upOff = (y > 0 ? y - 1 : 0) * TEX_W;
    const dnOff = (y < TEX_H - 1 ? y + 1 : TEX_H - 1) * TEX_W;
    for (let x = 0; x < TEX_W; x++) {
      const i = (rowOff + x) * 4;
      const h = rCur[x];
      const type = landMap[rowOff + x];
      const land = type === 1;
      const xm = x > 0 ? x - 1 : 0;
      const xp = x < TEX_W - 1 ? x + 1 : TEX_W - 1;
      let r, gr, b, shade = 1;
      if (type === 2) {
        // 内陆湖泊：浅水色 + 轻微岸线暗化，与深海区分
        let packed = lut.sea[0];
        r = (packed >> 16) & 255; gr = (packed >> 8) & 255; b = packed & 255;
        r = r * 0.86 + 34 * 0.14; gr = gr * 0.86 + 96 * 0.14; b = b * 0.86 + 132 * 0.14;
        if (landMap[rowOff + xm] === 1 || landMap[rowOff + xp] === 1 ||
            landMap[upOff + x] === 1 || landMap[dnOff + x] === 1) {
          r *= 0.78; gr *= 0.86; b *= 0.92;
        }
      } else if (type === 3 || type === 4) {
        // 冰面：冰川/冰盖亮白微蓝，浮冰架偏蓝灰；用相邻高程差做弱阴影
        const b0 = type === 4 ? [212, 232, 244] : [230, 242, 251];
        const ddy = (rPrev[x] - rNext[x]);
        shade = 1 + ((rCur[xm] - rCur[xp]) + ddy) * 0.0009;
        if (shade < 0.74) shade = 0.74; else if (shade > 1.2) shade = 1.2;
        r = b0[0]; gr = b0[1]; b = b0[2];
        // 1px 冰缘描边：与陆地/海洋交界处轻微压暗
        if (landMap[rowOff + xm] !== type || landMap[rowOff + xp] !== type ||
            landMap[upOff + x] !== type || landMap[dnOff + x] !== type) {
          r = r * 0.82 + 180 * 0.18; gr = gr * 0.82 + 204 * 0.18; b = b * 0.82 + 226 * 0.18;
        }
      } else if (land) {
        let packed = lut.land[h > 6400 ? 6400 : h | 0];
        r = (packed >> 16) & 255; gr = (packed >> 8) & 255; b = packed & 255;
        const dy = (rPrev[x] - rNext[x]);
        shade = 1 + ((rCur[xm] - rCur[xp]) + dy) * 0.0016;
        if (shade < 0.6) shade = 0.6; else if (shade > 1.34) shade = 1.34;
        if (polar > 0) {
          const w = polar * 0.9;
          r += (238 - r) * w; gr += (243 - gr) * w; b += (250 - b) * w;
        }
        // 1px 海岸描边：陆地边缘向深海色混合（等效矢量描边，避免 40 万点路径描边开销）
        if (!landMap[rowOff + xm] || !landMap[rowOff + xp] || !landMap[upOff + x] || !landMap[dnOff + x]) {
          r = r * 0.58 + 14 * 0.42; gr = gr * 0.58 + 40 * 0.42; b = b * 0.58 + 48 * 0.42;
        }
      } else {
        let di = (-h) | 0;
        if (di > 12000) di = 12000; else if (di < 0) di = 0;
        const packed = lut.sea[di];
        r = (packed >> 16) & 255; gr = (packed >> 8) & 255; b = packed & 255;
      }
      d[i] = r * shade > 255 ? 255 : r * shade;
      d[i + 1] = gr * shade > 255 ? 255 : gr * shade;
      d[i + 2] = b * shade > 255 ? 255 : b * shade;
      d[i + 3] = 255;
    }
    if (y + 1 < TEX_H) {
      rPrev = rCur;
      rCur = rNext;
      rNext = y + 2 < TEX_H ? evalRow(y + 2) : rNext;
    }
  }
  tctx.putImageData(img, 0, 0);

  // 3) 水面细微波纹质感（纯程序化径向渐变，开销极小）
  tctx.globalCompositeOperation = 'overlay';
  tctx.globalAlpha = 0.05;
  for (let i = 0; i < 90; i++) {
    const x = (i * 977 % TEX_W), y = ((i * 521) % TEX_H);
    const r = 40 + (i * 37 % 120);
    const g0 = tctx.createRadialGradient(x, y, 0, x, y, r);
    g0.addColorStop(0, i % 2 ? 'rgba(255,255,255,0.9)' : 'rgba(0,0,0,0.9)');
    g0.addColorStop(1, 'rgba(0,0,0,0)');
    tctx.fillStyle = g0;
    tctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  tctx.globalCompositeOperation = 'source-over';
  tctx.globalAlpha = 1;

  // 3b) 真实河流（NE 1:10m 中心线）绘入 3D 贴图：大江大河在近地视角可见
  tctx.save();
  tctx.lineJoin = 'round';
  tctx.lineCap = 'round';
  tctx.strokeStyle = 'rgba(56,116,158,0.58)';
  for (const rv of getRivers()) {
    tctx.lineWidth = rv.rank <= 1 ? 2.3 : rv.rank <= 3 ? 1.6 : rv.rank <= 5 ? 1.25 : 0.9;
    for (const off of [-TEX_W, 0, TEX_W]) {
      if (rv.maxLon + 360 * (off / TEX_W) < -180 || rv.minLon + 360 * (off / TEX_W) > 180) continue;
      tctx.beginPath();
      const pts = rv.pts, n = pts.length >> 1;
      for (let k = 0; k < n; k++) {
        const x = (pts[k * 2] + 180) / 360 * TEX_W + off;
        const y = (90 - pts[k * 2 + 1]) / 180 * TEX_H;
        k ? tctx.lineTo(x, y) : tctx.moveTo(x, y);
      }
      tctx.stroke();
    }
  }
  tctx.restore();

  const map = new THREE.CanvasTexture(tex);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = maxAnisotropy;
  map.wrapS = THREE.RepeatWrapping;
  map.needsUpdate = true;

  const lights = new THREE.CanvasTexture(buildLightsTexture(maskCanvas));
  lights.colorSpace = THREE.NoColorSpace;      // 灯光强度按线性数据处理，避免 sRGB 解码把低亮度压没
  lights.wrapS = THREE.RepeatWrapping;
  lights.needsUpdate = true;

  return { map, lights };
}
