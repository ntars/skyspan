// 天文计算内核：儒略日、开普勒方程、JPL 近似轨道、坐标变换
// 坐标约定：对外统一输出 Three.js 右手系 Y-up 坐标（单位：米）
//   X → 春分点方向，Y → 北天极（赤道北），Z → -Y_赤道
import { AU, DEG, J2000, OBLIQUITY } from '../data/constants.js';

/** 日期 -> 儒略日 (UT) */
export function julianDate(date) {
  return date.getTime() / 86400000 + 2440587.5;
}

/** 儒略日 -> 日期 */
export function dateFromJD(jd) {
  return new Date((jd - 2440587.5) * 86400000);
}

/** 从 J2000 起算的儒略世纪数 */
export function centuriesSinceJ2000(jd) {
  return (jd - J2000) / 36525;
}

/** 归一化角度到 [0, 2π) */
export function norm2pi(a) {
  const t = a % (Math.PI * 2);
  return t < 0 ? t + Math.PI * 2 : t;
}

/** 求解开普勒方程 M = E - e·sinE（牛顿迭代，带保护） */
export function solveKepler(M, e) {
  M = norm2pi(M);
  let E = e < 0.8 ? M : Math.PI;
  for (let k = 0; k < 24; k++) {
    const f = E - e * Math.sin(E) - M;
    const fp = 1 - e * Math.cos(E);
    const d = f / fp;
    E -= d;
    if (Math.abs(d) < 1e-13) break;
  }
  return E;
}

/** 黄道直角坐标 (xe, ye, ze) → Three.js Y-up 赤道坐标 (x, y, z) */
export function eclipticToThree(xe, ye, ze) {
  const ce = Math.cos(OBLIQUITY), se = Math.sin(OBLIQUITY);
  const xeq = xe;
  const yeq = ye * ce - ze * se;
  const zeq = ye * se + ze * ce;
  return { x: xeq, y: zeq, z: -yeq };
}

/**
 * JPL 近似轨道根数 -> Three.js Y-up 赤道直角坐标（米）
 * 返回 { x, y, z, r, lon, lat }（lon/lat 为黄道坐标，弧度）
 */
export function orbitPosition(body, jd) {
  const T = centuriesSinceJ2000(jd);
  const a  = ((body.a  ?? 0) + (body.da  ?? 0) * T) * AU;
  const e  = Math.min(0.99, Math.max(0, (body.e ?? 0) + (body.de ?? 0) * T));
  const i  = ((body.i  ?? 0) + (body.di  ?? 0) * T) * DEG;
  const L  = ((body.L  ?? 0) + (body.dL  ?? 0) * T) * DEG;
  const pi = ((body.peri ?? 0) + (body.dperi ?? 0) * T) * DEG;
  const Om = ((body.node ?? 0) + (body.dnode ?? 0) * T) * DEG;

  const M = norm2pi(L - pi);
  const E = solveKepler(M, e);
  const nu = Math.atan2(Math.sqrt(1 - e * e) * Math.sin(E), Math.cos(E) - e);
  const r = a * (1 - e * Math.cos(E));
  const w = pi - Om;                 // 近点幅角
  const u = w + nu;                  // 纬度参数

  // 黄道面坐标
  const xe = r * (Math.cos(Om) * Math.cos(u) - Math.sin(Om) * Math.sin(u) * Math.cos(i));
  const ye = r * (Math.sin(Om) * Math.cos(u) + Math.cos(Om) * Math.sin(u) * Math.cos(i));
  const ze = r * (Math.sin(u) * Math.sin(i));

  const v = eclipticToThree(xe, ye, ze);
  return { ...v, r, lon: Math.atan2(ye, xe), lat: Math.asin(ze / (r || 1)) };
}

/** 轨道椭圆采样（Three.js 坐标，单位米） */
export function sampleOrbit(body, N = 360) {
  const a = (body.a || 0) * AU;
  const e = Math.min(0.99, Math.max(0, body.e || 0));
  const inc = (body.i || 0) * DEG;
  const pi = (body.peri || 0) * DEG;
  const Om = (body.node || 0) * DEG;
  const w = pi - Om;
  const cw = Math.cos(w), sw = Math.sin(w);
  const cO = Math.cos(Om), sO = Math.sin(Om);
  const ci = Math.cos(inc), si = Math.sin(inc);
  const pts = [];
  for (let k = 0; k <= N; k++) {
    const E = (k / N) * Math.PI * 2;
    const X = a * (Math.cos(E) - e);
    const Y = a * Math.sqrt(1 - e * e) * Math.sin(E);
    // 轨道面内 → 黄道（Rz(Ω)·Rx(i)·Rz(w)）
    const x1 = X * cw - Y * sw;
    const y1 = X * sw + Y * cw;
    const y2 = y1 * ci;
    const z2 = y1 * si;
    const xe = x1 * cO - y2 * sO;
    const ye = x1 * sO + y2 * cO;
    const ze = z2;
    const v = eclipticToThree(xe, ye, ze);
    pts.push(v.x, v.y, v.z);
  }
  return new Float32Array(pts);
}

/** 赤经(h)/赤纬(deg) → 单位方向（Three.js Y-up 赤道坐标） */
export function raDecToVec(raHours, decDeg) {
  const ra = raHours * 15 * DEG, dec = decDeg * DEG;
  const cd = Math.cos(dec);
  return { x: cd * Math.cos(ra), y: Math.sin(dec), z: -cd * Math.sin(ra) };
}

/** 天体自转角（弧度）：rotation 单位为「天」，负值为逆行自转 */
export function rotationAngle(body, jd) {
  if (!body || !body.rotation) return 0;
  return norm2pi(((jd - J2000) / body.rotation) * Math.PI * 2);
}

/** 格林尼治平恒星时（GMST，弧度）—— 地球真实自转相位基准（IAU 1982 模型） */
export function gmstRad(jd) {
  const d = jd - J2000;
  const deg = (280.46061837 + 360.98564736629 * d) % 360;
  return (deg < 0 ? deg + 360 : deg) * DEG;
}

/**
 * 分点差（equation of the equinoxes，弧度）：IAU 1980 章动主项（Meeus 第 22 章简化式）
 * 把平恒星时 GMST 修正为真恒星时 GAST，幅度约 ±1.1 秒时间（±0.0046°），亚角秒级自转相位。
 */
export function equationOfEquinoxesRad(jd) {
  const T = (jd - J2000) / 36525;
  const Om = (125.04452 - 1934.136261 * T + 0.0020708 * T * T) * DEG;
  const Ls = (280.4665 + 36000.7698 * T) * DEG;
  const Lm = (218.3165 + 481267.8813 * T) * DEG;
  const dPsi = (-17.20 * Math.sin(Om) - 1.32 * Math.sin(2 * Ls)
    - 0.23 * Math.sin(2 * Lm) + 0.21 * Math.sin(2 * Om)) / 3600 * DEG;
  const eps = OBLIQUITY + (9.20 * Math.cos(Om) + 0.57 * Math.cos(2 * Ls)
    + 0.10 * Math.cos(2 * Lm) - 0.09 * Math.cos(2 * Om)) / 3600 * DEG;
  return dPsi * Math.cos(eps) + (0.00264 * Math.sin(Om) + 0.000063 * Math.sin(2 * Om)) / 3600 * DEG;
}

/** 格林尼治真恒星时（GAST，弧度）= GMST + 分点差 */
export function gastRad(jd) {
  return gmstRad(jd) + equationOfEquinoxesRad(jd);
}

/**
 * 太阳下点（subsolar point）：给定太阳地心方向（Three.js Y-up 赤道系，单位向量或距离向量）
 * 返回 { lon, lat }（度）。与 2D 地图/晨昏线共用；经度以真恒星时 GAST 归算。
 */
export function subsolarPoint(sunDir, jd) {
  const len = Math.hypot(sunDir.x, sunDir.y, sunDir.z) || 1;
  const ra = Math.atan2(-sunDir.z / len, sunDir.x / len);
  const dec = Math.asin(Math.max(-1, Math.min(1, sunDir.y / len)));
  let lon = ((ra - gastRad(jd)) / DEG) % 360;
  lon = ((lon + 540) % 360) - 180;
  return { lon, lat: dec / DEG };
}

/** 线性插值 */
export function lerp(a, b, t) { return a + (b - a) * t; }

/** 平滑插值 */
export function smoothstep(a, b, x) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a || 1)));
  return t * t * (3 - 2 * t);
}

/** 确定性伪随机数（mulberry32） */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 球体经纬度 -> 直角坐标 */
export function lonLatToVec(lonDeg, latDeg, radius) {
  const lon = lonDeg * DEG, lat = latDeg * DEG;
  const cl = Math.cos(lat);
  return {
    x: radius * cl * Math.cos(lon),
    y: radius * Math.sin(lat),
    z: -radius * cl * Math.sin(lon)
  };
}
