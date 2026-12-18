// 高程内核：NOAA ETOPO1 0.25° 真实高程格网（双三次 Catmull-Rom 插值）+ 分形细节噪声
// 陆地掩膜由 Natural Earth 10m 多边形光栅化（canvas，evenodd 保留湖泊洞）
// 说明：0.25° 格网（约 28 km 格距，5 m 量化）+ 弱细节噪声；测点处海拔/水深主值来自真实测量数据。
import { getLandPolygons, getLakePolygons } from '../data/coastlines.js';
import { ELEV_W, ELEV_H, ELEV_LAT0, ELEV_LON0, ELEV_DEG, decodeElevGrid } from '../data/elevation.js';

// ---------- 真实高程格网 ----------
let _grid = null;
function grid() {
  if (!_grid) _grid = decodeElevGrid();
  return _grid;
}
/** 供批量纹理采样器复用已解码的高程格网（避免重复解码） */
export function elevGrid() { return grid(); }

// ---------- 真实局部起伏场（0.25° 格网 3×3 邻域高差，米） ----------
// 用于驱动程序化细节幅度：平原/高原面内起伏小 → 保持平滑，山脉与裂谷带起伏大 → 叠加更多细节
let _rough = null;
function roughGrid() {
  if (_rough) return _rough;
  const g = grid();
  const r = new Float32Array(ELEV_W * ELEV_H);
  for (let y = 0; y < ELEV_H; y++) {
    const y0 = y > 0 ? y - 1 : 0, y1 = y < ELEV_H - 1 ? y + 1 : y;
    for (let x = 0; x < ELEV_W; x++) {
      const x0 = x > 0 ? x - 1 : 0, x1 = x < ELEV_W - 1 ? x + 1 : x;
      let mn = 1e9, mx = -1e9;
      for (let yy = y0; yy <= y1; yy++) {
        const row = yy * ELEV_W;
        for (let xx = x0; xx <= x1; xx++) {
          const v = g[row + xx];
          if (v < mn) mn = v;
          if (v > mx) mx = v;
        }
      }
      r[y * ELEV_W + x] = mx - mn;
    }
  }
  _rough = r;
  return r;
}

/** 双线性插值局部起伏（米） */
export function localRelief(lon, lat) {
  const r = roughGrid();
  let fx = (lon - ELEV_LON0) / ELEV_DEG;
  let fy = (lat - ELEV_LAT0) / ELEV_DEG;
  fx = Math.max(0, Math.min(ELEV_W - 1.001, fx));
  fy = Math.max(0, Math.min(ELEV_H - 1.001, fy));
  const x0 = fx | 0, y0 = fy | 0, tx = fx - x0, ty = fy - y0;
  const i = y0 * ELEV_W + x0;
  const top = r[i] + (r[i + 1] - r[i]) * tx;
  const bot = r[i + ELEV_W] + (r[i + ELEV_W + 1] - r[i + ELEV_W]) * tx;
  return top + (bot - top) * ty;
}

const CR = (p0, p1, p2, p3, t) =>
  p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));

/** 格网双三次插值（Catmull-Rom，米）：格心位于 ELEV_LAT0/ELEV_LON0 + k*ELEV_DEG */
export function realElevation(lon, lat) {
  const g = grid();
  let fx = (lon - ELEV_LON0) / ELEV_DEG;
  let fy = (lat - ELEV_LAT0) / ELEV_DEG;
  fx = Math.max(0, Math.min(ELEV_W - 1.0001, fx));
  fy = Math.max(0, Math.min(ELEV_H - 1.0001, fy));
  const x0 = fx | 0, y0 = fy | 0;
  const tx = fx - x0, ty = fy - y0;
  const xm = Math.max(0, x0 - 1), xp = Math.min(ELEV_W - 1, x0 + 2);
  const ym = Math.max(0, y0 - 1), yp = Math.min(ELEV_H - 1, y0 + 2);
  const r0 = ym * ELEV_W, r1 = y0 * ELEV_W, r2 = (y0 + 1 < ELEV_H ? y0 + 1 : y0) * ELEV_W, r3 = yp * ELEV_W;
  const x1 = x0 + 1 < ELEV_W ? x0 + 1 : x0;
  const c0 = CR(g[r0 + xm], g[r0 + x0], g[r0 + x1], g[r0 + xp], tx);
  const c1 = CR(g[r1 + xm], g[r1 + x0], g[r1 + x1], g[r1 + xp], tx);
  const c2 = CR(g[r2 + xm], g[r2 + x0], g[r2 + x1], g[r2 + xp], tx);
  const c3 = CR(g[r3 + xm], g[r3 + x0], g[r3 + x1], g[r3 + xp], tx);
  return CR(c0, c1, c2, c3, ty);
}

// ---------- 2D 值噪声细节（确定性，整数哈希实现，比三角函数哈希快约 3 倍） ----------
function hash(x, y) {
  let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function valueNoise(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy), b = hash(ix + 1, iy), c = hash(ix, iy + 1), d = hash(ix + 1, iy + 1);
  return a * (1 - ux) * (1 - uy) + b * ux * (1 - uy) + c * (1 - ux) * uy + d * ux * uy;
}
function fbm(x, y, oct = 5) {
  let s = 0, a = 0.5, f = 1;
  for (let i = 0; i < oct; i++) { s += a * valueNoise(x * f, y * f); f *= 2.07; a *= 0.5; }
  return s;
}

// ---------- 陆地掩膜（光栅化，evenodd 保留湖泊洞） ----------
const MASK_W = 2048, MASK_H = 1024;
let _mask = null;

function buildMask() {
  const c = document.createElement('canvas');
  c.width = MASK_W; c.height = MASK_H;
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, MASK_W, MASK_H);
  ctx.fillStyle = '#fff';
  for (const poly of getLandPolygons()) {
    const rings = [poly.outer, ...poly.holes];
    let minLon = Infinity, maxLon = -Infinity;
    for (let i = 0; i < poly.outer.length; i++) {
      const lo = poly.outer[i][0];
      if (lo < minLon) minLon = lo;
      if (lo > maxLon) maxLon = lo;
    }
    const offs = [0];
    if (maxLon > 180) offs.push(-MASK_W);
    if (minLon < -180) offs.push(MASK_W);
    for (const dx of offs) {
      ctx.beginPath();
      for (const ring of rings) {
        ring.forEach(([lon, lat], i) => {
          const x = (lon + 180) / 360 * MASK_W + dx;
          const y = (90 - lat) / 180 * MASK_H;
          i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        });
        ctx.closePath();
      }
      ctx.fill('evenodd');
    }
  }
  // 主要湖泊：在陆地上覆盖为水体（红色像素 = 湖泊，白色 = 陆地，黑色 = 海洋）
  ctx.fillStyle = '#f00';
  for (const poly of getLakePolygons()) {
    const rings = [poly.outer, ...poly.holes];
    let minLon = Infinity, maxLon = -Infinity;
    for (let i = 0; i < poly.outer.length; i++) {
      const lo = poly.outer[i][0];
      if (lo < minLon) minLon = lo;
      if (lo > maxLon) maxLon = lo;
    }
    const offs = [0];
    if (maxLon > 180) offs.push(-MASK_W);
    if (minLon < -180) offs.push(MASK_W);
    for (const dx of offs) {
      ctx.beginPath();
      for (const ring of rings) {
        ring.forEach(([lon, lat], i) => {
          const x = (lon + 180) / 360 * MASK_W + dx;
          const y = (90 - lat) / 180 * MASK_H;
          i ? ctx.lineTo(x, y) : ctx.moveTo(x, y);
        });
        ctx.closePath();
      }
      ctx.fill('evenodd');
    }
  }
  const d = ctx.getImageData(0, 0, MASK_W, MASK_H).data;
  const m = new Uint8Array(MASK_W * MASK_H);
  for (let i = 0; i < m.length; i++) {
    m[i] = d[i * 4] > 127 ? (d[i * 4 + 1] > 127 ? 1 : 2) : 0;
  }
  return m;
}

/** 地表类型：0 = 海洋，1 = 陆地，2 = 内陆湖泊 */
export function surfaceType(lon, lat) {
  if (!_mask) _mask = buildMask();
  let x = Math.floor(((lon + 180) / 360) * MASK_W) % MASK_W;
  if (x < 0) x += MASK_W;
  const y = Math.floor((90 - lat) / 180 * MASK_H);
  if (y < 0 || y >= MASK_H) return 0;
  return _mask[y * MASK_W + x];
}

export function inLand(lon, lat) {
  return surfaceType(lon, lat) === 1;
}


// ---------- 湖面高程 ----------
// ETOPO1 格网在大型湖泊内部记录的是湖底地形（如苏必利尔湖 -130 m、里海 -660 m），
// 因此湖面海拔以主要湖泊的实测湖面高程为准；未收录的湖泊回退到周边地表高值估计。
const LAKE_SURFACE = [
  // [lon, lat, 湖面海拔 m]
  [51.0, 42.0, -28, 6],        // 里海
  [-87.0, 47.5, 183, 5],       // 苏必利尔湖
  [-87.0, 44.0, 176, 3],       // 密歇根湖
  [-82.0, 45.0, 176, 3],       // 休伦湖
  [-81.0, 42.2, 174, 2],       // 伊利湖
  [-78.0, 43.6, 74, 2.5],      // 安大略湖
  [-98.0, 52.5, 217, 3],       // 温尼伯湖
  [-121.0, 65.5, 156, 3.5],    // 大熊湖
  [-114.0, 61.5, 156, 3.5],    // 大奴湖
  [-110.0, 59.2, 213, 3],      // 阿萨巴斯卡湖
  [108.0, 53.5, 456, 3],       // 贝加尔湖
  [31.5, 61.0, 5, 2.5],        // 拉多加湖
  [35.5, 61.8, 33, 2.5],       // 奥涅加湖
  [33.0, -1.0, 1134, 2.5],     // 维多利亚湖
  [29.6, -6.5, 773, 3],        // 坦噶尼喀湖
  [34.5, -12.0, 474, 1.8],     // 马拉维湖
  [36.0, 3.5, 360, 2.5],       // 图尔卡纳湖
  [30.5, 1.5, 615, 1.5],       // 艾伯特湖
  [-69.5, -15.8, 3812, 2.5],   // 的喀喀湖
  [-67.0, -18.5, 3686, 1.5],   // 波波湖
  [14.5, 13.2, 280, 3],        // 乍得湖
  [137.3, -28.5, -15, 2.5],    // 艾尔湖
  [77.3, 42.4, 1607, 1.5],     // 伊塞克湖
  [74.5, 46.5, 342, 2.5],      // 巴尔喀什湖
  [81.5, 46.2, 347, 1.5],      // 阿拉湖
  [43.0, 38.6, 1640, 1.5],     // 凡湖
  [45.3, 37.7, 1275, 1.2],     // 乌尔米耶湖
  [100.2, 36.9, 3196, 1.8],    // 青海湖
  [59.5, 45.0, 42, 2.5],       // 咸海
  [32.5, 23.5, 183, 2],        // 纳赛尔湖
  [0.0, 7.0, 85, 2.5],         // 沃尔特湖
  [-28.0, -17.0, 485, 2],      // 卡里巴湖
  [-112.5, 41.0, 1280, 1.5],   // 大盐湖
  [32.5, -1.0, 1134, 1.2],     // 维多利亚湖（东侧）
  [-92.0, 12.0, 32, 2],        // 尼加拉瓜湖
  [37.3, 12.0, 1784, 1.2],     // 塔纳湖
  [32.6, -8.0, 793, 1.5],      // 鲁夸湖
  [29.0, -9.0, 917, 1.5],      // 姆韦鲁湖
  [30.0, -12.0, 1060, 1.5],    // 班韦乌卢湖
  [18.5, -2.0, 300, 2],        // 马伊恩东贝湖
  [18.0, -1.0, 340, 1.5],      // 通巴湖
  [-99.0, 66.0, 30, 2.5],      // 内蒂林湖
  [-100.0, 52.5, 254, 1.5],    // 温尼伯戈西斯湖
  [-98.0, 51.0, 248, 1.5],     // 马尼托巴湖
];

/** 湖面海拔（米）：查主要湖泊表，未命中时用周边 8 点地表最高值估计 */
export function lakeSurfaceElevation(lon, lat) {
  let best = null, bestD = Infinity;
  for (const [lo, la, h, r] of LAKE_SURFACE) {
    let dLon = Math.abs(lon - lo);
    if (dLon > 180) dLon = 360 - dLon;
    const d = Math.hypot(dLon * Math.cos(lat * Math.PI / 180), lat - la);
    if (d < r && d < bestD) { bestD = d; best = h; }
  }
  if (best !== null) return best;
  let mx = -Infinity;
  for (let k = 0; k < 8; k++) {
    const a = k * Math.PI / 4;
    const v = realElevation(lon + Math.cos(a) * 0.45, lat + Math.sin(a) * 0.45);
    if (v > mx) mx = v;
  }
  return mx > -40 ? mx : 0;
}

// ---------- 高程接口 ----------
/** 陆地高程（米）：真实格网 + 分形细节（山地起伏大、平原细腻） */
export function landElevation(lon, lat) {
  const base = realElevation(lon, lat);
  if (base <= 0) return Math.max(0, base + fbm(lon * 0.8 + 7, lat * 0.8 + 13, 3) * 36);
  const relief = Math.min(1, base / 3000);                 // 山地细节幅度更大
  const detail = (fbm(lon * 1.6 + 7, lat * 1.6 + 13, 5) - 0.5) * (50 + 170 * relief);
  return Math.max(0, base + detail);
}

/** 海洋深度（负值，米） */
export function oceanDepth(lon, lat) {
  const base = realElevation(lon, lat);
  const detail = (fbm(lon * 0.9 + 31, lat * 0.9 + 57, 3) - 0.5) * 100;
  return Math.min(0, base + detail);
}

/**
 * 高倍视图细部地形（按当前米/像素合成，仅用于地表视图补丁）：
 * 山地叠加脊状分形（山脊/沟谷），平原叠加弱颗粒，海洋叠加深海丘陵纹理。
 * 基础海拔仍来自 ETOPO1 真实格网，细部仅在真实分辨率之下补充视觉纹理。
 */
export function landFineDetail(lon, lat, base, mpp) {
  if (base <= 0) return 0;
  // 细节幅度同时取决于真实局部起伏（0.25° 格网邻域高差）与绝对海拔：
  // 平原/高原面内起伏小 → 保持平滑；山脉、裂谷、岛弧 → 明显起伏
  const relief = localRelief(lon, lat);
  const rn = Math.min(1, relief / 1800);
  const mountain = Math.max(0, Math.min(1, (base - 250) / 2400));
  const amp = Math.min(1, 0.78 * rn + 0.34 * mountain);
  if (amp <= 0.02) return 0;
  // 三个尺度，均按当前米/像素自适应（避免只有一个尺度导致「砂纸」或「糊块」）：
  // 主尺度约 55 个屏幕像素（对应 3～15 km 山脊系统），中尺度 1/3.2，细尺度 1/10
  const L1 = Math.max(2600, mpp * 55);
  const L2 = Math.max(700, L1 / 3.2);
  const L3 = Math.max(220, L2 / 3.2);
  const f1 = 111000 / L1, f2 = 111000 / L2, f3 = 111000 / L3;
  // 轻度域扭曲，打散规则噪声网格感
  const wx = (valueNoise(lon * f1 * 0.6 + 3.7, lat * f1 * 0.6 + 8.3) - 0.5) * 1.6;
  const wr = (valueNoise(lon * f1 * 0.45 + 11.1, lat * f1 * 0.45 + 4.9) - 0.5) * 1.3;
  const n1 = fbm(lon * f1 + 17.3 + wx, lat * f1 + 41.7 + wx, 4);
  const r1 = Math.pow(1 - Math.abs(2 * n1 - 1), 1.45);        // 脊状：山脊更锐利、沟谷更开阔
  const n2 = fbm(lon * f2 + 5.1 + wr, lat * f2 + 9.9 - wr, 3);
  const r2 = Math.pow(1 - Math.abs(2 * n2 - 1), 1.25);
  const n3 = fbm(lon * f3 + 2.3, lat * f3 + 6.7, 2);
  return (r1 - 0.52) * (14 + 300 * amp)
       + (r2 - 0.52) * (6 + 130 * amp)
       + (n3 - 0.5) * (3 + 58 * amp);
}

export function seafloorDetail(lon, lat, base, mpp) {
  if (base >= 0) return 0;
  const relief = localRelief(lon, lat);
  const rn = Math.min(1, relief / 9000);
  const deep = Math.min(1, -base / 5000);
  const amp = Math.min(1, 0.35 + 0.45 * deep + 0.5 * rn);
  const L1 = Math.max(2800, mpp * 60);
  const L2 = Math.max(750, L1 / 3.2);
  const f1 = 111000 / L1, f2 = 111000 / L2;
  const n1 = fbm(lon * f1 + 71.1, lat * f1 + 23.7, 4);
  const r1 = Math.pow(1 - Math.abs(2 * n1 - 1), 1.35);
  const n2 = fbm(lon * f2 + 12.7, lat * f2 + 44.3, 2);
  return (r1 - 0.55) * (40 + 170 * amp) + (n2 - 0.5) * (12 + 46 * amp);
}

/**
 * 细节噪声增量（与 landElevation / 海洋深度函数公式一致）：
 * 供 3D 纹理等批量采样复用已双三次插值好的基础高程，避免逐像素重复插值。
 * 返回可叠加到 base 上的增量，最终由调用方按 land 夹紧到 [0,∞) / (-∞,0]。
 */
export function elevationDetail(lon, lat, land, base, oct = 5) {
  if (land) {
    if (base <= 0) return fbm(lon * 0.8 + 7, lat * 0.8 + 13, 3) * 36;
    const relief = Math.min(1, base / 3000);
    return (fbm(lon * 1.6 + 7, lat * 1.6 + 13, oct) - 0.5) * (50 + 170 * relief);
  }
  return (fbm(lon * 0.9 + 31, lat * 0.9 + 57, Math.min(oct, 3)) - 0.5) * 100;
}

/**
 * 程序化海拔（米）：返回 { elevation, land }
 */
export function elevationAt(lon, lat) {
  const t = surfaceType(lon, lat);
  if (t === 2) return { elevation: lakeSurfaceElevation(lon, lat), land: false, lake: true };
  if (t === 0) return { elevation: oceanDepth(lon, lat), land: false };
  return { elevation: landElevation(lon, lat), land: true };
}

// 分层设色色标（海拔 m → rgb）
const LAND_STOPS = [
  [0,     [70, 132, 80]],
  [250,   [104, 152, 88]],
  [800,   [158, 164, 100]],
  [1500,  [186, 158, 104]],
  [2500,  [164, 130, 98]],
  [3800,  [148, 126, 112]],
  [5000,  [176, 162, 148]],
  [6200,  [236, 240, 246]]
];

function gradient(stops, v) {
  if (v <= stops[0][0]) return stops[0][1];
  for (let i = 1; i < stops.length; i++) {
    if (v <= stops[i][0]) {
      const [h0, c0] = stops[i - 1], [h1, c1] = stops[i];
      const t = (v - h0) / (h1 - h0 || 1);
      return [0, 1, 2].map(k => Math.round(c0[k] + (c1[k] - c0[k]) * t));
    }
  }
  return stops[stops.length - 1][1];
}

/** 海拔 -> 平滑分层设色（Hypsometric tint） */
export function elevationColor(h, land) {
  if (!land) {
    const d = Math.min(1, Math.max(0, -h / 5800));
    return gradient([
      [0,   [30, 88, 140]],   // 浅海
      [0.35,[14, 58, 104]],
      [1,   [5, 16, 40]]      // 深海
    ], d);
  }
  return gradient(LAND_STOPS, h);
}

/**
 * 分层设色查表（1 m 分辨率，打包为 0xRRGGBB）：
 * 3D 纹理逐像素设色用查表替代函数调用 + 数组分配，显著降低 GC 压力。
 */
let _lut = null;
export function elevationColorLUT() {
  if (_lut) return _lut;
  const land = new Uint32Array(6401);
  for (let h = 0; h <= 6400; h++) {
    const c = elevationColor(h, true);
    land[h] = (c[0] << 16) | (c[1] << 8) | c[2];
  }
  const sea = new Uint32Array(12001);
  for (let d = 0; d <= 12000; d++) {
    const c = elevationColor(-d, false);
    sea[d] = (c[0] << 16) | (c[1] << 8) | c[2];
  }
  _lut = { land, sea };
  return _lut;
}

export function elevationLabel(h, lake = false) {
  if (lake) return `湖面 ${Math.round(h)} m`;
  if (h < 0) {
    const d = -h;
    return d > 3000 ? `深海 ${(d / 1000).toFixed(1)} km` : `浅海 ${Math.round(d)} m`;
  }
  if (h < 200) return `平原 ${Math.round(h)} m`;
  if (h < 800) return `丘陵 ${Math.round(h)} m`;
  if (h < 1800) return `高原 ${Math.round(h)} m`;
  if (h < 3200) return `山地 ${Math.round(h)} m`;
  if (h < 5000) return `高山 ${Math.round(h)} m`;
  return `雪线 ${Math.round(h)} m`;
}
