# THIRD-PARTY.md

> 本文件声明本项目使用的第三方组件与数据来源。

## 1. 第三方组件

| 组件 | 版本 | 许可证 | 用途 | 是否随仓库分发 |
| --- | --- | --- | --- | --- |
| Three.js | ^0.170.0 | MIT | WebGL 渲染 | 构建时打包，MIT 声明保留 |
| astronomy-engine | ^2.1.19 | MIT | 行星/月球高精度历表（VSOP87 / ELP 级） | 构建时打包，MIT 声明保留 |
| Vite | ^6.0.0 | MIT | 构建工具 | 仅开发依赖 |
| GitHub Actions（Pages 官方 Actions） | v3/v4/v5 | MIT | CI 构建与发布 | 仅工作流引用 |

无运行时第三方图片、字体、音频、模型素材。所有视觉元素由 GLSL 着色器与 Canvas 2D 代码生成。

## 2. 数据来源

| 数据 | 来源 | 许可/说明 | 形式 |
| --- | --- | --- | --- |
| 行星近似轨道根数 | NASA JPL, *Approximate Positions of the Major Planets* (Standish) | 公共领域（美国政府作品） | 数值常量，内嵌于 `src/data/bodies.js` |
| 天体物理参数（半径/质量/反照率/自转/温度/重力） | NASA Planetary Fact Sheet / 公开天文资料 | 公共领域 / 事实数据 | 数值常量，内嵌 |
| 矮行星、命名小行星、周期彗星轨道根数 | NASA JPL Small-Body Database（近似） | 公共领域 | 数值常量，内嵌于 `src/data/bodies.js` |
| 卫星轨道与物理参数 | NASA/JPL 公开卫星数据（近似） | 公共领域 | 数值常量，内嵌 |
| 亮星位置/星等/颜色 | Yale Bright Star Catalogue, 5th Revised Ed.（BSC5，9096 颗恒星，经公开 JSON 整理） | 公有领域 / 学术引用 | 数值常量，内嵌于 `src/data/star_data.js`，运行期解码为 Float32Array |
| 海岸线轮廓 | Natural Earth 1:10m `ne_10m_land`（构建期直接解析原始 Shapefile 全精度坐标，量化 0.001° 并按 ±360° 展开经度） | Public Domain（naturalearthdata.com） | base64 + zigzag-delta 编码常量，内嵌于 `src/data/coastline_data.js`，运行期解码为 `{ outer, holes }` 多边形 |
| 全球高程/水深 | Mapzen / AWS Open Data Terrain Tiles v1.1（z6 terrarium 瓦片 4096 张，底层含 SRTM、ASTER GDEM、ETOPO1、GEBCO 等公开数据，经拼接重采样为 0.1°×0.1° 格心格网 3600×1800）；\|lat\|>85° 极区由 NOAA ETOPO1 0.25° 格网补齐 | Terrain Tiles 数据为公开数据汇编（主要为公有领域/CC0 源与 OpenStreetMap 派生数据，详见 https://registry.opendata.aws/terrain-tiles/ 及 Mapzen Terrain Tiles 文档）；ETOPO1 为 Public Domain（NOAA NGDC） | 5 m 量化 zigzag-delta varint 二进制文件 `public/data/elevation.bin`（6.93 MB，gzip ≈5.1 MB），由 `src/core/elevationLoader.js` 异步加载并经 `elevationWorker.js` 解码为 `Int16Array`，运行期做 Catmull-Rom 双三次插值；补丁 Worker 独立解码同一文件 |
| 内陆湖泊轮廓 | Natural Earth 1:10m `ne_10m_lakes`（scalerank ≤ 8，986 个湖面、约 141,626 个顶点、130 个湖中岛洞） | Public Domain（naturalearthdata.com） | base64 + zigzag-delta 编码常量，内嵌于 `src/data/lake_data.js` |
| 河流水系 | Natural Earth 1:10m `ne_10m_rivers_lake_centerlines`（scalerank ≤ 8，1556 条、约 221,860 个顶点） | Public Domain（naturalearthdata.com） | base64 + zigzag-delta 编码常量，内嵌于 `src/data/river_data.js` |
| 冰川与冰盖 | Natural Earth 1:10m `ne_10m_glaciated_areas` + `ne_10m_antarctic_ice_shelves_polys`（2057 个冰面、约 168,644 个顶点、723 个冰原岛峰洞，区分冰川/冰盖与浮冰架） | Public Domain（naturalearthdata.com） | base64 + zigzag-delta 编码常量，内嵌于 `src/data/ice_data.js` |
| 城市建成区 | Natural Earth 1:10m `ne_10m_urban_areas`（scalerank ≤ 8，7316 个建成区面、约 173,257 个顶点、228 个洞，面积 ≥ 0.5 km²） | Public Domain（naturalearthdata.com） | 0.001° 量化 + 0.0018° 化简，base64 + zigzag-delta 编码常量，内嵌于 `src/data/urban_data.js` |
| 主要公路网 | Natural Earth 1:10m `ne_10m_roads`（Major/Secondary Highway、Beltway、Bypass，不含轮渡航线；15418 条、约 194,991 个顶点，其中主干/高速/环线 7535 条） | Public Domain（naturalearthdata.com） | 0.002° 量化 + 0.0015° 化简，base64 + zigzag-delta 编码常量，内嵌于 `src/data/road_data.js` |
| 城市位置与人口权重 | GeoNames `cities15000`（人口前 12000 城，仅坐标与人口权重，不含名称） | Creative Commons Attribution 4.0（https://www.geonames.org/） | 0.01° 量化 + 人口对数权重编码常量，内嵌于 `src/data/cities_data.js` |
| 太阳/行星自转轴与本初子午线 | IAU WGCCRE 报告（Archinal et al. 2018, *Celestial Mechanics and Dynamical Astronomy* 130:22） | 学术公开模型参数 | 数值公式常量，内嵌于 `src/core/rotation.js` |
| 月球自转/天平动 | IAU WGCCRE 2015 月球报告（Archinal et al. 2018；`Report of the IAU Working Group on Cartographic Coordinates and Rotational Elements: 2015`，E1–E13 周期项） | 学术公开模型参数 | 数值公式常量，内嵌于 `src/core/rotation.js`（`moonIAU`） |
| 地球定向（岁差/章动/UT1−UTC） | IAU 2006 岁差、IAU 2000B 章动、IAU 2006 ERA（经 astronomy-engine `Rotation_EQD_EQJ`/`SiderealTime` 计算）；IERS EOP 20 C04 逐日 UT1−UTC（https://hpiers.obspm.fr/iers/eop/eopc04/ ，1962-01-01 起至表末，0.1 ms 量化） | IAU 决议公开模型；IERS 数据为公开科学数据（引用 IERS EOP 20 C04） | 定向公式经 astronomy-engine 求解；UT1−UTC 逐日差值编码为 Float32 常量，内嵌于 `src/data/eop.js`（约 32 KB），运行期线性插值 |
| 城市坐标 | 公开地理常识坐标 | 事实数据 | 数值常量，内嵌 |
| DE440 历表 | NASA JPL DE440（可选，用户自行下载） | 用户遵守 JPL 使用条款；本项目不分发 | 运行时可选加载，仓库不含该文件 |

### 数据编码说明

- `coastline_data.js`：Natural Earth 1:10m `ne_10m_land` 原始 Shapefile 陆地面状要素，共 6835 个多边形、约 439,337 个顶点（含 3 个内海/湖泊洞）；坐标量化步长 0.001°（约 111 m），差值经 zigzag-delta + 7-bit varint 后 base64 编码（约 1.20 MB）。跨 180° 经线的多边形在编码阶段按 ±360° 展开，绘制时仅对越界多边形补绘环绕副本。
- `elevation.js`：由 Mapzen/AWS Terrain Tiles v1.1 z6 terrarium 瓦片（4×4 拼成 16384² 后重采样）生成 0.1°×0.1° 格心格网 3600×1800（`lat=-89.95+i·0.1, lon=-179.95+j·0.1`），`|lat|>85°` 由 ETOPO1 0.25° 补齐；高程范围 -10635 m ～ 7000 m，5 m 量化，zigzag-delta + varint 编码为 `public/data/elevation.bin`（6.93 MB），运行期由 Worker 解码为 `Int16Array`（不再内嵌进 JS 主包）。
- `lake_data.js`：Natural Earth 1:10m 主要湖泊（scalerank ≤ 8），986 个湖面、约 141,626 个顶点、130 个岛洞，0.001° 量化，与海岸线同格式编码（环按方向区分外环/洞）。
- `river_data.js`：Natural Earth 1:10m 河流中心线（scalerank ≤ 8，排除 Lake Centerline），1556 条、约 221,860 个顶点，0.001° 量化，差值经 zigzag-delta + 7-bit varint 后 base64 编码（约 608 KB）。
- `ice_data.js`：Natural Earth 1:10m 冰川/冰盖与南极浮冰架，2057 个冰面、约 168,644 个顶点、723 个岛峰洞，0.001° 量化，与湖泊同格式编码；每个冰面首字节标记类型（0 = 冰川/冰盖，1 = 浮冰架，约 466 KB）。
- `urban_data.js`：Natural Earth 1:10m 城市建成区（scalerank ≤ 8，面积 ≥ 0.5 km²），7316 个面、约 173,257 个顶点、228 个洞，0.001° 量化 + 0.0018° Douglas–Peucker 化简，环按方向区分外环/洞（约 575 KB）。
- `road_data.js`：Natural Earth 1:10m 主要公路（Major/Secondary Highway、Beltway、Bypass，不含轮渡航线），15418 条、约 194,991 个顶点，0.002° 量化（约 222 m）+ 0.0015° 化简；每条线首字节标记等级（1 = 主干高速/环线，0 = 次级公路，约 480 KB）。
- `star_data.js`：BSC5 星表 9096 条记录，赤经 0.1 秒 / 赤纬 0.1 角秒量化，按赤经排序后差分编码，星等与 B-V 为 0.01 量化。
- `cities_data.js`：GeoNames 人口前 12000 城，0.01° 量化坐标 + 人口对数权重 uint8（log10(pop) 3.9 ～ 7.39 映射到 0～255）。
- `eop.js`：IERS EOP 20 C04 逐日 UT1−UTC（MJD 起始 1962-01-01，23703 天至 2026-11-23），0.1 ms 量化 Float32，首值 0.1 ms 量级；表外日期取端点，运行期 `dut1At(jd)` 线性插值。
- 以上数据均为构建期转换生成的数值常量，仓库不含运行时外部数据请求。

## 3. 素材说明

- `public/icons/icon.svg`：本项目自制矢量图标。
- 无外部图片、贴图、字体、音频、3D 模型文件（海岸线、湖泊与河流轮廓、冰川与冰盖、城市建成区、公路网、星表与城市灯光数据以代码常量内嵌；0.1° 高程为随站点发布的本地数据文件 `public/data/elevation.bin`，运行期无第三方请求）。
- 星空、行星表面、太阳等离子体、行星环、地球 3D 纹理与近地球面细节均由代码实时生成（地球纹理与球面地表纹理由内嵌真实海岸线、湖泊、河流、冰川、建成区、公路与真实高程在运行期绘制，夜面城市灯光、昼夜三层过渡与云层为程序化生成；行星、太阳、光环与星空面貌均由 GLSL 着色器实时计算）。

## 4. 商标

SkySpan 项目名称与图标不因 MIT 许可授权给商业使用作为商标。Three.js 为 mrdoob 及贡献者所有；astronomy-engine 为其作者 Don Cross 及贡献者所有。
