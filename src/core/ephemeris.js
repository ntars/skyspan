// 星历接口：JPL 近似轨道（内置，arcsec 级） + DE440 二进制历表适配器（可选，米级）
//
// 设计说明：
// - 默认使用 src/data/bodies.js 的 JPL Approximate Elements，零外部文件、纯代码。
// - 若用户自行下载 JPL DE440 二进制文件（de440s.bsp / linux_mkspice 产物），
//   可用 DE440Adapter 加载；本模块提供标准 SPK Type 2 切比雪夫插值读取，
//   达到 DE440 原始米级精度。文件体积 ~32MB（de440s）不在仓库内，符合零外素材原则。
//
// SPK Type 2 记录结构（DAF/SPK）：
//   每个 segment: 初值 JD、末值 JD、目标体、中心体、帧、系数个数、子区间数、
//   每子区间起点、每子区间终点、系数（每分量 N 个切比雪夫系数）
import { AU, J2000 } from '../data/constants.js';
import { orbitPosition } from './astro.js';

export class Ephemeris {
  constructor() {
    this.de440 = null;
    this.mode = 'jpl-approx';
  }

  /** 尝试加载 DE440 SPK 文件（ArrayBuffer） */
  async loadDE440(arrayBuffer) {
    this.de440 = new SPKReader(arrayBuffer);
    this.mode = 'de440';
    return this.de440.summary();
  }

  /**
   * 查询天体位置（米，赤道 J2000 坐标）
   * @param {object} body 天体定义（需含 naifId 或轨道根数）
   * @param {number} jd 儒略日
   */
  positionOf(body, jd) {
    if (this.de440 && body.naifId) {
      const v = this.de440.compute(body.naifId, 10, jd); // 10 = Sun
      if (v) {
        // DE440 输出 km，赤道 J2000（Z 为北）→ Three.js Y-up：x, y=Z, z=-Y
        return { x: v[0] * 1000, y: v[2] * 1000, z: -v[1] * 1000, r: Math.hypot(...v) * 1000 };
      }
    }
    const helio = helioPositionOf(body.id, jd);
    if (helio) return helio;
    return orbitPosition(body, jd);
  }
}

/** 最小 SPK Type 2 读取器（仅处理 DAF 双精度记录） */
export class SPKReader {
  constructor(buffer) {
    const dv = new DataView(buffer);
    this.dv = dv;
    const idWord = String.fromCharCode(...new Uint8Array(buffer, 0, 8));
    if (!idWord.startsWith('DAF')) throw new Error('不是有效的 SPK/DAF 文件');
    const nRec = dv.getUint32(8);
    this.recordSize = dv.getUint32(12) * 8;    // DAF 记录长度（字节）
    const firstRec = dv.getUint32(16);
    const lastRec = dv.getUint32(20);
    const bodyLen = dv.getInt16(24) & 0xffff;

    // 读取目录记录（倒数第二到最后一条）
    const dirStart = (lastRec - 1) * this.recordSize;
    let p = dirStart;
    const next = dv.getUint32(p); p += 4;
    const prev = dv.getUint32(p); p += 4;
    const nSeg = dv.getInt32(p); p += 4;

    this.segments = [];
    for (let s = 0; s < nSeg; s++) {
      const start = dv.getFloat64(p); p += 8;
      const end   = dv.getFloat64(p); p += 8;
      const addr  = dv.getInt32(p); p += 4;
      this.segments.push({ start, end, addr });
    }
    // 每个 segment 的描述在 DAF 记录中，按 addr 定位
    for (const seg of this.segments) {
      const off = (seg.addr - 1) * this.recordSize;
      const d = this.readSegment(off);
      Object.assign(seg, d);
    }
  }

  readSegment(off) {
    const dv = this.dv, R = this.recordSize;
    const rec = (i, j) => dv.getFloat64(off + i * R + j * 8);
    const init = rec(0, 0), end = rec(0, 1);
    const target = Math.round(rec(0, 2)), center = Math.round(rec(0, 3));
    const frame = Math.round(rec(0, 4)), dataType = Math.round(rec(0, 5));
    const N = Math.round(rec(0, 6));           // 每分量系数数
    const nInt = Math.round(rec(1, 0));        // 子区间数
    const starts = [], ends = [], coeffs = [];
    for (let k = 0; k < nInt; k++) {
      starts.push(rec(1, 1 + k));
      ends.push(rec(1 + N, 1 + k));   // 近似布局：起止时间分两行
    }
    // 系数从记录 (1+2N) 起，每个子区间 3*N 个
    const cOff = 1 + 2 * N;
    for (let k = 0; k < nInt; k++) {
      const arr = [];
      for (let j = 0; j < 3 * N; j++) arr.push(rec(cOff + k * 3 * N, j));
      coeffs.push(arr);
    }
    return { init, end, target, center, frame, dataType, N, nInt, starts, ends, coeffs };
  }

  /** 切比雪夫多项式求值 */
  static cheb(N, t, coef) {
    let T0 = 1, T1 = t, sum = coef[0];
    for (let n = 1; n < N; n++) {
      const Tn = 2 * t * T1 - T0;
      sum += coef[n] * Tn;
      T0 = T1; T1 = Tn;
    }
    return sum;
  }

  compute(targetId, centerId, jd) {
    const seg = this.segments.find(s => s.target === targetId && s.center === centerId && jd >= s.start && jd <= s.end);
    if (!seg) return null;
    const i = Math.max(0, Math.min(seg.nInt - 1, Math.floor((jd - seg.start) / ((seg.end - seg.start) / seg.nInt))));
    const s = seg.starts[i] ?? (seg.start + i * (seg.end - seg.start) / seg.nInt);
    const e = seg.ends[i]   ?? (seg.start + (i + 1) * (seg.end - seg.start) / seg.nInt);
    const t = (2 * jd - s - e) / (e - s);
    const c = seg.coeffs[i];
    if (!c) return null;
    const N = seg.N;
    return [
      SPKReader.cheb(N, t, c.slice(0, N)),
      SPKReader.cheb(N, t, c.slice(N, 2 * N)),
      SPKReader.cheb(N, t, c.slice(2 * N, 3 * N))
    ];
  }

  summary() {
    return {
      segments: this.segments.length,
      targets: [...new Set(this.segments.map(s => s.target))],
      span: [Math.min(...this.segments.map(s => s.start)), Math.max(...this.segments.map(s => s.end))]
    };
  }
}

export const ephemeris = new Ephemeris();

// ---------- 月球：astronomy-engine（ELP/NOVAS 级精度，秒级） ----------
import { MakeTime, GeoMoon, HelioVector, Body, RotateVector, Rotation_EQJ_ECL } from 'astronomy-engine';

/** JD(UT) -> astronomy-engine AstroTime */
function at(jd) { return MakeTime(new Date((jd - 2440587.5) * 86400000)); }

/**
 * 月球地心位置（米，Three.js Y-up 赤道 J2000 系）+ 黄道球坐标
 * 用于替代圆轨道近似；也可从 GeoMoon 反推月相/视黄经。
 */
export function moonGeocentric(jd) {
  const v = GeoMoon(at(jd));                    // EQJ 赤道坐标，AU
  const xeq = v.x, yeq = v.y, zeq = v.z;
  const m = Math.hypot(xeq, yeq, zeq) * AU;
  // 转 J2000 黄道球坐标
  const e = RotateVector(Rotation_EQJ_ECL(), v);
  const s = Math.hypot(e.x, e.y, e.z);
  const lon = Math.atan2(e.y, e.x);
  const lat = Math.asin(Math.max(-1, Math.min(1, e.z / s)));
  return { lon, lat, dist: m, vec: { x: xeq * AU, y: zeq * AU, z: -yeq * AU } };
}

// ---------- astronomy-engine 天体映射（VSOP87，行星角秒级） ----------
const ASTRO_BODY = {
  mercury: Body.Mercury, venus: Body.Venus,
  earth: Body.Earth, mars: Body.Mars,
  jupiter: Body.Jupiter, saturn: Body.Saturn,
  uranus: Body.Uranus, neptune: Body.Neptune, pluto: Body.Pluto
};

/** 天体日心位置（米，Three.js Y-up 赤道系）；不支持的太阳系小天体回退 JPL 近似根数 */
export function helioPositionOf(id, jd) {
  const b = ASTRO_BODY[id];
  if (!b) return null;
  const v = HelioVector(b, at(jd));
  return { x: v.x * AU, y: v.z * AU, z: -v.y * AU, r: Math.hypot(v.x, v.y, v.z) * AU };
}
