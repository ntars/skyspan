// 天体定向：IAU 自转要素（IAU WGCCRE 2015 / Archinal et al. 2018）
// 给出 J2000 赤道系中的北极指向 (α0, δ0) 与本初子午线角 W（度），取代早期「只按倾角绕 Z 轴倾斜」的近似。
// 参考系与场景一致：X → 春分点，Y → 北天极，Z → -Y_赤道；d 为距 J2000 的日数，T 为儒略世纪数。
const D2R = Math.PI / 180;

function neptuneN(T) {
  const N = (357.85 + 52.316 * T) * D2R;
  return { sinN: Math.sin(N), cosN: Math.cos(N) };
}

// 月球：IAU WGCCRE 2015 自转模型（含 E1–E13 周期项，即天平动/物理摆动；极轴误差 <1″）
// 相比旧的「潮汐锁定 -lon+π」近似，补上了 6.68° 赤道倾角、1.54° 黄道倾角与 ±8° 光学/物理天平动
function moonIAU(d, T) {
  const E = (a, b) => (a + b * d) * D2R;
  const E1 = E(125.045, -0.0529921), E2 = E(250.089, -0.1059842), E3 = E(260.008, 13.0120009),
        E4 = E(176.625, 13.3407154), E5 = E(357.529, 0.9856003), E6 = E(311.589, 26.4057084),
        E7 = E(134.963, 13.0649930), E8 = E(276.617, 0.3287146), E9 = E(34.226, 1.7484877),
        E10 = E(15.134, -0.1589763), E11 = E(119.743, 0.0036096), E12 = E(239.961, 0.1643573),
        E13 = E(25.053, 12.9590088);
  const s = Math.sin, c = Math.cos;
  return {
    ra: 269.9949 + 0.0031 * T - 3.8787 * s(E1) - 0.1204 * s(E2) + 0.0700 * s(E3) - 0.0172 * s(E4)
        + 0.0072 * s(E6) - 0.0052 * s(E10) + 0.0043 * s(E13),
    dec: 66.5392 + 0.0130 * T + 1.5419 * c(E1) + 0.0239 * c(E2) - 0.0278 * c(E3) + 0.0068 * c(E4)
        - 0.0029 * c(E6) + 0.0009 * c(E7) + 0.0008 * c(E10) - 0.0009 * c(E13),
    w: 38.3213 + 13.17635815 * d - 1.4e-12 * d * d
        + 3.5610 * s(E1) + 0.1208 * s(E2) - 0.0642 * s(E3) + 0.0158 * s(E4) + 0.0252 * s(E5)
        - 0.0066 * s(E6) - 0.0047 * s(E7) - 0.0046 * s(E8) + 0.0028 * s(E9) + 0.0052 * s(E10)
        + 0.0040 * s(E11) + 0.0019 * s(E12) - 0.0044 * s(E13)
  };
}

const IAU = {
  sun: (d, T) => ({ ra: 286.13, dec: 63.87, w: 84.176 + 14.1844000 * d }),
  moon: moonIAU,
  mercury: (d, T) => ({ ra: 281.0103 - 0.0328 * T, dec: 61.4155 - 0.0049 * T, w: 329.5988 + 6.1385108 * d }),
  venus: (d, T) => ({ ra: 272.76, dec: 67.16, w: 160.20 - 1.4813688 * d }),
  mars: (d, T) => ({ ra: 317.269 - 0.107 * T, dec: 54.432 - 0.060 * T, w: 176.049 + 350.8919830 * d }),
  jupiter: (d, T) => ({ ra: 268.056595 - 0.006499 * T, dec: 64.495303 + 0.002413 * T, w: 284.95 + 870.5360000 * d }),
  saturn: (d, T) => ({ ra: 40.589 - 0.036 * T, dec: 83.537 - 0.004 * T, w: 38.90 + 810.7939024 * d }),
  uranus: (d, T) => ({ ra: 257.311, dec: -15.175, w: 203.81 - 501.1600928 * d }),
  neptune: (d, T) => {
    const { sinN, cosN } = neptuneN(T);
    return { ra: 299.36 + 0.70 * sinN, dec: 43.46 - 0.51 * cosN, w: 253.18 + 536.3128492 * d - 0.48 * sinN };
  },
  pluto: (d, T) => ({ ra: 132.993, dec: -6.163, w: 302.695 + 56.3625225 * d })
};

/** 该天体是否有 IAU 自转要素 */
export function hasIAU(id) {
  return !!IAU[id];
}

/** 地球是否由完整 IAU 2006/2000B 定向（见 core/orientation.js） */
export function isEarth(id) { return id === 'earth'; }

/**
 * 提取北极单位向量（Three.js Y-up 赤道 J2000 系）与自转角（弧度，已归一化到 [0,2π)）
 * @returns {{x:number,y:number,z:number,w:number}|null}
 */
export function iauOrientation(id, jd) {
  const fn = IAU[id];
  if (!fn) return null;
  const d = jd - 2451545.0;
  const T = d / 36525;
  const { ra, dec, w } = fn(d, T);
  const a = ra * D2R, dd = dec * D2R;
  const cd = Math.cos(dd);
  const wr = ((w % 360) + 360) % 360 * D2R;
  return { x: cd * Math.cos(a), y: Math.sin(dd), z: -cd * Math.sin(a), w: wr };
}
