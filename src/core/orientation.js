// 地球定向：地固系（ECEF / Three 坐标：X=经度 0°、Y=北极、Z=西经 90°）→ 世界系（J2000 赤道 Y-up）
//
// 精度链路：
//   1) IAU 2006 岁差 + IAU 2000B 章动（astronomy-engine Rotation_EQD_EQJ）
//   2) 真恒星时 GAST（IAU 2006 ERA + 章动分点差 + UT1-UTC，见 astro.js）
//   3) 绕当日真极轴的格林尼治自转
// 结果与 orbit/SolarScene 的地球球体、EarthDetail 球面补丁、地理经纬度反算、太阳下点完全一致；
// 相比旧的「绕 J2000 +Y 轴按 GAST 旋转」修正了岁差/章动造成的极轴偏移（2026 年约 0.14°）与旧球体漏用 GAST 的问题。
import * as THREE from 'three';
import { Rotation_EQD_EQJ, RotateVector } from 'astronomy-engine';
import { astroTime, gastRad } from './astro.js';

let _jd = NaN;
const _q = new THREE.Quaternion();
const _qInv = new THREE.Quaternion();
const _m = new THREE.Matrix4();
const _bx = new THREE.Vector3(), _by = new THREE.Vector3(), _bz = new THREE.Vector3();
const _tmpS = { x: 0, y: 0, z: 0 };

function compute(jd) {
  if (jd === _jd) return;
  _jd = jd;
  const g = gastRad(jd);
  const cg = Math.cos(g), sg = Math.sin(g);
  const R = Rotation_EQD_EQJ(astroTime(jd));
  // 地固 Three 向量 → 标准赤道 ECEF → 绕真极轴转 GAST → 当日真赤道 → J2000 赤道 → Three 世界
  const map = (sx, sy, sz, out) => {
    _tmpS.x = cg * sx - sg * sy;
    _tmpS.y = sg * sx + cg * sy;
    _tmpS.z = sz;
    const v = RotateVector(R, _tmpS);      // EQD → EQJ（标准赤道坐标）
    return out.set(v.x, v.z, -v.y);        // 标准 → Three（Y 向上）
  };
  // ECEF 三个基向量（Three 坐标）各自的世界像
  map(1, 0, 0, _bx);        // ECEF +X → 标准 (1,0,0)
  map(0, 0, 1, _by);        // ECEF +Y → 标准 (0,0,1)
  map(0, -1, 0, _bz);       // ECEF +Z → 标准 (0,-1,0)
  _m.makeBasis(_bx, _by, _bz);
  _q.setFromRotationMatrix(_m);
  _qInv.copy(_q).conjugate();
}

/** 地球定向四元数（ECEF → 世界），只读共享实例，勿原地修改 */
export function earthQuat(jd) { compute(jd); return _q; }
/** 逆定向四元数（世界 → ECEF），只读共享实例 */
export function earthQuatInv(jd) { compute(jd); return _qInv; }

/** 判定缓存是否为指定 jd（调试/校验用） */
export function earthOrientationJd() { return _jd; }
