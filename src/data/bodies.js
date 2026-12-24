// 太阳系天体数据
// 轨道根数来源：JPL Approximate Positions of the Major Planets（Standish, 1800–2050），
// 精度约数角秒（行星）；矮行星/小天体用 JPL SBDB 或公开轨道根数近似（含长期变率 dL 等）。
// 高精度米级模式：可选加载 JPL DE440 二进制历表（见 core/ephemeris.js）。
//
// 字段约定：
//   a(AU) e i(deg) L(deg) peri(deg, 近日点黄经 ϖ) node(deg, 升交点黄经 Ω) + 每儒略世纪变率 d*
//   radius(m) mass(kg) rotation(天, 负值=逆行自转) tilt(deg, 转轴倾角)
//   period(天) temp(°C, 平均表面温度) gravity(m/s²) moons(已知卫星数) desc(简介)
import { AU, M_SUN, EARTH_RADIUS } from './constants.js';

export const PLANETS = [
  {
    id:'mercury', name:'水星', en:'Mercury', type:'planet', naifId:199,
    color:0xa79c93, radius:2439.7e3, mass:3.3011e23, albedo:0.142,
    rotation:58.646, tilt:0.034, period:87.969, temp:167, gravity:3.70, moons:0,
    a:0.38709927, da:0.00000037, e:0.20563593, de:0.00001906,
    i:7.00497902, di:-0.00594749, L:252.25032350, dL:149472.67411175,
    peri:77.45779628, dperi:0.16047689, node:48.33076593, dnode:-0.12534081,
    desc:'太阳系最小、最靠近恒星的行星。表面遍布撞击坑，昼夜温差超过 600 °C，几乎没有大气。'
  },
  {
    id:'venus', name:'金星', en:'Venus', type:'planet', naifId:299,
    color:0xe4c58a, radius:6051.8e3, mass:4.8675e24, albedo:0.689,
    rotation:-243.025, tilt:177.36, period:224.701, temp:464, gravity:8.87, moons:0,
    a:0.72333566, da:0.00000390, e:0.00677672, de:-0.00004107,
    i:3.39467605, di:-0.00078890, L:181.97909950, dL:58517.81538729,
    peri:131.60246718, dperi:0.00268329, node:76.67984255, dnode:-0.27769418,
    desc:'浓密的二氧化碳大气与硫酸云包裹全球，温室效应使表面高达约 464 °C。自转逆行且慢于公转。'
  },
  {
    id:'earth', name:'地球', en:'Earth', type:'planet', naifId:399,
    color:0x3d7fd9, radius:EARTH_RADIUS, mass:5.9722e24, albedo:0.306,
    rotation:0.99726968, tilt:23.4392911, period:365.256, temp:15, gravity:9.81, moons:1,
    a:1.00000261, da:0.00000562, e:0.01671123, de:-0.00004392,
    i:-0.00001531, di:-0.01294668, L:100.46457166, dL:35999.37244981,
    peri:102.93768193, dperi:0.32327364, node:0.0, dnode:0.0,
    desc:'目前已知唯一孕育生命的行星。约 71% 表面被液态水覆盖，23.44° 的转轴倾角带来四季。可缩放至球面矢量地表，最高约 0.1 m/像素。'
  },
  {
    id:'mars', name:'火星', en:'Mars', type:'planet', naifId:499,
    color:0xc55a35, radius:3389.5e3, mass:6.4171e23, albedo:0.170,
    rotation:1.02595675, tilt:25.19, period:686.980, temp:-65, gravity:3.72, moons:2,
    a:1.52371034, da:0.00001847, e:0.09339410, de:0.00007882,
    i:1.84969142, di:-0.00813131, L:-4.55343205, dL:19140.30268499,
    peri:-23.94362959, dperi:0.44441088, node:49.55953891, dnode:-0.29257343,
    desc:'红色源自表面氧化铁。拥有太阳系最高的奥林帕斯山（约 22 km）与最长的水手号峡谷，两极存在水冰与干冰。'
  },
  {
    id:'jupiter', name:'木星', en:'Jupiter', type:'planet', naifId:599,
    color:0xd0a97e, radius:69911e3, mass:1.8982e27, albedo:0.538,
    rotation:0.41354, tilt:3.13, period:4332.59, temp:-110, gravity:24.79, moons:95,
    a:5.20288700, da:-0.00011607, e:0.04838624, de:-0.00013253,
    i:1.30439695, di:-0.00183714, L:34.39644051, dL:3034.74612775,
    peri:14.72847983, dperi:0.21252668, node:100.47390909, dnode:0.20469106,
    desc:'太阳系最大的行星，质量是其余七大行星总和的 2.5 倍。大红斑是持续数百年的巨型反气旋风暴。'
  },
  {
    id:'saturn', name:'土星', en:'Saturn', type:'planet', naifId:699,
    color:0xdcc79c, radius:58232e3, mass:5.6834e26, albedo:0.499,
    rotation:0.44401, tilt:26.73, period:10759.22, temp:-140, gravity:10.44, moons:146, ring:true,
    a:9.53667594, da:-0.00125060, e:0.05386179, de:-0.00050991,
    i:2.48599187, di:0.00193609, L:49.95424423, dL:1222.49362201,
    peri:92.59887831, dperi:-0.41897216, node:113.66242448, dnode:-0.28867794,
    desc:'以壮观的冰质光环著称，环系从内到外延伸数万公里而厚度仅数十米。平均密度小于水。'
  },
  {
    id:'uranus', name:'天王星', en:'Uranus', type:'planet', naifId:799,
    color:0x9fe3e8, radius:25362e3, mass:8.6810e25, albedo:0.488,
    rotation:-0.71833, tilt:97.77, period:30688.5, temp:-195, gravity:8.87, moons:28, ring:true,
    a:19.18916464, da:-0.00196176, e:0.04725744, de:-0.00004397,
    i:0.77263783, di:-0.00242939, L:313.23810451, dL:428.48202785,
    peri:170.95427630, dperi:0.40805281, node:74.01692503, dnode:0.04240589,
    desc:'冰巨星，自转轴几乎躺倒在轨道面上（97.77°），季节极端。甲烷吸收红光使其呈青蓝色。'
  },
  {
    id:'neptune', name:'海王星', en:'Neptune', type:'planet', naifId:899,
    color:0x4f74e0, radius:24622e3, mass:1.02413e26, albedo:0.442,
    rotation:0.67125, tilt:28.32, period:60182, temp:-200, gravity:11.15, moons:16,
    a:30.06992276, da:0.00026291, e:0.00859048, de:0.00005105,
    i:1.77004347, di:0.00035372, L:-55.12002969, dL:218.45945325,
    peri:44.96476227, dperi:-0.32241464, node:131.78422574, dnode:-0.00508664,
    desc:'最远的行星，风速可达 2100 km/h。1846 年依据天王星轨道摄动的计算被预言并发现。'
  }
];

// 矮行星（JPL 近似根数；dL 由公转周期换算为度/儒略世纪）
export const DWARF_PLANETS = [
  {
    id:'pluto', name:'冥王星', en:'Pluto', type:'dwarf', naifId:999,
    color:0xc7b299, radius:1188.3e3, mass:1.303e22, albedo:0.52,
    rotation:-6.3872, tilt:122.53, period:90560, temp:-229, gravity:0.62, moons:5,
    a:39.4821, da:0, e:0.24883, de:0, i:17.16, di:0, L:239.08, dL:145.17,
    peri:224.07, dperi:0, node:110.30, dnode:0,
    desc:'2006 年被重新归类为矮行星。轨道偏心率大且与黄道倾角 17°，表面覆盖氮冰平原与甲烷冰山脉。'
  },
  {
    id:'ceres', name:'谷神星', en:'Ceres', type:'dwarf',
    color:0xa9a29b, radius:473e3, mass:9.38e20, albedo:0.09,
    rotation:0.3781, tilt:4.0, period:1681.6, temp:-105, gravity:0.28, moons:0,
    a:2.7675, da:0, e:0.07582, de:0, i:10.593, di:0, L:95.99, dL:7816.5,
    peri:73.60, dperi:0, node:80.39, dnode:0,
    desc:'小行星带中最大的天体，也是唯一位于内太阳系的矮行星。地下可能存在冰层与卤水。'
  },
  {
    id:'eris', name:'阋神星', en:'Eris', type:'dwarf',
    color:0xc9c2b6, radius:1163e3, mass:1.66e22, albedo:0.96,
    rotation:15.79, tilt:78, period:203830, temp:-243, gravity:0.82, moons:1,
    a:67.864, da:0, e:0.43607, de:0, i:44.04, di:0, L:20.0, dL:64.52,
    peri:151.60, dperi:0, node:35.95, dnode:0,
    desc:'质量与冥王星相当，轨道远至 97 AU。它的发现直接促使国际天文联合会重新定义「行星」。'
  },
  {
    id:'makemake', name:'鸟神星', en:'Makemake', type:'dwarf',
    color:0xc2a68f, radius:715e3, mass:3.1e21, albedo:0.81,
    rotation:0.95, tilt:0, period:112900, temp:-239, gravity:0.5, moons:1,
    a:45.43, da:0, e:0.161, de:0, i:28.98, di:0, L:195.0, dL:116.5,
    peri:295.60, dperi:0, node:79.60, dnode:0,
    desc:'柯伊伯带中的亮矮行星，表面被甲烷冰覆盖，呈红棕色。'
  },
  {
    id:'haumea', name:'妊神星', en:'Haumea', type:'dwarf',
    color:0xd2cbc0, radius:780e3, mass:4.0e21, albedo:0.51,
    rotation:0.163, tilt:0, period:103700, temp:-241, gravity:0.4, moons:2,
    a:43.13, da:0, e:0.196, de:0, i:28.21, di:0, L:210.0, dL:126.8,
    peri:239.00, dperi:0, node:122.20, dnode:0,
    desc:'因高速自转（3.9 小时）被拉成椭球状，是已知外形最扁的太阳系天体，还拥有一道细环。'
  }
];

// 命名主带小行星
export const MINOR_BODIES = [
  {
    id:'vesta', name:'灶神星', en:'Vesta', type:'minor',
    color:0xb5a99c, radius:262.7e3, mass:2.59e20, albedo:0.42,
    rotation:0.2226, tilt:29, period:1325.9, temp:-60, gravity:0.22, moons:0,
    a:2.3615, da:0, e:0.0887, de:0, i:7.14, di:0, L:108.0, dL:9938,
    peri:254.0, dperi:0, node:103.8, dnode:0,
    desc:'小行星带中质量第二大的天体，表面有巨大的雷亚希尔维亚撞击坑（直径约 500 km）。'
  },
  {
    id:'pallas', name:'智神星', en:'Pallas', type:'minor',
    color:0x9e9a94, radius:256e3, mass:2.04e20, albedo:0.16,
    rotation:0.3256, tilt:84, period:1686.6, temp:-70, gravity:0.21, moons:0,
    a:2.772, da:0, e:0.231, de:0, i:34.84, di:0, L:60.0, dL:7814,
    peri:310.0, dperi:0, node:173.1, dnode:0,
    desc:'小行星带第三大天体，轨道倾角高达 34.8°，表面布满撞击坑。'
  },
  {
    id:'hygiea', name:'健神星', en:'Hygiea', type:'minor',
    color:0x8f8d88, radius:216.5e3, mass:8.7e19, albedo:0.07,
    rotation:0.571, tilt:0, period:2036.7, temp:-100, gravity:0.17, moons:0,
    a:3.1415, da:0, e:0.117, de:0, i:3.83, di:0, L:320.0, dL:6492,
    peri:342.9, dperi:0, node:283.2, dnode:0,
    desc:'小行星带第四大天体，碳质表面极暗，可能是近乎球形的矮行星候选者。'
  }
];

// 周期彗星（高偏心率轨道）
export const COMETS = [
  {
    id:'halley', name:'哈雷彗星', en:'1P/Halley', type:'comet',
    color:0x9fe8ff, radius:5.5e3, mass:2.2e14, albedo:0.04,
    rotation:2.2, tilt:0, period:27510, temp:-70, gravity:0.0001, moons:0,
    a:17.834, da:0, e:0.96714, de:0, i:162.26, di:0, L:236.15, dL:477.9,
    peri:169.75, dperi:0, node:58.42, dnode:0,
    desc:'最著名的短周期彗星，约 76 年回归一次。上一次过近日点是 1986 年，下一次为 2061 年。'
  },
  {
    id:'encke', name:'恩克彗星', en:'2P/Encke', type:'comet',
    color:0xa8e0d8, radius:2.4e3, mass:1e13, albedo:0.05,
    rotation:0.5, tilt:0, period:1204, temp:-40, gravity:0.0001, moons:0,
    a:2.2155, da:0, e:0.8483, de:0, i:11.78, di:0, L:237.8, dL:10935,
    peri:161.12, dperi:0, node:334.57, dnode:0,
    desc:'公转周期最短的知名彗星（3.3 年），轨道完全位于木星轨道以内，形成了金牛座流星雨。'
  },
  {
    id:'67p', name:'楚留莫夫-格拉希门克彗星', en:'67P/C-G', type:'comet',
    color:0xa4d8c8, radius:2.0e3, mass:1e13, albedo:0.06,
    rotation:0.53, tilt:0, period:2356, temp:-70, gravity:0.0001, moons:0,
    a:3.463, da:0, e:0.641, de:0, i:7.04, di:0, L:30.0, dL:5580,
    peri:62.93, dperi:0, node:50.15, dnode:0,
    desc:'「罗塞塔」号与「菲莱」着陆器的目标彗星，2014 年人类首次软着陆于彗核表面。'
  }
];

// 卫星：parent, a(m 半长轴), radius(m), period(天, 负=逆行), i(deg, 相对母星赤道/黄道), phase(rad)
export const MOONS = [
  { id:'moon', name:'月球', en:'Moon', parent:'earth', a:384400e3, radius:1737.4e3, period:27.3217, i:5.145, phase:0.6, color:0xbdbab4, mass:7.342e22, temp:-20, gravity:1.62,
    desc:'地球唯一的天然卫星，潮汐锁定，以同一面朝向地球。它的引力造就了地球的潮汐。' },
  { id:'phobos', name:'火卫一', en:'Phobos', parent:'mars', a:9376e3, radius:11.1e3, period:0.31891, i:1.09, phase:1.1, color:0x8f8478, mass:1.07e16, temp:-40, gravity:0.0057,
    desc:'形状不规则的小卫星，轨道以每百年约 1.8 米的速度衰减，终将撞向火星或碎裂成环。' },
  { id:'deimos', name:'火卫二', en:'Deimos', parent:'mars', a:23463e3, radius:6.2e3, period:1.26244, i:1.79, phase:4.2, color:0x9a9084, mass:1.48e15, temp:-40, gravity:0.003,
    desc:'火星较小的外侧卫星，表面平滑，被细粒风化层覆盖。' },
  { id:'amalthea', name:'木卫五', en:'Amalthea', parent:'jupiter', a:181400e3, radius:83.5e3, period:0.49818, i:0.38, phase:2.3, color:0xb06a55, mass:2.08e18, temp:-150, gravity:0.02,
    desc:'木星内侧的小卫星，呈红棕色，是太阳系中最红的物体之一。' },
  { id:'io', name:'木卫一', en:'Io', parent:'jupiter', a:421800e3, radius:1821.6e3, period:1.76914, i:0.05, phase:0.3, color:0xe8cd6b, mass:8.932e22, temp:-143, gravity:1.80,
    desc:'太阳系中火山活动最剧烈的天体，拥有 400 多座活火山，表面被硫化合物染成黄橙色。' },
  { id:'europa', name:'木卫二', en:'Europa', parent:'jupiter', a:671100e3, radius:1560.8e3, period:3.55118, i:0.47, phase:1.9, color:0xd8c7a8, mass:4.80e22, temp:-171, gravity:1.31,
    desc:'冰壳之下藏着全球性液态海洋，是寻找地外生命最有希望的地点之一。' },
  { id:'ganymede', name:'木卫三', en:'Ganymede', parent:'jupiter', a:1070400e3, radius:2634.1e3, period:7.15455, i:0.20, phase:3.5, color:0x9c8e7d, mass:1.482e23, temp:-163, gravity:1.43,
    desc:'太阳系最大的卫星（比水星还大），也是唯一拥有自身磁场的卫星。' },
  { id:'callisto', name:'木卫四', en:'Callisto', parent:'jupiter', a:1882700e3, radius:2410.3e3, period:16.6890, i:0.19, phase:5.1, color:0x7c7268, mass:1.076e23, temp:-139, gravity:1.24,
    desc:'太阳系中撞击坑最密集的天体之一，表面数十亿年未曾改变。' },
  { id:'mimas', name:'土卫一', en:'Mimas', parent:'saturn', a:185540e3, radius:198.2e3, period:0.94242, i:1.57, phase:0.9, color:0xd6d4cf, mass:3.75e19, temp:-200, gravity:0.064,
    desc:'巨大的赫歇尔撞击坑使它看起来像《星球大战》中的死星。' },
  { id:'enceladus', name:'土卫二', en:'Enceladus', parent:'saturn', a:237950e3, radius:252.1e3, period:1.37022, i:1.94, phase:2.8, color:0xe8eef0, mass:1.08e20, temp:-198, gravity:0.113,
    desc:'南极虎纹裂缝喷出巨大的水冰羽流，冰壳下存在全球性海洋。' },
  { id:'tethys', name:'土卫三', en:'Tethys', parent:'saturn', a:294670e3, radius:531.1e3, period:1.88780, i:1.09, phase:4.4, color:0xd8d6d0, mass:6.17e20, temp:-187, gravity:0.145,
    desc:'几乎完全由水冰构成，表面有巨大的奥德修斯撞击坑与伊萨卡峡谷。' },
  { id:'dione', name:'土卫四', en:'Dione', parent:'saturn', a:377420e3, radius:561.4e3, period:2.73692, i:0.02, phase:5.6, color:0xc9c7c2, mass:1.096e21, temp:-186, gravity:0.232,
    desc:'表面有明亮的冰崖网络，可能存在稀薄的氧气外逸层。' },
  { id:'rhea', name:'土卫五', en:'Rhea', parent:'saturn', a:527040e3, radius:763.8e3, period:4.51821, i:0.35, phase:1.4, color:0xb5ab9c, mass:2.307e21, temp:-174, gravity:0.264,
    desc:'土星第二大卫星，主要由水冰组成，表面布满撞击坑。' },
  { id:'titan', name:'土卫六', en:'Titan', parent:'saturn', a:1221870e3, radius:2574.7e3, period:15.9454, i:0.33, phase:3.1, color:0xd8a840, mass:1.345e23, temp:-179, gravity:1.352,
    desc:'拥有浓密氮气大气与液态甲烷湖泊，是太阳系唯一有活跃地表液体循环的卫星。' },
  { id:'iapetus', name:'土卫八', en:'Iapetus', parent:'saturn', a:3560840e3, radius:735.6e3, period:79.3215, i:15.47, phase:5.9, color:0x9c8e7d, mass:1.806e21, temp:-143, gravity:0.223,
    desc:'一半亮白、一半乌黑的双色卫星，赤道上还有一道高达 20 km 的山脊。' },
  { id:'miranda', name:'天卫五', en:'Miranda', parent:'uranus', a:129900e3, radius:235.8e3, period:1.41348, i:4.23, phase:0.4, color:0xb8bcc0, mass:6.6e19, temp:-187, gravity:0.079,
    desc:'表面由拼图般的峡谷、冰崖与阶梯地形组成，是天王星系统最奇特的天体。' },
  { id:'ariel', name:'天卫一', en:'Ariel', parent:'uranus', a:190900e3, radius:578.9e3, period:2.52038, i:0.26, phase:1.7, color:0xcfd3d6, mass:1.35e21, temp:-208, gravity:0.269,
    desc:'天王星系统中最亮的卫星，表面有大量裂谷与年轻的冰流地貌。' },
  { id:'umbriel', name:'天卫二', en:'Umbriel', parent:'uranus', a:266000e3, radius:584.7e3, period:4.14418, i:0.20, phase:3.2, color:0x8e9296, mass:1.17e21, temp:-198, gravity:0.23,
    desc:'天王星系统中最暗的卫星，表面古老且布满撞击坑，北极有一圈神秘亮环。' },
  { id:'titania', name:'天卫三', en:'Titania', parent:'uranus', a:435910e3, radius:788.4e3, period:8.70587, i:0.34, phase:4.6, color:0xb8bcc0, mass:3.4e21, temp:-203, gravity:0.379,
    desc:'天王星最大的卫星，表面有巨大的墨西拿峡谷（长约 1500 km）。' },
  { id:'oberon', name:'天卫四', en:'Oberon', parent:'uranus', a:583520e3, radius:761.4e3, period:13.4632, i:0.06, phase:2.1, color:0xa8acb0, mass:3.08e21, temp:-203, gravity:0.346,
    desc:'天王星最外侧的大卫星，表面布满暗色物质与明亮的撞击坑。' },
  { id:'proteus', name:'海卫八', en:'Proteus', parent:'neptune', a:117647e3, radius:210e3, period:1.12231, i:0.04, phase:1.0, color:0x8f9396, mass:4.4e19, temp:-220, gravity:0.023,
    desc:'形状不规则，反照率极低，是太阳系中最暗的天体之一。' },
  { id:'triton', name:'海卫一', en:'Triton', parent:'neptune', a:354759e3, radius:1353.4e3, period:-5.87685, i:156.9, phase:2.6, color:0xc9bcd0, mass:2.14e22, temp:-235, gravity:0.779,
    desc:'沿逆行轨道公转，很可能是被海王星俘获的柯伊伯带天体。南极有正在喷发的氮气冰火山。' },
  { id:'charon', name:'冥卫一', en:'Charon', parent:'pluto', a:19591e3, radius:606e3, period:6.3872, i:0.08, phase:0.8, color:0x9e9a95, mass:1.586e21, temp:-220, gravity:0.288,
    desc:'相对冥王星而言体积巨大（直径超过一半），二者构成双矮行星系统，互相潮汐锁定。' }
];

// 太阳
export const SUN = {
  id:'sun', name:'太阳', en:'Sun', type:'star', naifId:10,
  radius:695700e3, mass:M_SUN, color:0xffd366, rotation:25.05, albedo:1,
  temp:5505, gravity:274, moons:0, period:0,
  desc:'占太阳系总质量约 99.86% 的 G2V 主序星。核心每秒将约 6 亿吨氢聚变为氦，表面温度约 5500 °C。'
};

// 小行星带参数（程序化）
export const ASTEROID_BELT = {
  count: 9000,
  inner: 2.06 * AU,
  outer: 3.27 * AU,
  inclination: 0.20,   // rad 散布
  seed: 20000101
};

// 柯伊伯带
export const KUIPER_BELT = {
  count: 4200,
  inner: 30 * AU,
  outer: 50 * AU,
  inclination: 0.14,
  seed: 19980708
};

export const ALL_BODIES = [SUN, ...PLANETS, ...DWARF_PLANETS, ...MINOR_BODIES, ...COMETS];
export const ORBIT_BODIES = [...PLANETS, ...DWARF_PLANETS, ...MINOR_BODIES, ...COMETS];
export const BODY_BY_ID = Object.fromEntries([...ALL_BODIES, ...MOONS].map(b => [b.id, b]));
