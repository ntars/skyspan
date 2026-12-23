// 矢量多边形扫描线栅格化（evenodd：外环 + 洞，支持经度环绕）
// 用途：把 Natural Earth 1:10m 陆地/湖泊/冰川多边形直接光栅化为「类型图」（0 海洋 / 1 陆地 / 2 湖泊 / 3 冰川冰盖 / 4 浮冰架）。
// 性能说明：Canvas2D 的 evenodd 填充在 40 万顶点级别多边形上会退化到数秒（软件光栅化更甚），
// 这里用活动边表（AET）扫描线：O(E + 行×活动边 + 覆盖像素)，2048×1024 全域掩膜 ~ 100 ms 量级。

const _bb = new WeakMap();

/** 多边形经纬包围盒（缓存） */
function bboxOf(poly) {
  let bb = _bb.get(poly);
  if (bb) return bb;
  let minLon = Infinity, maxLon = -Infinity, minLat = Infinity, maxLat = -Infinity;
  const rings = [poly.outer, ...poly.holes];
  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r];
    for (let i = 0; i < ring.length; i++) {
      const x = ring[i][0], y = ring[i][1];
      if (x < minLon) minLon = x; if (x > maxLon) maxLon = x;
      if (y < minLat) minLat = y; if (y > maxLat) maxLat = y;
    }
  }
  bb = [minLon, maxLon, minLat, maxLat];
  _bb.set(poly, bb);
  return bb;
}

const _xs = [];

/**
 * 把一个多边形以 evenodd 规则填充进类型图
 * 投影为线性：x = ax * lon + bx，y = ay * lat + by
 * @param {Uint8Array} types 目标类型图（w×h）
 * @param {number} w 画布宽（像素）
 * @param {number} h 画布高（像素）
 * @param {object} poly { outer:[[lon,lat]...], holes:[...] }
 * @param {number} ax,bx,ay,by 线性投影系数
 * @param {number} type 写入的类型值
 */
function fillPoly(types, w, h, poly, ax, bx, ay, by, type) {
  // 收集边（像素坐标），并按起始行分桶
  const ex = [], ey0 = [], eslope = [], er1 = [];
  const rings = [poly.outer, ...poly.holes];
  let rowMin = h, rowMax = 0;
  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r];
    const n = ring.length;
    if (n < 3) continue;
    let pxPrev = ax * ring[n - 1][0] + bx, pyPrev = ay * ring[n - 1][1] + by;
    for (let i = 0; i < n; i++) {
      const p = ring[i];
      const px = ax * p[0] + bx, py = ay * p[1] + by;
      if (py !== pyPrev) {
        let x0 = pxPrev, y0 = pyPrev, x1 = px, y1 = py;
        if (y0 > y1) { let t = x0; x0 = x1; x1 = t; t = y0; y0 = y1; y1 = t; }
        // 像素中心行 y = row + 0.5 落在 [y0, y1)
        const r0 = Math.ceil(y0 - 0.5), r1 = Math.ceil(y1 - 0.5);
        if (r1 > 0 && r0 < h && r1 > r0) {
          const cr0 = r0 < 0 ? 0 : r0, cr1 = r1 > h ? h : r1;
          ex.push(x0); ey0.push(y0); eslope.push((x1 - x0) / (y1 - y0)); er1.push(cr1);
          rowMin = Math.min(rowMin, cr0); rowMax = Math.max(rowMax, cr1);
        }
      }
      pxPrev = px; pyPrev = py;
    }
  }
  const nE = ex.length;
  if (!nE || rowMax <= rowMin) return;
  const span = rowMax - rowMin;
  const buckets = new Array(span);
  for (let e = 0; e < nE; e++) {
    // 边的起始行（clamp 到 [rowMin, rowMax)）
    const y0 = ey0[e];
    let r0 = Math.ceil(y0 - 0.5);
    if (r0 < rowMin) r0 = rowMin;
    const k = r0 - rowMin;
    (buckets[k] || (buckets[k] = [])).push(e);
  }
  let active = [];
  for (let ri = 0; ri < span; ri++) {
    const r = rowMin + ri;
    // 移除已结束的边
    let keep = 0;
    for (let a = 0; a < active.length; a++) { const e = active[a]; if (er1[e] > r) active[keep++] = e; }
    active.length = keep;
    const b = buckets[ri];
    if (b) { for (let q = 0; q < b.length; q++) active.push(b[q]); }
    if (!active.length) continue;
    const yc = r + 0.5;
    _xs.length = 0;
    for (let a = 0; a < active.length; a++) {
      const e = active[a];
      _xs.push(ex[e] + (yc - ey0[e]) * eslope[e]);
    }
    if (_xs.length < 2) continue;
    _xs.sort((p, q) => p - q);
    const base = r * w;
    const m = _xs.length & ~1;
    for (let k = 0; k < m; k += 2) {
      let xa = Math.ceil(_xs[k] - 0.5), xb = Math.ceil(_xs[k + 1] - 0.5);
      if (xa < 0) xa = 0;
      if (xb > w) xb = w;
      if (xb > xa) types.fill(type, base + xa, base + xb);
    }
  }
}

/**
 * 批量栅格化多边形列表到类型图
 * @param {Uint8Array} types 目标类型图（调用方负责初始化底色）
 * @param {number} w,h 尺寸
 * @param {Array} polys 多边形数组
 * @param {number} ax,bx,ay,by 线性投影：x = ax*lon + bx，y = ay*lat + by
 * @param {number|function} type 写入类型（或 polygon → type）
 * @param {number} wrapDx 经度 ±360° 对应的像素平移量（0 表示不做环绕副本）
 */
export function rasterTypes(types, w, h, polys, ax, bx, ay, by, type, wrapDx) {
  const tFn = typeof type === 'function' ? type : null;
  for (let i = 0; i < polys.length; i++) {
    const poly = polys[i];
    const bb = bboxOf(poly);
    // 纬度方向投影（ay 为负：北纬小 y）
    let yA = ay * bb[2] + by, yB = ay * bb[3] + by;
    if (yA > yB) { const t = yA; yA = yB; yB = t; }
    if (yB < 0 || yA > h) continue;
    const xLonMin = ax * bb[0] + bx, xLonMax = ax * bb[1] + bx;
    const tp = tFn ? tFn(poly) : type;
    if (wrapDx > 0) {
      // 只尝试可能的环绕副本：bbox 与画布相交才执行
      if (xLonMax >= 0 && xLonMin <= w) fillPoly(types, w, h, poly, ax, bx, ay, by, tp);
      if (xLonMax + wrapDx >= 0 && xLonMin + wrapDx <= w) fillPoly(types, w, h, poly, ax, bx + wrapDx, ay, by, tp);
      if (xLonMax - wrapDx >= 0 && xLonMin - wrapDx <= w) fillPoly(types, w, h, poly, ax, bx - wrapDx, ay, by, tp);
    } else if (xLonMax >= 0 && xLonMin <= w) {
      fillPoly(types, w, h, poly, ax, bx, ay, by, tp);
    }
  }
}
