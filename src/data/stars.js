// 真实恒星表入口：Yale Bright Star Catalogue (BSC5) 9096 颗恒星，J2000 赤道坐标
// 由 star_data.js 内嵌常量解码；颜色由 B-V 色指数经色温公式换算为 sRGB
import { STAR_COUNT, decodeStars } from './star_data.js';

export { STAR_COUNT };

let _stars = null;
/** 返回 Float32Array：[raDeg, decDeg, vmag, bv] × STAR_COUNT（按赤经排序） */
export function getStars() {
  if (!_stars) _stars = decodeStars();
  return _stars;
}

// B-V 色指数 → 有效温度（Ballesteros 2012 公式）→ sRGB（黑体色温近似）
const _bvCache = new Map();
export function bvToRGB(bv) {
  const key = Math.round(bv * 20);                 // 0.05 步长缓存
  const hit = _bvCache.get(key);
  if (hit) return hit;
  const b = Math.max(-0.6, Math.min(3.2, key / 20));
  const T = 4600 * (1 / (0.92 * b + 1.7) + 1 / (0.92 * b + 0.62));
  const t = Math.max(18, Math.min(400, T / 100));
  let r, g, bl;
  if (t <= 66) {
    r = 255;
    g = 99.4708025861 * Math.log(t) - 161.1195681661;
    bl = t <= 19 ? 0 : 138.5177312231 * Math.log(t - 10) - 305.0447927307;
  } else {
    r = 329.698727446 * Math.pow(t - 60, -0.1332047592);
    g = 288.1221695283 * Math.pow(t - 60, -0.0755148492);
    bl = 255;
  }
  const rgb = [
    Math.max(0, Math.min(1, r / 255)),
    Math.max(0, Math.min(1, g / 255)),
    Math.max(0, Math.min(1, bl / 255))
  ];
  _bvCache.set(key, rgb);
  return rgb;
}
