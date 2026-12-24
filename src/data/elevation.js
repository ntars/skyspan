// 真实全球高程/水深格网（构建期由 Mapzen/AWS Terrain Tiles v1.1 6 级瓦片 2.4 km 高程重采样，含 SRTM/ASTER/ETOPO1/GEBCO 等公开数据）
// 分辨率 0.1°×0.1°（3600×1800，赤道约 11.1 km），采样点位于格心：lat = -89.95 + i*0.1，lon = -179.95 + j*0.1
// 极区 |lat|>85° 由 NOAA ETOPO1 0.25° 格网补齐；单位米（5 m 量化，zigzag-delta varint），范围 -10635 ~ 7000 m
// 数据以独立二进制文件 public/data/elevation.bin 提供（6.93 MB，构建时 gzip ≈5.1 MB），由 Worker 异步解码，
// 不再内嵌进主 JS 包（原 base64 内嵌 9.25 MB 会拖慢首屏解析）。
export const ELEV_W = 3600;
export const ELEV_H = 1800;
export const ELEV_LAT0 = -89.95;
export const ELEV_LON0 = -179.95;
export const ELEV_DEG = 0.1;
export const ELEV_QUANT = 5;
export const ELEV_MIN = -10635;
export const ELEV_MAX = 7000;
export const ELEV_DATA_URL = 'data/elevation.bin';

/** 解码 zigzag-delta varint 字节流（3600×1800，南→北、西→东；乘 5 得米）为 Int16Array（米） */
export function decodeElevBytes(bytes) {
  const n = ELEV_W * ELEV_H;
  const out = new Int16Array(n);
  let prev = 0, p = 0;
  for (let k = 0; k < n; k++) {
    let v = 0, sh = 0, b;
    do { b = bytes[p++]; v |= (b & 0x7f) << sh; sh += 7; } while (b & 0x80);
    prev += (v & 1) ? -((v + 1) >> 1) : (v >> 1);
    out[k] = prev * 5;
  }
  return out;
}
