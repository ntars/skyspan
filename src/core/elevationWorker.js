// 高程解码 Worker：接收 elevation.bin 的 ArrayBuffer，解码为 Int16Array 后零拷贝转移回主线程
import { decodeElevBytes } from '../data/elevation.js';

self.onmessage = (e) => {
  const { id, buf } = e.data || {};
  try {
    const grid = decodeElevBytes(new Uint8Array(buf));
    self.postMessage({ id, ok: true, grid }, [grid.buffer]);
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err && err.message || err) });
  }
};
