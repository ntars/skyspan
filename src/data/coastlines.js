// 世界地理数据入口：陆地多边形（Natural Earth 1:10m，真实数据内嵌）+ 城市 + 地名标注
// 陆地多边形结构 { outer, holes }，洞为湖泊等内陆水体（如里海），绘制时需 evenodd 填充
import { getLandPolygons } from './coastline_data.js';
import { getLakePolygons } from './lake_data.js';
import { getRivers } from './river_data.js';
import { decodeNightCities } from './cities_data.js';
import { getIcePolygons } from './ice_data.js';
import { getUrbanPolygons } from './urban_data.js';
import { getRoads } from './road_data.js';

export { getLandPolygons, getLakePolygons, getRivers, decodeNightCities, getIcePolygons, getUrbanPolygons, getRoads };
export { ELEV_W, ELEV_H, ELEV_MIN, ELEV_MAX, decodeElevGrid } from './elevation.js';

// 主要城市（搜索定位用）
export const CITIES = [
  { name:'北京', lon:116.40, lat:39.90 },
  { name:'上海', lon:121.47, lat:31.23 },
  { name:'广州', lon:113.26, lat:23.13 },
  { name:'深圳', lon:114.06, lat:22.54 },
  { name:'成都', lon:104.07, lat:30.67 },
  { name:'西安', lon:108.94, lat:34.34 },
  { name:'杭州', lon:120.15, lat:30.27 },
  { name:'重庆', lon:106.55, lat:29.56 },
  { name:'香港', lon:114.17, lat:22.32 },
  { name:'台北', lon:121.56, lat:25.03 },
  { name:'东京', lon:139.69, lat:35.69 },
  { name:'首尔', lon:126.98, lat:37.57 },
  { name:'新加坡', lon:103.82, lat:1.35 },
  { name:'曼谷', lon:100.50, lat:13.76 },
  { name:'雅加达', lon:106.85, lat:-6.21 },
  { name:'孟买', lon:72.88, lat:19.08 },
  { name:'新德里', lon:77.21, lat:28.61 },
  { name:'迪拜', lon:55.27, lat:25.20 },
  { name:'伊斯坦布尔', lon:28.98, lat:41.01 },
  { name:'莫斯科', lon:37.62, lat:55.75 },
  { name:'伦敦', lon:-0.13, lat:51.51 },
  { name:'巴黎', lon:2.35, lat:48.86 },
  { name:'柏林', lon:13.40, lat:52.52 },
  { name:'罗马', lon:12.50, lat:41.90 },
  { name:'马德里', lon:-3.70, lat:40.42 },
  { name:'开罗', lon:31.24, lat:30.04 },
  { name:'拉各斯', lon:3.38, lat:6.52 },
  { name:'内罗毕', lon:36.82, lat:-1.29 },
  { name:'约翰内斯堡', lon:28.05, lat:-26.20 },
  { name:'纽约', lon:-74.01, lat:40.71 },
  { name:'洛杉矶', lon:-118.24, lat:34.05 },
  { name:'旧金山', lon:-122.42, lat:37.77 },
  { name:'芝加哥', lon:-87.63, lat:41.88 },
  { name:'多伦多', lon:-79.38, lat:43.65 },
  { name:'墨西哥城', lon:-99.13, lat:19.43 },
  { name:'圣保罗', lon:-46.63, lat:-23.55 },
  { name:'布宜诺斯艾利斯', lon:-58.38, lat:-34.60 },
  { name:'悉尼', lon:151.21, lat:-33.87 },
  { name:'墨尔本', lon:144.96, lat:-37.81 },
  { name:'奥克兰', lon:174.76, lat:-36.85 },
  { name:'利马', lon:-77.04, lat:-12.05 },
  { name:'圣地亚哥', lon:-70.67, lat:-33.45 },
  { name:'开普敦', lon:18.42, lat:-33.92 },
  { name:'雷克雅未克', lon:-21.94, lat:64.15 },
  { name:'乌兰巴托', lon:106.92, lat:47.89 },
  { name:'拉萨', lon:91.11, lat:29.65 },
  { name:'乌鲁木齐', lon:87.62, lat:43.83 },
  { name:'珀斯', lon:115.86, lat:-31.95 }
];

// 地名标注（大洲/海洋/地貌）
export const FEATURE_LABELS = [
  { name:'太平洋', lon:-150, lat:0, type:'ocean' },
  { name:'大西洋', lon:-30, lat:10, type:'ocean' },
  { name:'印度洋', lon:80, lat:-20, type:'ocean' },
  { name:'北冰洋', lon:0, lat:85, type:'ocean' },
  { name:'南冰洋', lon:60, lat:-62, type:'ocean' },
  { name:'亚洲', lon:92, lat:46, type:'land' },
  { name:'欧洲', lon:16, lat:51, type:'land' },
  { name:'非洲', lon:20, lat:5, type:'land' },
  { name:'北美洲', lon:-100, lat:46, type:'land' },
  { name:'南美洲', lon:-60, lat:-15, type:'land' },
  { name:'大洋洲', lon:134, lat:-25, type:'land' },
  { name:'南极洲', lon:0, lat:-78, type:'land' },
  { name:'喜马拉雅山脉', lon:86, lat:29, type:'feature' },
  { name:'青藏高原', lon:88, lat:33, type:'feature' },
  { name:'撒哈拉沙漠', lon:8, lat:23, type:'feature' },
  { name:'亚马孙平原', lon:-62, lat:-5, type:'feature' },
  { name:'落基山脉', lon:-112, lat:44, type:'feature' },
  { name:'安第斯山脉', lon:-70, lat:-20, type:'feature' },
  { name:'阿尔卑斯山脉', lon:10, lat:46.6, type:'feature' },
  { name:'东非大裂谷', lon:36, lat:2, type:'feature' },
  { name:'西伯利亚', lon:100, lat:62, type:'feature' },
  { name:'格陵兰海', lon:-8, lat:75, type:'ocean' },
  { name:'马达加斯加', lon:47, lat:-19, type:'land' },
  { name:'新西兰', lon:172, lat:-42, type:'land' },
  { name:'日本海', lon:135, lat:40, type:'ocean' },
  { name:'地中海', lon:18, lat:35, type:'ocean' },
  { name:'加勒比海', lon:-75, lat:15, type:'ocean' }
];
