// 高程数据异步加载：fetch 独立二进制 → Worker 解码（失败回退主线程）→ 注入 terrain 格网
import { ELEV_DATA_URL, decodeElevBytes } from '../data/elevation.js';
import { setElevGrid, hasElevGrid } from './terrain.js';

let _loading = null;

function decodeInWorker(buf) {
  return new Promise((resolve, reject) => {
    let w;
    try {
      w = new Worker(new URL('./elevationWorker.js', import.meta.url), { type: 'module' });
    } catch (e) { reject(e); return; }
    const timer = setTimeout(() => { try { w.terminate(); } catch {} reject(new Error('worker timeout')); }, 20000);
    w.onmessage = (e) => {
      clearTimeout(timer);
      try { w.terminate(); } catch {}
      if (e.data && e.data.ok && e.data.grid) resolve(e.data.grid);
      else reject(new Error(e.data && e.data.error || 'decode failed'));
    };
    w.onerror = (err) => {
      clearTimeout(timer);
      try { w.terminate(); } catch {}
      reject(new Error(err && err.message || 'worker error'));
    };
    // 复制一份传 Worker（主线程保留原 buffer 作回退解码）
    const copy = buf.slice(0);
    w.postMessage({ buf: copy }, [copy]);
  });
}

/**
 * 加载并解码全球高程格网；重复调用复用同一 Promise。
 * 失败会抛出（调用方决定降级或提示）；成功返回格网（Int16Array）。
 */
export function loadElevation() {
  if (hasElevGrid()) return Promise.resolve(null);
  if (_loading) return _loading;
  _loading = (async () => {
    const url = new URL(ELEV_DATA_URL, document.baseURI).href;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`高程数据加载失败（HTTP ${res.status}）`);
    const buf = await res.arrayBuffer();
    let grid = null;
    if (typeof Worker !== 'undefined') {
      try { grid = await decodeInWorker(buf); } catch { /* 回退主线程 */ }
    }
    if (!grid) grid = decodeElevBytes(new Uint8Array(buf));
    setElevGrid(grid);
    return grid;
  })();
  _loading.catch(() => { _loading = null; });
  return _loading;
}
