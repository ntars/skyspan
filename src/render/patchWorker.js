// 地表高程补丁 Worker：自行加载高程格网（HTTP 缓存命中），整块计算补丁后以 ImageBitmap 零拷贝回传
import { decodeElevBytes } from '../data/elevation.js';
import { setElevGrid, primeRelief } from '../core/terrain.js';
import { createPatchJob, stepPatchJob } from './patchCore.js';

let ready = null;

function init(elevUrl) {
  if (ready) return ready;
  ready = (async () => {
    const res = await fetch(elevUrl);
    if (!res.ok) throw new Error('elevation fetch ' + res.status);
    const buf = await res.arrayBuffer();
    setElevGrid(decodeElevBytes(new Uint8Array(buf)));
    // 局部起伏场一次性建满（Worker 内可接受 ~百毫秒），供 landFineDetail/localRelief 使用
    primeRelief(1e9);
  })();
  return ready;
}

self.onmessage = async (e) => {
  const m = e.data || {};
  if (m.type === 'init') {
    try { await init(m.elevUrl); } catch (err) { ready = null; self.postMessage({ ok: false, id: 0, error: String(err) }); }
    return;
  }
  try {
    await init(m.elevUrl || '');
    const t0 = performance.now();
    const j = createPatchJob({
      lon: m.lon, lat: m.lat, zoom: m.zoom, pxPerRad: m.pxPerRad, w: m.w, h: m.h, q: m.q
    });
    stepPatchJob(j, Infinity);
    const img = new ImageData(j.img.data, j.pw, j.ph);
    const cv = new OffscreenCanvas(j.pw, j.ph);
    cv.getContext('2d').putImageData(img, 0, 0);
    const bitmap = cv.transferToImageBitmap();
    self.postMessage({
      ok: true, id: m.id, baseKey: m.baseKey, q: m.q,
      lon: m.lon, lat: m.lat, zoom: m.zoom,
      scale: j.scale, pw: j.pw, ph: j.ph, ms: performance.now() - t0, bitmap
    }, [bitmap]);
  } catch (err) {
    self.postMessage({ ok: false, id: m.id, error: String(err && err.message || err) });
  }
};
