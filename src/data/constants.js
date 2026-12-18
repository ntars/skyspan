// 物理与天文常量（SI）
export const AU = 1.495978707e11;          // 天文单位 m
export const LIGHT_YEAR = 9.4607304725808e15;
export const G = 6.67430e-11;
export const M_SUN = 1.98847e30;
export const DAY = 86400;                   // s
export const J2000 = 2451545.0;             // JD
export const DEG = Math.PI / 180;
export const RAD = 180 / Math.PI;
export const EARTH_RADIUS = 6.371e6;
export const OBLIQUITY = 23.4392911 * DEG;  // J2000 黄赤交角

// 尺度层级：以「视场直径（米）」定义 13 个数量级
export const SCALES = {
  SOLAR_SYSTEM: 1.2e13,   // ~80 AU
  OUTER:        6.0e12,   // ~40 AU
  INNER:        3.2e12,   // ~21 AU
  ASTEROID:     1.0e12,
  PLANET_ORBIT: 3.0e11,
  PLANET:       2.0e8,
  SURFACE:      2.0e7,
  REGION:       1.0e6,
  CITY:         1.0e5,
  METERS:       1.0e3
};

export const MAX_LOG_SCALE = Math.log10(SCALES.SOLAR_SYSTEM); // ≈13.08
export const MIN_LOG_SCALE = 0;
