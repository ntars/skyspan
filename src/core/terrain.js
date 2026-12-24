// 高程内核：全球 0.1° 真实高程/水深格网（Mapzen/AWS Terrain Tiles 6 级 2.4 km 重采样，含 SRTM/ASTER/ETOPO1/GEBCO）
// + 双三次 Catmull-Rom 插值 + 局部起伏驱动的分形细节噪声
// 陆地/湖泊/冰川类型由 Natural Earth 1:10m 多边形 evenodd 精确判定（1° 网格索引）
// 说明：0.1° 格网（约 11 km 格距，5 m 量化）；测点海拔/水深主值来自真实高程数据。
import { getLandPolygons, getLakePolygons } from '../data/coastlines.js';
import { ELEV_W, ELEV_H, ELEV_LAT0, ELEV_LON0, ELEV_DEG } from '../data/elevation.js';

// ---------- 真实高程格网 ----------
// 由 loadElevation()（Worker 异步解码 public/data/elevation.bin）注入；未加载前访问会抛出明确错误
let _grid = null;
/** 注入已解码的高程格网（Int16Array，米）；同时重置依赖它的起伏场缓存 */
export function setElevGrid(g) {
  _grid = g;
  _rough = null; _roughBuf = null; _roughRow = 0;
}
export function hasElevGrid() { return !!_grid; }
function grid() {
  if (!_grid) throw new Error('高程数据尚未加载（loadElevation 未完成）');
  return _grid;
}
/** 供批量纹理采样器复用已解码的高程格网（避免重复解码） */
export function elevGrid() { return grid(); }

// ---------- 真实局部起伏场（0.1° 格网 3×3 邻域高差，米） ----------
// 用于驱动程序化细节幅度：平原/高原面内起伏小 → 保持平滑，山脉与裂谷带起伏大 → 叠加更多细节
// 全量 3600×1800 计算量约 5800 万次采样（一次性 ~140 ms）；改为由 App 每帧调用 primeRelief(budgetMs) 分帧构建，
// 完成前 localRelief 退化为按点现算（结果近似，仅过渡期使用），避免进入地表时出现单帧长阻塞。
let _rough = null, _roughBuf = null, _roughRow = 0;

/** 分帧构建局部起伏场；完成返回 true。每帧预算 budgetMs（毫秒） */
export function primeRelief(budgetMs = 2) {
  if (_rough) return true;
  const g = grid();
  if (!_roughBuf) { _roughBuf = new Float32Array(ELEV_W * ELEV_H); _roughRow = 0; }
  const t0 = (typeof performance !== 'undefined' ? performance.now() : Date.now());
  const buf = _roughBuf;
  while (_roughRow < ELEV_H) {
    const y = _roughRow;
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
      buf[y * ELEV_W + x] = mx - mn;
    }
    _roughRow++;
    if ((_roughRow & 7) === 0 && (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0 >= budgetMs) return false;
  }
  _rough = buf;
  return true;
}

/** 按点现算 3×3 邻域高差（起伏场构建完成前的过渡路径） */
function roughAt(lon, lat) {
  const g = grid();
  const cx = Math.max(0, Math.min(ELEV_W - 1, Math.round((lon - ELEV_LON0) / ELEV_DEG)));
  const cy = Math.max(0, Math.min(ELEV_H - 1, Math.round((lat - ELEV_LAT0) / ELEV_DEG)));
  let mn = 1e9, mx = -1e9;
  const y0 = cy > 0 ? cy - 1 : 0, y1 = cy < ELEV_H - 1 ? cy + 1 : cy;
  const x0 = cx > 0 ? cx - 1 : 0, x1 = cx < ELEV_W - 1 ? cx + 1 : cx;
  for (let yy = y0; yy <= y1; yy++) {
    const row = yy * ELEV_W;
    for (let xx = x0; xx <= x1; xx++) {
      const v = g[row + xx];
      if (v < mn) mn = v;
      if (v > mx) mx = v;
    }
  }
  return mx - mn;
}

/** 双线性插值局部起伏（米） */
export function localRelief(lon, lat) {
  const r = _rough;
  if (!r) return roughAt(lon, lat);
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

// ---------- 陆地/湖泊精确判定（Natural Earth 原始矢量多边形 + 1° 空间网格索引） ----------
// 原先用 2048×1024 栅格掩膜，赤道处约 19 km/像素，光标读数与边界会出现公里级偏差；
// 改为对 1:10m 多边形（0.001° ≈ 111 m 量化）做 evenodd 精确判定，并建立 1° 网格索引避免全量遍历。
// 同时省去启动期 40 万顶点的掩膜光栅化。
const IDX_GX = 360, IDX_GY = 180;
let _geoIdx = null;

function pointInRing(lon, lat, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function buildCellIndex(polys, kind) {
  const cells = new Array(IDX_GX * IDX_GY);
  for (let idx = 0; idx < polys.length; idx++) {
    const poly = polys[idx];
    const rings = [poly.outer, ...poly.holes];
    let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
    for (let r = 0; r < rings.length; r++) {
      const ring = rings[r];
      for (let i = 0; i < ring.length; i++) {
        const x = ring[i][0], y = ring[i][1];
        if (x < minLon) minLon = x;
        if (x > maxLon) maxLon = x;
        if (y < minLat) minLat = y;
        if (y > maxLat) maxLat = y;
      }
    }
    const entry = { kind, outer: poly.outer, holes: poly.holes, minLon, maxLon, minLat, maxLat };
    const cy0 = Math.max(0, Math.min(IDX_GY - 1, Math.floor(minLat + 90)));
    const cy1 = Math.max(0, Math.min(IDX_GY - 1, Math.floor(maxLat + 90)));
    for (const s of [-360, 0, 360]) {
      const a = Math.max(-180, minLon + s), b = Math.min(180, maxLon + s);
      if (a >= b) continue;
      const cx0 = Math.max(0, Math.min(IDX_GX - 1, Math.floor(a + 180)));
      const cx1 = Math.max(0, Math.min(IDX_GX - 1, Math.floor(b + 180)));
      for (let cy = cy0; cy <= cy1; cy++) {
        const row = cy * IDX_GX;
        for (let cx = cx0; cx <= cx1; cx++) {
          const k = row + cx;
          const list = cells[k] || (cells[k] = []);
          if (list.length === 0 || list[list.length - 1] !== entry) list.push(entry);
        }
      }
    }
  }
  return cells;
}

function buildGeoIndex() {
  return {
    land: buildCellIndex(getLandPolygons(), 'land'),
    lakes: buildCellIndex(getLakePolygons(), 'lake')
  };
}

/** 返回 0 海洋 / 1 陆地 / 2 内陆水体（含陆地多边形里的洞：里海等） */
function testCells(cells, lon, lat) {
  const cx = Math.max(0, Math.min(IDX_GX - 1, Math.floor(lon + 180)));
  const cy = Math.max(0, Math.min(IDX_GY - 1, Math.floor(lat + 90)));
  const list = cells[cy * IDX_GX + cx];
  if (!list) return 0;
  for (let e = 0; e < list.length; e++) {
    const entry = list[e];
    if (lat < entry.minLat || lat > entry.maxLat) continue;
    for (const s of [-360, 0, 360]) {
      const l = lon + s;
      if (l < entry.minLon || l > entry.maxLon) continue;
      if (!pointInRing(l, lat, entry.outer)) continue;
      let inHole = false;
      for (let h = 0; h < entry.holes.length; h++) {
        if (pointInRing(l, lat, entry.holes[h])) { inHole = true; break; }
      }
      if (entry.kind === 'lake') {
        if (!inHole) return 2;
      } else {
        return inHole ? 2 : 1;
      }
    }
  }
  return 0;
}

/** 地表类型：0 = 海洋，1 = 陆地，2 = 内陆湖泊（精确多边形判定） */
export function surfaceType(lon, lat) {
  if (!(lat >= -90 && lat <= 90)) return 0;
  if (!_geoIdx) _geoIdx = buildGeoIndex();
  const lo = ((lon + 540) % 360) - 180;
  const lake = testCells(_geoIdx.lakes, lo, lat);
  if (lake) return 2;
  return testCells(_geoIdx.land, lo, lat);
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

/** 2 倍频程归一化值噪声（世界缓存图等粗分辨率采样用，均值 0.5、范围 [0,1]） */
function fbmFast(x, y) {
  const n0 = valueNoise(x, y), n1 = valueNoise(x * 2.07 + 11.3, y * 2.07 + 5.7);
  return (n0 + 0.5 * n1) / 1.5;
}

/**
 * 世界缓存图专用快速高程采样（米，带符号）：双线性真实格网 + 2 倍频程细节。
 * 世界图 20 km/px 量级，双三次与更高倍频程在此尺度不可分辨；热路径逐像素调用，需尽量少运算。
 * type: 0 海洋 / 1 陆地 / 2 湖泊 / 3 冰川冰盖 / 4 浮冰架
 */
export function elevationWorldFast(lon, lat, type) {
  if (type === 2 || type === 4) return 0;
  const g = grid();
  let fx = (lon - ELEV_LON0) / ELEV_DEG;
  let fy = (lat - ELEV_LAT0) / ELEV_DEG;
  if (fx < 0) fx = 0; else if (fx > ELEV_W - 1.0001) fx = ELEV_W - 1.0001;
  if (fy < 0) fy = 0; else if (fy > ELEV_H - 1.0001) fy = ELEV_H - 1.0001;
  const x0 = fx | 0, y0 = fy | 0, tx = fx - x0, ty = fy - y0;
  const i = y0 * ELEV_W + x0;
  const r0 = g[i] + (g[i + 1] - g[i]) * tx;
  const r1 = g[i + ELEV_W] + (g[i + ELEV_W + 1] - g[i + ELEV_W]) * tx;
  const b = r0 + (r1 - r0) * ty;
  if (type === 0) {
    const h = b + (fbmFast(lon * 0.9 + 31, lat * 0.9 + 57) - 0.5) * 100;
    return h < 0 ? h : 0;
  }
  let h;
  if (b <= 0) {
    h = b + fbmFast(lon * 0.8 + 7, lat * 0.8 + 13) * 36;
  } else {
    const detail = (fbmFast(lon * 1.6 + 7, lat * 1.6 + 13) - 0.5) * (50 + 170 * Math.min(1, b / 3000));
    h = b + detail * (type === 3 ? 0.3 : 1);
  }
  return h > 0 ? h : 0;
}

/**
 * 高倍视图细部地形（按当前米/像素合成，仅用于地表视图补丁）：
 * 山地叠加脊状分形（山脊/沟谷），平原叠加弱颗粒，海洋叠加深海丘陵纹理。
 * 基础海拔仍来自 ETOPO1 真实格网，细部仅在真实分辨率之下补充视觉纹理。
 */
export function landFineDetail(lon, lat, base, mpp) {
  if (base <= 0) return 0;
  // 细节幅度同时取决于真实局部起伏（0.1° 格网邻域高差）与绝对海拔：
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
  let h = (r1 - 0.52) * (14 + 300 * amp)
        + (r2 - 0.52) * (6 + 130 * amp)
        + (n3 - 0.5) * (3 + 58 * amp);
  // 米级微起伏：按缩放逐级叠加（波长 80 m → 25 m → 8 m，振幅按波长等比衰减，保持坡度合理）；
  // 仅在波长 ≥ 5 个屏幕像素时启用，远景不引入亚像素噪点；高倍（亚米~米/像素）下呈现岩石/积雪表面质感。
  let Lm = L3, Am = 2.2 + 4.4 * amp;
  for (let o = 0; o < 3; o++) {
    Lm = Math.max(2.5, Lm / 3.2);
    if (Lm < mpp * 5) break;
    const fm = 111000 / Lm;
    const nm = fbm(lon * fm + 19.3 + 3.1 * o, lat * fm + 51.1 + 7.7 * o, 2);
    h += (Math.pow(1 - Math.abs(2 * nm - 1), 1.3) - 0.52) * Am;
    Am *= 0.42;
  }
  return h;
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
  // 归一化经度到 [-180, 180)，避免窗口跨日界线时高程格网被夹到边缘
  lon = ((lon + 540) % 360) - 180;
  lat = Math.max(-89.999, Math.min(89.999, lat));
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
