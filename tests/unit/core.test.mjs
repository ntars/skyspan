// 核心数值内核单元测试（node --test，无需浏览器）
// 运行：npm test
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import * as THREE from 'three';

import { ELEV_W, ELEV_H, ELEV_MIN, ELEV_MAX, decodeElevBytes } from '../../src/data/elevation.js';
import { julianDate, solveKepler, subsolarPoint, gastRad } from '../../src/core/astro.js';
import { earthQuat, earthQuatInv } from '../../src/core/orientation.js';
import { setElevGrid, hasElevGrid, elevationAt, oceanDepth, landElevation, landFineDetail } from '../../src/core/terrain.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

test('decodeElevBytes: zigzag-delta varint 解码与 5 m 量化', () => {
  // 量化单位序列（5 m）：0, +3, -2, +10, -11 → 累加 0, 3, 1, 11, 0 → 米：0, 15, 5, 55, 0
  // zigzag：0 → 0, +3 → 6, -2 → 3, +10 → 20, -11 → 21
  const bytes = new Uint8Array(ELEV_W * ELEV_H);
  bytes.set([0, 6, 3, 20, 21], 0);
  const g = decodeElevBytes(bytes);
  assert.equal(g.length, ELEV_W * ELEV_H);
  assert.deepEqual(Array.from(g.subarray(0, 6)), [0, 15, 5, 55, 0, 0]);
});

test('decodeElevBytes: 真实 public/data/elevation.bin 可完整解码且范围合法', () => {
  const buf = fs.readFileSync(path.join(ROOT, 'public/data/elevation.bin'));
  const grid = decodeElevBytes(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
  assert.equal(grid.length, ELEV_W * ELEV_H);
  let mn = Infinity, mx = -Infinity;
  for (let i = 0; i < grid.length; i++) { const v = grid[i]; if (v < mn) mn = v; if (v > mx) mx = v; }
  assert.ok(mn >= ELEV_MIN && mx <= ELEV_MAX, `range ${mn}..${mx}`);
  assert.ok(mn < -9000, '存在万米级海沟');
  assert.ok(mx > 5000, '存在高海拔山地');

  // 注入 terrain 后核对若干真实地点（0.1° 格网 ≈11 km，双三次插值）
  setElevGrid(grid);
  assert.equal(hasElevGrid(), true);
  const everest = elevationAt(86.925, 27.988).elevation;
  const beijing = elevationAt(116.4, 39.9).elevation;
  const pacific = elevationAt(180, 0);
  const tibet = elevationAt(88.0, 32.0).elevation;
  assert.ok(everest > 5000 && everest < 7000, `珠峰附近格网高程 ${everest}`);
  assert.ok(tibet > 4000, `青藏高原 ${tibet}`);
  assert.ok(beijing > -50 && beijing < 500, `北京 ${beijing}`);
  assert.ok(oceanDepth(180, 0) < -3000, '赤道太平洋水深（负值）');
  assert.equal(typeof pacific.elevation, 'number');
  assert.ok(pacific.elevation < -3000, `赤道太平洋 ${pacific.elevation}`);
  assert.equal(typeof landElevation(116.4, 39.9), 'number');
  assert.equal(typeof landFineDetail(116.4, 39.9, 50, 100), 'number');
});

test('julianDate / solveKepler 基准值', () => {
  assert.ok(Math.abs(julianDate(new Date('2000-01-01T12:00:00Z')) - 2451545.0) < 1e-9);
  assert.ok(Math.abs(julianDate(new Date('2026-12-24T03:59:00Z')) - 2461398.665972) < 1e-4);
  assert.ok(Math.abs(solveKepler(0, 0.3)) < 1e-12);
  // M = π → E = π（任何 e）
  assert.ok(Math.abs(solveKepler(Math.PI, 0.6) - Math.PI) < 1e-9);
  // E - e·sinE = M
  const E = solveKepler(1.2, 0.2056);
  assert.ok(Math.abs(E - 0.2056 * Math.sin(E) - 1.2) < 1e-9);
});

test('subsolarPoint: 至点/分点太阳下点纬度与经度符合真实时刻', async () => {
  const { orbitPosition } = await import('../../src/core/astro.js');
  const { PLANETS } = await import('../../src/data/bodies.js');
  const earthBody = PLANETS.find(p => p.id === 'earth');
  const sub = (iso) => {
    const jd = julianDate(new Date(iso));
    const e = orbitPosition(earthBody, jd);
    return { jd, p: subsolarPoint({ x: -e.x, y: -e.y, z: -e.z }, jd) };
  };
  // 2024 夏至 2024-06-20T20:51Z：太阳赤纬 ≈ +23.44°；当地正午经度 = (12 - 20.85) × 15 ≈ -132.7°（132.7°W）
  const sol = sub('2024-06-20T20:51:00Z');
  assert.ok(Math.abs(sol.p.lat - 23.44) < 0.25, `夏至赤纬 ${sol.p.lat}`);
  assert.ok(Math.abs(sol.p.lon + 132.7) < 1.0, `夏至下点经度 ${sol.p.lon}`);
  // 2024 春分 2024-03-20T03:06Z：赤纬 ≈ 0°；当地正午经度 = (12 - 3.1) × 15 ≈ +133.5°
  const eq = sub('2024-03-20T03:06:00Z');
  assert.ok(Math.abs(eq.p.lat) < 0.35, `春分赤纬 ${eq.p.lat}`);
  assert.ok(Math.abs(eq.p.lon - 135.4) < 1.0, `春分下点经度 ${eq.p.lon}`);   // 含均时差约 +1.9°
  // 自洽性：同一方向 1 小时后经度西移约 15°
  const jd2 = julianDate(new Date('2026-12-24T04:00:00Z'));
  const e2 = orbitPosition(earthBody, jd2);
  const a = subsolarPoint({ x: -e2.x, y: -e2.y, z: -e2.z }, jd2);
  const b = subsolarPoint({ x: -e2.x, y: -e2.y, z: -e2.z }, jd2 + 1 / 24);
  const dLon = ((b.lon - a.lon + 540) % 360) - 180;
  assert.ok(Math.abs(Math.abs(dLon) - 15) < 0.1, `1 小时经度移动 ${dLon}°`);
  // 北京 2026-12-24T04:00Z 当地正午（视太阳时≈12），太阳下点应接近 120°E
  assert.ok(Math.abs(a.lon - 120) < 1.0, `北京正午太阳下点经度 ${a.lon}`);
  // 12 月冬至前后太阳直射南回归线附近
  assert.ok(a.lat < -23 && a.lat > -23.8, `冬至赤纬 ${a.lat}`);
});

test('earthQuat: 单位四元数、逆四元数自洽、相邻恒星日姿态近似复原', () => {
  const jd = julianDate(new Date('2026-12-24T04:00:00Z'));
  const q = earthQuat(jd);
  assert.ok(Math.abs(q.length() - 1) < 1e-6);
  const qi = earthQuatInv(jd);
  const prod = q.clone().multiply(qi);
  assert.ok(Math.abs(prod.w - 1) < 1e-6 && Math.abs(prod.x) + Math.abs(prod.y) + Math.abs(prod.z) < 1e-6);
  // 平移一个恒星日（0.99726957 平太阳日）：地固系相对惯性空间复原（<0.02° 岁差）
  const q2 = earthQuat(jd + 0.99726957);
  const d = q.clone().invert().multiply(q2);
  const ang = 2 * Math.acos(Math.min(1, Math.abs(d.w))) * 180 / Math.PI;
  assert.ok(ang < 0.05, `一个恒星日后差异 ${ang}°`);
  // GAST 每小时约增 15.041°
  const dg = (gastRad(jd + 1 / 24) - gastRad(jd)) * 180 / Math.PI;
  assert.ok(Math.abs(dg - 15.041) < 0.02, `GAST 每小时 ${dg}°`);
  // 方向向量经四元数旋转
  const v = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
  assert.ok(Math.abs(v.length() - 1) < 1e-6);
});
