![SkySpan Logo](./public/icons/icon.svg)

[English](./README.md) | **简体中文**

# SkySpan

[![license](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](./LICENSE) [![zero-asset](https://img.shields.io/badge/assets-zero-green?style=flat-square)](./THIRD-PARTY.md) [![website](https://img.shields.io/badge/website-ntars.github.io%2Fskyspan-3b82f6?style=flat-square)](https://ntars.github.io/skyspan/)

**在线体验**：https://ntars.github.io/skyspan/（界面目前为简体中文）

**仓库描述**：Code-only solar-system visualization testing AI coding: 130 AU overview to Earth surface, zero assets, offline-ready. | 以真实天体数据检验 AI 代码能力的太阳系可视化工程——零素材、全代码，从 130 AU 全景连续缩放到地球球面地表，可离线运行。

**话题标签**：`skyspan` `solar-system` `threejs` `webgl` `pwa` `procedural` `vector` `astronomy` `visualization` `zero-asset` `offline` `jpl` `de440` `kepler` `canvas2d` `es-modules` `mit-license` `open-source` `code-generated` `ai-code-evaluation`

以真实天体数据为约束、用来检验 AI 代码能力的太阳系可视化工程：零外部素材、全代码绘制，从太阳系全景连续缩放到地球球面地表。**本项目不是天文查阅工具**——不提供天体查询、观测计划、星图检索或科普问答，也不作为教学与科研的参考资料。

[安装](#安装) · [快速开始](#快速开始) · [核心特性](#核心特性) · [已知问题与限制](#已知问题与限制) · [后续路线图](#后续路线图) · [相关文件](#相关文件) · [参与贡献](#参与贡献)

## 项目简介

大多数太阳系可视化依赖大量贴图与 3D 模型素材，体积庞大且难以离线。本项目反其道而行：**所有视觉元素——星空、行星表面、太阳等离子体、地球地图——全部由代码在运行时生成**，仓库除一枚应用图标 `public/icons/icon.svg` 外，不含任何位图、贴图、字体或模型文件。仅随应用提供数值数据：JPL 轨道根数、亮星星表、Natural Earth 1:10m 海岸线与 IERS EOP 20 C04 UT1−UTC 以 JS 常量内嵌，Mapzen/AWS Terrain Tiles v1.1 重采样的 0.1° 全球高程格网以独立二进制文件 `public/data/elevation.bin` 提供并由 Web Worker 异步解码（均属数据，非视觉素材）。

核心思路是「尺度连续 + 维度不变」：以米为单位的相机距离横跨 13 个数量级，滚轮一次到底；接近地球时，地表细节由球面网格 + 离屏矢量纹理窗口贴合球体呈现——**从 130 AU 全景一直放大到百米级地表，地球始终是球体**，不会展开成 2D 平面地图。

**项目定位（必读）**

- **是什么**：一个用来检验 AI 代码能力的工程。以真实轨道数据、真实地理数据与零外部素材为约束，检验 AI 能否写出可运行、可量化验证、可复现的复杂图形与计算代码。
- **不是什么**：不是天文查阅工具。不提供天体查询、观测计划、星图检索、科普问答，也不承担教学或科研的准确性责任。
- **检验方式**：真实数据以代码常量内嵌，结果可量化核对——构建产物大小、断网运行、缩放连续性、与历表算例比对，均有对应验证条目。

**适用场景**

- 检验 AI 生成代码在长周期、跨模块图形工程中的实际能力（连续性、数值精度、性能）
- 前端图形技术学习：程序化着色器、跨尺度相机、PWA 离线缓存

**不适用场景**

- 天文查阅、观测查询、星图检索、科普问答
- 需要真实卫星影像或 1 米级地理精度的测绘用途
- 需要严格天体力学精度（如轨道预测、航天任务规划）的科研用途（内置历表为 VSOP87/ELP 角秒级，精密定轨仍需数值历表）
- 需要宇宙尺度（星系、星系团）浏览的用户——本项目范围仅限太阳系

### 优势与局限

**优势**

| 优势 | 说明 | 验证方式 |
| --- | --- | --- |
| 零外部素材 | 仓库无图片/贴图/字体/模型文件，全部代码生成 | 仓库全局搜索常见素材扩展名为 0 个文件 |
| 真实地理数据内嵌 | Natural Earth 1:10m 海岸线、湖泊、河流、冰川冰盖、城市建成区、公路网（合计约 134 万点，0.001°–0.002° 精度）、Mapzen/AWS Terrain Tiles v1.1 重采样的 0.1°×0.1° 全球高程/水深格网（3600×1800，含 SRTM/ASTER/ETOPO1/GEBCO，极区由 ETOPO1 补齐）与 IERS EOP 20 C04 逐日 UT1−UTC（1962–2026，0.1 ms 量化）随应用以本地数据提供（JS 常量 + 二进制高程由 Worker 异步解码） | 断网运行，海岸线/山脉/公路与真实地理一致 |
| 高精度历表与地球定向 | 行星 VSOP87、月球 ELP 级历表（astronomy-engine，角秒级）；地球定向采用 IAU 2006 岁差 + IAU 2000B 章动 + IAU 2006 ERA 真恒星时 + UT1−UTC（<1 mas 级）；月球自转/天平动采用 IAU WGCCRE 2015（E1–E13 周期项）；晨昏线、视太阳时、星下点均为真实时刻 | 与 Meeus 天文算法算例/JPL 方位对比；地球定向四元数与真恒星时/太阳下点链路自洽核验 <0.001″ |
| 完全离线 | PWA 按构建哈希版本化预缓存、新版本页内更新提示、数据随包提供、无第三方运行时请求 | 断网后刷新仍可运行 |
| 昼夜真实感 | 每个天体都有明确的受光与背光两套面貌：地球白昼海面有镜面高光与菲涅尔边缘、夜面城市自发光，按真实太阳下点生成「暖橙暮光带 → 蓝调时刻 → 深夜海军蓝」三层过渡，云层随昼夜由白转橙再转蓝灰；地表模式在播放时间时持续重建晨昏线 | E2E 在真实 UTC 时刻比对太阳下点、赤纬与画面读数（北京 04:00Z 白昼 vs 16:00Z 夜间）；单测校验至点/分点太阳下点 |
| 精确分享视角 | 点击分享或 `U` 复制深链：包含 UTC 时刻、图层开关，以及轨道相机（focus/dist/yaw/pitch）或地表位姿（lon/lat/zoom/tilt/heading），重新打开还原同一画面与时刻 | E2E：生成分享链接 → 重新打开 → 断言相机/时刻一致 |
| 时间查阅与导航 | 时间弹层（`J` 或点击日期）可跳转 2000–2100 内任意 UTC 时刻，支持 ±1 天步进、倒放与六档流速 | 单测校验儒略日/整秒舍入；E2E 校验跳转、越界拒绝、步进与倒放 |
| 跨 13 数量级连续缩放 | 从 ~130 AU 视场到地表（亚米/像素），一次滚轮连续完成；接近地球时地表细节仍贴合球面，地球始终为球体 | 缩放全程无场景切换断点，近地倾斜可见地平线弧与球体轮廓 |
| 米级历表可选 | 可选加载 JPL DE440 达到米级行星位置精度 | `ephemeris.loadDE440()` 切换 |

**局限**

| 局限 | 影响范围 | 临时规避方式 |
| --- | --- | --- |
| 高程格网 0.1° 分辨率（格距约 11 km，5 m 量化） | 格距以下的细部地形（峡谷/小岛/微地形）由多尺度分形细节与视图自适应地形近似（最高 0.1 m/屏幕像素、约 0.12 m/纹素）；小范围海拔读数为真实格网双三次插值 + 噪声的近似值 | 接入 30 m 级全球 DEM（体积达 TB 级，将偏离零素材/单包约束） |
| 行星表面为程序化模拟 | 除地球外的行星表面不对应真实地貌 | 加载真实影像素材（将偏离零素材原则） |
| 历表角秒级 | 精密定轨/航天任务规划 | 加载 DE440 二进制历表 |
| 近地球面纹理窗口上限 2048×2048 | 大视场或大倾斜时窗口需覆盖更广球面（触及地平线时扩展到完整可见球冠），纹素随之变粗；最高缩放（0.1 m/px）时窗口仅约 250 m 见方 | 提高窗口上限或做经纬非对称/多级瓦片窗口（内存与纹理上传代价增大） |

## 核心功能

- **连续缩放**：滚轮/双指从太阳系全景（约 130 AU 视场）连续缩放到地球地表，13 个数量级无断点
- **天体聚焦**：点击天体、标签或搜索名称，相机飞行聚焦；支持卫星、矮行星、命名小行星、彗星（哈雷/恩克/67P）
- **真实星空**：Yale BSC5 星表 9096 颗真实恒星（J2000 赤经/赤纬、V 星等、B-V 色指数 → 色温配色）+ 程序化暗星 + 银河带
- **时间系统**：时间轴 2000–2100，六档流速（实时 / 1分 / 1时 / 1天 / 1月 / 1年每秒），行星位置随日期实时计算，行星自转与转轴倾角可见；日期为可点击按钮，打开 UTC 时间跳转弹层（`J`），支持 ±1 天步进与倒放
- **分享与深链**：分享按钮或 `U` 复制当前画面链接——含 UTC 时刻、图层开关、轨道相机（`focus/dist/yaw/pitch`）或地表位姿（`lon/lat/zoom/tilt/heading`），重新打开即还原同一画面与昼夜时刻
- **昼夜两套面貌与实时过渡**：3D 球体白昼海面镜面高光/菲涅尔边缘、暮光暖橙带、蓝调时刻与深夜海军蓝，夜面城市自发光；地表模式在真实地形上叠加同一套三层晨昏过渡，夜间公路与城市呈金色灯光，云层随昼夜由白转橙再转蓝灰；播放（含倒放）时晨昏线按真实太阳下点持续重建
- **信息卡片**：聚焦任意天体显示物理数据（轨道半长轴、周期、半径、质量、表面重力、温度、转轴倾角、卫星数）+ 实时日心距/距地距离
- **地球 3D 纹理**：由内嵌 1:10m 海岸线 + NE 湖泊/河流/冰川 + 0.1° 真实高程（Mapzen/AWS Terrain Tiles，含 SRTM/ASTER/ETOPO1/GEBCO）在运行期生成 4096×2048 等距圆柱纹理（扫描线掩膜 + 可分离双三次重采样 + 真实海拔设色 + 山体阴影 + 极地冰盖 + 冰缘/海岸描边 + 真实河流），地图上真实大陆轮廓与 3D 球体一致；独立云层在球面上空漂移并随白昼/晨昏/夜间变换色调
- **程序化天体真实感（GLSL）**：太阳米粒组织、活动区、黑子半影/本影与临边昏暗；火星铁锈色、玄武岩暗区与两极冠；木星奶油-赭石条带、极区灰蓝雾霾与椭圆大红斑涡旋；土星金赭条带与北极六边形；天王星淡青均质；海王星深蓝、大暗斑与甲烷卷云；土星 C/B/A 环含卡西尼缝与恩克缝、F 环及行星本影；天王星环；月球月海与辐射纹；星空不透明队列先行绘制，星点不会叠在天体表面
- **地球球面地表（近地始终为球体）**：经纬网、1:10m 真实海岸线、湖泊与河流水系、冰川冰盖、城市建成区、主要公路网、城市与地貌标注、实时海拔分层设色（含鼠标定点读数）、昼夜晨昏线与夜面灯光、云层，位置与分辨率随缩放自适应；细节以**持久化球面纹理窗口 + 球面网格补丁**贴合球体呈现（平移不重绘，足迹越界或分辨率失配才重建），可倾斜俯视并保持地平线弧与球体轮廓；高倍地形补丁在独立 Web Worker 中对真实 0.1° 高程逐像素重采样（`patchWorker.js` + OffscreenCanvas → `ImageBitmap`，主线程零占用，先出 draft 档、静止后自动升级 full 档；Worker 不可用时回退主线程 `stepPatch(7)` 每帧 ≤7 ms），含海拔设色查表、坡度光照与曲率遮蔽、坡度裸岩、随坡向变化的雪线（阳坡/阴坡差异）、冰川/冰盖与蓝色冰裂隙、浮冰架、内陆湖、深海丘陵与米级微起伏
- **搜索定位**：天体（中英文名/卫星/小行星/彗星）与城市名模糊搜索，支持键盘 ↑↓ Enter 选择与 `/` 快捷键
- **尺度仪表**：顶部显示层级、视场宽度、目标天体、经纬度与分辨率（地表模式显示 km/px 或 m/px）
- **图层与筛选**：28 个图层开关分「宇宙场景 / 地球地表 / 界面元素」三组，默认精简；提供「精简模式 / 全部显示」预设，全部信息可独立隐藏
- **动画与交互**：3D 相机五次缓动飞行与带「拉远弧线」的地表飞行；滚轮缩放惯性（轨道/地表）与地表光标锚定缩放；拖拽平移惯性；右键 / Shift 拖拽倾斜球面；双击放大（地表锚定光标）或聚焦光标下天体；光标处实时探针读数（海拔/海拔类型/经纬度，约 15 Hz）；`R` 复位视角、`Esc` 返回太空；聚焦天体时轨道线高亮、日冕脉动动画；悬停天体显示名称提示；数字键 0-9 快速聚焦（0 太阳 / 1-8 行星 / 9 地球），`T` 或「现在」跳回当前时刻，`/` 聚焦搜索，`L` 开关图层面板，`J` 打开时间跳转弹层，`U` 复制分享链接，`Enter` 聚焦画面中心最近天体（地表模式展开信息卡）；地表模式方向键 / `WASD` 平移、`Q`/`E` 调整倾斜；自适应渲染分辨率（帧时间 EMA 驱动像素比在 1 与 0.6 间自动升降）与页面隐藏暂停；地球云层漂移、星带开普勒差速旋转、星空与彗尾闪烁；聚焦月球显示月相

## 核心特性

### 全代码绘制

- **价值**：消除素材体积与版权负担，实现真正的零依赖离线运行
- **实现方式**：GLSL Simplex 噪声 + fbm 生成行星表面；Canvas 2D 绘制球面纹理窗口并由代码生成地球 3D 纹理（`src/shaders/`、`src/render/EarthMap.js`、`src/render/EarthDetail.js`、`src/render/earthTexture.js`）
- **差异化**：对比依赖 GB 级贴图的天文可视化，本项目构建产物仅数 MB
- **证据**：仓库无 `.png`/`.jpg`/`.glb` 等素材文件；`THIRD-PARTY.md` 素材章节为空

### 跨尺度相机

- **价值**：解决天文尺度跨度过大导致的深度精度与操作手感问题
- **实现方式**：距离指数缩放 + 动态近平面 + 相机相对渲染 + 近地球面细节网格 + 轨道↔近地连续过渡动画（相机位姿/near-far 插值，基础球与云层淡出、球面补丁淡入，任意缩放深度进出无跳变）（`src/core/App.js`、`src/render/EarthDetail.js`）
- **差异化**：相比分段场景切换，本方案缩放过程连续无跳变
- **证据**：滚轮连续缩放 13 数量级不触发场景重载

### 真实轨道 + 可选米级历表

- **价值**：以极小体积获得足够真实的行星运动，兼顾高精度扩展
- **实现方式**：JPL Approximate Elements + 开普勒方程求解；可选 SPK Type 2 切比雪夫插值读取 DE440（`src/core/ephemeris.js`）
- **差异化**：默认零外部文件即可真实，需精度时可无缝切换到米级历表
- **证据**：行星/月球位置由 astronomy-engine（VSOP87/ELP，角秒级）计算，地球定向按 IAU 2006/2000B + UT1−UTC（`earthQuat(jd)` 与真恒星时 + 经度误差 0.000″、太阳下点方向点积 1.000000）；`SPKReader` 可解析标准 DAF/SPK 文件

## 设计细节与工程取舍

### 地球精度取舍

- **场景**：用户期望「地球精确到米」，但全球真实 1m 数据是 PB 级且非公开
- **处理方式**：海岸线采用 Natural Earth 1:10m `ne_10m_land` 原始 Shapefile 全精度矢量（6835 个多边形、~43.9 万顶点，量化 0.001°/约 111 m，经度按 ±360° 展开以消除跨日界线条带），内陆湖泊采用 Natural Earth 1:10m lakes（scalerank ≤ 8，986 个湖面、~14.2 万顶点，含 130 个湖中岛洞，0.001° 量化），河流采用 Natural Earth 1:10m rivers（scalerank ≤ 8，1556 条、~22.2 万顶点，0.001° 量化），冰川冰盖采用 Natural Earth 1:10m glaciated_areas + antarctic_ice_shelves（2057 个冰面、~16.9 万顶点，区分冰川/冰盖与浮冰架），城市建成区采用 Natural Earth 1:10m urban_areas（7316 个面、~17.3 万顶点），公路网采用 Natural Earth 1:10m roads（15418 条、~19.5 万顶点，区分主干线与次级公路）；海拔与水深采用 Mapzen/AWS Terrain Tiles v1.1（z6 terrarium 2.4 km 源）重采样的 0.1°×0.1° 全球格网（3600×1800，赤道格距约 11.1 km，5 m 量化，范围 -10635～7000 m，极区 |lat|>85° 由 NOAA ETOPO1 0.25° 格网补齐；Catmull-Rom 双三次插值 + 0.1° 邻域起伏场驱动的多尺度脊状细节 + 高倍米级微起伏，使平原平滑、山脉/裂谷/岛弧明显起伏；高倍视图按真实坡度做光照、裸岩、雪线与冰川冰盖设色）；地球定向采用完整 IAU 2006 岁差 + IAU 2000B 章动 + IAU 2006 ERA 真恒星时并叠加 IERS EOP 20 C04 逐日 UT1−UTC，由 `earthQuat(jd)`（`src/core/orientation.js`）统一驱动 3D 地球球体、球面细节补丁、星下点反算、进出地表相机与探针；太阳下点经真赤道→J2000 赤道回转后减 GAST，晨昏线与视太阳时均为真实时刻；月球位置为 ELP 级历表，自转/天平动采用 IAU WGCCRE 2015 模型（E1–E13 项，含 ±8° 光学/物理天平动与极轴倾角）；夜面灯光采用 GeoNames 12000 个真实城市按人口对数加权分布（球面地表为预渲染光晕 sprite 批绘制，3D 贴图共用同一数据）；太阳与行星自转轴/本初子午线采用 IAU WGCCRE 模型；聚焦月球显示月相
- **原因**：在零外部素材约束下，把「真实测量数据」以代码常量形式内嵌（构建期编码），是真实性、体积与可行性之间的最优解

### 近地细节保持球体（而非展开为平面地图）

- **场景**：3D 球体缩放到地表时，若切换为 2D 平面地图，地球就不再是球体；而直接给整个球体贴 4K 纹理，在高倍下又会糊成一片
- **处理方式**：`EarthDetail` 在球面上按相机几何动态生成局部网格补丁，把离屏 Canvas 绘制的矢量地表（海岸线/湖泊/河流/冰川/建成区/公路/地形/夜灯）作为持久化纹理窗口贴合上去；窗口覆盖半径由星下点、高度、倾斜角与视锥精确求出，触及地平线时扩展到完整可见球冠；窗口按视口足迹 ×1.35 余量确定并在平移时复用，仅当足迹越出窗口、分辨率比失配（交互中 0.66–1.5×、静止 0.88–1.5×，受 2048 上限约束时按可达分辨率判定）或地表图层/时刻变化时重建（节流 42 ms）；高程补丁（上限约 180 万像素）由独立模块 Worker（`src/render/patchCore.js` + `patchWorker.js`，OffscreenCanvas → `ImageBitmap`）在后台计算并自行解码同一份二进制高程；Worker 不可用时回退主线程 `stepPatch(7)` 每帧 ≤7 ms 分帧（draft 0.35 先出图，静止后升级 full 档）；完成后交换并只重绘一次窗口纹理；多边形掩膜由扫描线光栅化（`src/render/raster.js`，活动边表 evenodd，支持洞与经度环绕）生成，替代 Canvas2D 大面积路径填充
- **原因**：用「球面网格 + 局部高分辨率纹理」同时满足球体几何与高倍细节；相机相对渲染（近地场景平移至相机原点）把近/远平面比从 10^11 降到 10^4 量级，保证深度精度

### 小行星带用点集而非独立网格

- **场景**：18000 颗小行星/柯伊伯带天体需要渲染
- **处理方式**：`THREE.Points` 单次绘制调用
- **原因**：独立网格会产生上万 draw call，无法实时

## 技术栈与依赖清单

| 类别 | 技术或组件 | 版本约束 | 用途 |
| --- | --- | --- | --- |
| 运行时 | 浏览器 WebGL2 + Canvas 2D | 现代浏览器 | 渲染 |
| 框架 | Three.js | ^0.170.0 | 3D 场景 |
| 构建 | Vite | ^6.0.0 | 开发服务器与打包 |
| 部署 | GitHub Actions + GitHub Pages | — | 自动构建发布 |
| 测试 | 浏览器手动验证 + 无头 Chrome 脚本 | — | 功能验证 |

第三方依赖明细与许可证见 [THIRD-PARTY.md](./THIRD-PARTY.md)。

## 安装

环境要求：Node.js 20+、现代浏览器（支持 WebGL2 与 Service Worker）。

```bash
git clone https://github.com/ntars/skyspan.git
cd skyspan
npm install
```

验证安装：

```bash
npm run build
```

输出：`dist/` 目录生成，构建成功无报错。

升级：`git pull && npm install`。卸载：`rm -rf skyspan`。

## 快速开始

启动开发服务器并打开浏览器：

```bash
npm run dev
```

访问 `http://localhost:5173`。滚轮缩放，点击天体聚焦，底部时间轴可拖动或播放。

预期输出：太阳系 3D 视图，行星沿轨道排布，底部显示当前 UTC 时间。

## 部署（GitHub Pages）

仓库内置 GitHub Actions 工作流 [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml)：

1. 推送到 `main`/`master` 分支，或在 Actions 页面手动 `Run workflow`（`workflow_dispatch`）即触发；
2. 工作流执行 `npm ci && npm run build`，将 `dist/` 通过官方 Pages Actions 发布；
3. 首次使用需在仓库 **Settings → Pages → Build and deployment → Source** 选择 **GitHub Actions**。

发布地址：**https://ntars.github.io/skyspan/**

构建使用相对路径（`vite base: './'`），同一份 `dist/` 既可部署在根域名也可部署在 `/skyspan/` 子路径；`public/.nojekyll` 确保静态资源不被 Jekyll 处理。

## 配置说明

本项目无配置文件。可通过浏览器控制台 `window.__solarApp` 访问运行时对象进行调试：

| 键名 | 类型 | 默认值 | 作用 | 示例 |
| --- | --- | --- | --- | --- |
| `__solarApp.cam.distance` | number | 2.2e13 | 相机距离（米） | `1e9` |
| `__solarApp.jd` | number | 当前时刻 | 儒略日 | `2451545` |
| `__solarApp.speed` | number | 86400 | 时间倍率（倍实时，默认 1 天/秒） | `3600` |

配置优先级：UI 交互 > 控制台直接赋值。热更新：不支持，需刷新。

URL 参数（便于分享/深链）：

| 参数 | 取值 | 作用 |
| --- | --- | --- |
| `view` | `solar` / `outer` / `inner` / `earth` / `surface` | 直接进入指定层级（`surface` 为近地球面视图，仍以球体呈现） |
| `focus` | 天体 id（如 `saturn`、`io`） | 聚焦到指定天体 |
| `elevation` | `1` | 启用海拔高度图层 |
| `city` | 城市名（如 `北京`） | 地表模式定位到指定城市 |
| `on` / `off` | 逗号分隔图层 id（如 `moons,moonOrbits`） | 显式开关图层 |

示例：`https://ntars.github.io/skyspan/?view=surface&elevation=1&city=北京`

图层开关：点击顶部右侧「图层」按钮（或按 `L`），按「宇宙场景 / 地球地表 / 界面元素」三组独立控制。默认隐藏卫星、命名小行星、彗星、小行星带、柯伊伯带、城市、地名、海拔等，保持画面精简；可按需开启或使用「全部显示」。

## API

### Ephemeris 星历接口

```js
const { ephemeris } = await import('./src/core/ephemeris.js');
const pos = ephemeris.positionOf(body, jd);
```

参数：

| 参数 | 类型 | 必填 | 说明 |
| --- | --- | --- | --- |
| `body` | object | 是 | 天体定义（含轨道根数或 naifId） |
| `jd` | number | 是 | 儒略日 |

返回值：`{ x, y, z, r }`，Three.js Y-up 赤道 J2000 直角坐标（米；X 春分点，Y 北天极，Z = -Y_赤道）与日心距。

调用示例：

```js
import { PLANETS } from './src/data/bodies.js';
import { julianDate } from './src/core/astro.js';
const earth = PLANETS.find(p => p.id === 'earth');
console.log(ephemeris.positionOf(earth, julianDate(new Date())));
```

加载 DE440：

```js
const res = await fetch('./de440s.bsp');
console.log(await ephemeris.loadDE440(await res.arrayBuffer()));
```

限流与配额：无。详见 [docs/architecture.md](./docs/architecture.md)。

## 目录结构

```text
skyspan/
├── .github/workflows/       # GitHub Actions：构建并发布到 GitHub Pages
├── src/
│   ├── main.js              # 入口
│   ├── core/                # 主控 App、天文计算 astro、地球定向 orientation、星历 ephemeris、地形 terrain、高程加载 elevationLoader 与解码 Worker elevationWorker
│   ├── data/                # 天体 bodies、亮星星表 stars、海岸线/城市 coastlines、高程 elevation、地球定向参数 eop、图层 layers、常量 constants
│   ├── render/              # Three.js 场景 SolarScene、球面细节 EarthDetail、地表纹理源 EarthMap、地形补丁 Worker（patchCore/patchWorker）、扫描线光栅化 raster、地球纹理 earthTexture
│   ├── shaders/             # GLSL 着色器（行星/太阳/行星环/星空/彗尾/噪声库）
│   └── ui/                  # UI 组件与样式
├── public/                  # PWA 清单、按构建哈希版本化的 Service Worker、SVG 图标、data/elevation.bin
├── tests/                   # 单元测试（node --test）与 CDP E2E 场景（npm run test:e2e）
├── docs/architecture.md     # 架构说明
├── THIRD-PARTY.md           # 第三方与素材声明
├── LICENSE                  # MIT 许可
├── README.md                # 英文文档
└── README.zh-CN.md          # 本文件（简体中文）
```

## 性能表现

测试环境：桌面浏览器 / 集显 / 1920×1080。

| 指标 | 数值 | 对比基线 |
| --- | --- | --- |
| 初始加载时间 | 入口脚本 4.65 kB（gzip 2.2 kB），按需加载 App 2.65 MB（gzip 1.74 MB）、terrain 1.67 MB（gzip 1.08 MB）、patchWorker 2.16 MB、three 478 kB、CSS 26 kB；高程格网以独立 6.93 MB 二进制（gzip ≈5.1 MB）流式加载并由 Worker 零拷贝解码；首帧 GLSL 编译在 SwiftShader 软件渲染下约 7.7 s（真实 GPU 为百毫秒级） | 旧版 13.5 MB 单主包（gzip 8.4 MB）阻塞首屏；仅高程掩膜 Canvas2D evenodd 填充就需约 15.5 s |
| 地球 3D 纹理生成 | 4096×2048：扫描线掩膜光栅化约 22 ms（原 Canvas2D evenodd 约 1.7 s+）；经/纬可分离 Catmull-Rom 重采样 + 1 m 设色查表（陆地 2 倍频程细节、海洋直接用真实水深、跳过无用的海面噪声），构建耗时约 0.2 s（JIT 预热后实测） | 逐像素全量双三次 + 逐像素设色数组分配约 8.3 s；旧掩膜填充约占 1.7 s |
| 星空点数量 | 约 31000 点（真实亮星 + 暗星 + 银河带）单次 draw call | 逐星绘制需 31000 次 |
| 小行星/柯伊伯带 | 9000 + 4200 点，各 1 次 draw call | 独立网格不可实时 |
| 地表海拔渲染 | 低倍用 2048×1024 世界高程缓存（扫描线掩膜 16 ms + 双线性 + 2 倍频程细节，单次生成约 60 ms）；高倍（cam.zoom ≥ 8.2）叠加视口高程补丁：由 Web Worker 计算（`patchWorker.js`，OffscreenCanvas → `ImageBitmap`，SwiftShader 下约 0.32 s 且不占用主线程），draft 档先出图、静止后升级 full 档（约 180 万像素：坡度光照/裸岩/雪线/冰川/深海丘陵/米级微起伏）；主线程回退为 `stepPatch(7)` 每帧 ≤7 ms 分帧 | 逐帧全屏采样或在主线程一次性同步计算会掉帧/卡顿 |
| 夜面城市灯光 | 12000 城共用一张预渲染 32×32 光晕 sprite，每帧对屏幕内且位于夜面的城市各一次 drawImage（视口外/昼面直接跳过） | 每城每帧创建径向渐变，高倍下创建数以千计渐变对象 |
| 近地球面细节 | 球面网格 ≤ 192 段/轴；固定 2048×2048 离屏 Canvas 上的持久化纹理窗口（平移复用，不重建）；窗口重建节流 42 ms（单次窗口渲染约 15–45 ms），内容/时刻变化时只重绘窗口纹理；高程补丁异步推进；最大缩放 220000（0.1 m/屏幕像素，纹理约 0.12 m/纹素） | 旧版每次平移/缩放都重绘窗口且改 Canvas 尺寸会触发 WebGL 纹理重建卡顿 |

瓶颈分析：GLSL 噪声在每像素多次采样，4K/120fps 目标需高性能 GPU；低端设备可通过降低设备像素比缓解。

调优建议：降低 `devicePixelRatio` 上限、减少 fbm 八度数、缩减星点数量。低端设备由自适应降分辨率自动把像素比降到 0.6；软件渲染（SwiftShader）下地表播放每约 150 ms 上传一次 2048×2048 画布纹理会拖慢合成器，真实 GPU 下仅数毫秒。

## 安全与隐私

数据收集与存储：不收集任何用户数据，无网络 API 调用。

传输加密：静态站点，可部署于 HTTPS。

权限模型：无账户、无鉴权。Service Worker 仅缓存同源资源。

已知风险：加载来源不明的 DE440 文件可能占用大量内存。

漏洞上报渠道：GitHub Issues。安全政策见 [SECURITY.md](./SECURITY.md)。

## 兼容性说明

| 维度 | 支持范围 | 验证状态 |
| --- | --- | --- |
| 操作系统 | macOS / Windows / Linux | 现代浏览器均可 |
| 运行时 | Node.js 20+（仅构建） | 已验证 |
| 浏览器 | Chrome/Edge/Safari/Firefox 支持 WebGL2 | 目标支持 |
| 数据库 | 不适用 | — |

明确不支持：无 WebGL 支持的老旧浏览器、IE。

## 已知问题与限制

**已知问题**

| 问题描述 | 影响范围 | 临时规避方案 | 跟踪链接 |
| --- | --- | --- | --- |
| 4K/120fps 在集显上达不到 | 高端显示目标 | 降低分辨率或像素比 | — |

**当前限制**

历表为 astronomy-engine VSOP87/ELP 角秒级（行星/月球）；地球定向为 IAU 2006/2000B + UT1−UTC（IERS EOP 20 C04，覆盖 1962–2026，表外取端点）；高程格网 0.1° 分辨率（5 m 量化，格距约 11 km），格距以下细部地形由分形细节近似；除地球外的行星表面为程序化模拟；彗星/小行星轨道根数为近似值，仅用于可视化。0.1° 高程以独立二进制文件 `public/data/elevation.bin`（6.93 MB，gzip ≈5.1 MB）随站点发布并由 Worker 异步解码，应用本体拆为入口（4.65 kB）与按需的 App/terrain/补丁 Worker 分块；首次加载后 Service Worker 以内容哈希缓存名预缓存 14 个构建文件，并在检测到新版本时于页内显示更新提示条。

**未实现功能**

| 功能 | 未实现原因 | 计划状态 |
| --- | --- | --- |
| 真实卫星影像贴图 | 违反零素材原则 | 不计划 |
| 星系/宇宙尺度浏览 | 超出项目范围 | 不计划 |
| 百万级小行星完整轨道 | 体积与实用性权衡 | 当前提供 3 颗命名小行星 + 程序化点集带 |

## 版本策略

本项目不发布版本号：只有 `main` 这一个版本，所有改动直接合入、持续迭代；不打 tag、不维护 CHANGELOG，需要回溯某次改动时用 `git log`。

## 后续路线图

> 下列内容为计划项，非交付承诺；实际进度以 `main` 分支当前状态为准。

| 计划项 | 状态 |
| --- | --- |
| 更精细海岸线矢量（1:10m）、湖泊与高程格网（0.1°） | 已完成（Natural Earth 1:10m land/lakes + Mapzen/AWS Terrain Tiles 重采样 0.1°×0.1° 全球格网 3600×1800 内嵌，5 m 量化，极区 ETOPO1 补齐） |
| 真实河流水系、更全湖泊与多尺度地形细节 | 已完成（NE 1:10m rivers 1130 条 + lakes ≤7 707 湖面 + 局部起伏驱动的多尺度细节/裸岩/雪线） |
| 全精度 0.001° 海岸线/湖泊/河流、12000 城夜灯与渲染优化 | 已完成（NE 10m 原始 Shapefile 全精度 6835 陆地多边形/986 湖面/1556 河流 + 12000 城 + bbox 缓存裁剪/sprite 批绘制） |
| 冰川冰盖、城市建成区、主要公路网 + 近地始终球体 | 已完成（NE 10m 冰川 2057 面/建成区 7316 面/公路 15418 条 + `EarthDetail` 球面细节网格与固定画布纹理窗口） |
| 轨道↔近地连贯过渡动画 | 已完成（过渡系数缓动 + 相机位姿/near-far 对数插值 + 基础球/云层与球面补丁交叉淡入淡出） |
| 地球定向/历表精度提升（IAU 2006/2000B + UT1−UTC + 月球天平动） | 已完成（`orientation.js` 四元数定向贯穿球面/探针/晨昏线；IERS EOP 20 C04 逐日 UT1−UTC 内嵌；月球 IAU WGCCRE 2015 E1–E13 项） |
| 地表高倍精度与性能（持久化窗口 + 异步分帧补丁 + 扫描线掩膜） | 已完成（最高 0.1 m/屏幕像素、约 0.12 m/纹素；draft/full 两档；Canvas2D 掩膜 15.5 s → 约 16–24 ms） |
| 全量真实星表（BSC5）与真实城市灯光（GeoNames） | 已完成（9096 颗恒星；城市灯光扩至 12000 城人口加权） |
| 地表真实 DEM 可选加载 | 评估中（需权衡零素材约束） |
| 脱机安装引导优化 | 计划 |

## 参与贡献

- 开发环境搭建：`npm install && npm run dev`
- 分支模型：从 `main` 切 `feat/` / `fix/` 分支
- 提交规范：Conventional Commits
- PR 要求：`npm run build` 通过、不引入外部素材、数值数据来源登记
- 行为准则：见 [CODE_OF_CONDUCT.md](./CODE_OF_CONDUCT.md)
- Issue 模板：见 GitHub Issues

## 许可证

Copyright © 2026 Ntarstudio. Licensed under MIT.

本项目采用 MIT 许可证，全文见 [LICENSE](./LICENSE)。

## THIRD-PARTY.md 合规声明

本项目使用第三方组件与素材，其许可证与版权信息摘要见 [THIRD-PARTY.md](./THIRD-PARTY.md)。本章不替代 THIRD-PARTY.md 文件。

## 相关文件

- 架构说明：`docs/architecture.md`
- 命名规范：[`docs/naming.md`](./docs/naming.md) · 发布与部署：[`docs/release.md`](./docs/release.md)
- 第三方声明：`THIRD-PARTY.md`
- 贡献指南：`CONTRIBUTING.md`
- 安全政策：`SECURITY.md`
- 行为准则：`CODE_OF_CONDUCT.md`
