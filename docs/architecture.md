# 架构说明

## 1. 系统定位

纯前端 Web PWA。所有视觉元素由代码实时生成，零外部图片/贴图/字体/模型素材。数值数据（JPL 轨道根数、亮星星表、海岸线经纬度）以 JS 常量内嵌，属代码的一部分。

## 2. 分层

```
src/
├── main.js              入口
├── core/
│   ├── App.js           主控制器：跨尺度导航、转场、时间、交互、图层调度
│   ├── astro.js         儒略日、开普勒方程、JPL 近似轨道、坐标变换（Three.js Y-up）、GAST/太阳下点
│   ├── orientation.js   IAU 2006 岁差 + IAU 2000B 章动 + IAU 2006 ERA + UT1−UTC：earthQuat(jd) 四元数定向（按 jd 缓存）
│   ├── ephemeris.js     星历接口：JPL 近似（默认）+ DE440 适配器（可选）
│   └── terrain.js       真实高程（0.1° 格网 + 双三次插值 + 多尺度细节/米级微起伏 + 分帧起伏场 primeRelief）与分层设色/快速世界采样
├── data/
│   ├── constants.js     物理常量与尺度定义
│   ├── bodies.js        太阳/行星/矮行星/命名小行星/彗星/卫星数据（含物理参数与简介）
│   ├── stars.js         真实亮星星表（J2000 赤经赤纬、星等、颜色）
│   ├── coastlines.js    Natural Earth 1:10m 海岸线/湖泊/河流/冰川/建成区/公路（内嵌压缩）+ 城市/地名数据
│   ├── elevation.js     0.1°×0.1° 全球高程/水深格网（3600×1800，Mapzen/AWS Terrain Tiles 重采样，5 m 量化）
│   ├── eop.js           IERS EOP 20 C04 逐日 UT1−UTC（1962–2026，0.1 ms Float32）
│   └── layers.js        图层定义与状态管理（默认精简）
├── render/
│   ├── SolarScene.js    Three.js 场景：天体、环、轨道、卫星、星空、小行星带、彗尾；相机相对渲染（setSceneShift）
│   ├── EarthDetail.js   近地球面细节：球面网格补丁（≤192 段/轴）+ 固定 2048×2048 离屏纹理窗口（地球始终为球体）
│   ├── EarthMap.js      Canvas 2D 地表矢量纹理源（海岸线/湖泊/河流/冰川/建成区/公路/海拔分帧补丁/昼夜晨昏线/夜灯/云层/光标探针）
│   ├── raster.js        纯 JS 扫描线（AET）evenodd 多边形光栅化（支持洞与经度 ±360° 环绕）
│   └── earthTexture.js  代码生成地球 3D 等距圆柱纹理（扫描线掩膜 + 可分离重采样）
├── shaders/
│   ├── noise.glsl.js    Simplex 噪声 + fbm + ridged
│   └── planet.glsl.js   行星/太阳/日冕/行星环/星空/彗尾着色器
└── ui/
    ├── UI.js            顶部栏、搜索、HUD、信息卡、时间轴、图层抽屉、标签
    └── style.css
```

## 3. 关键设计

### 3.1 坐标系

对外统一为 Three.js Y-up 右手系赤道坐标（J2000）：X 指向春分点，Y 指向北天极，Z = -Y_赤道。
`astro.js` 中的 `eclipticToThree()` 将黄道坐标旋转（黄赤交角 23.439°）并换轴；`orbitPosition()`、`sampleOrbit()`、行星环、小行星带、卫星轨道与亮星位置全部走同一转换，保证太阳系平面水平、北天极朝上。

### 3.2 跨数量级连续缩放

相机以「目标点 + 距离（米）」表达，距离范围约 1e4–1.2e14 m。滚轮按指数缩放（`exp(deltaY·k)`），保证任意尺度下操作手感一致。渲染器开启 `logarithmicDepthBuffer` 解决近远裁剪面比值过大的深度精度问题；近平面随距离动态调整。

### 3.3 近地球面细节（地球始终为球体）

- 相机距离小于 `ENTER_DIST`（约 1.55e7 m）时由 `syncEarth()` 进入近地模式；近地状态以 `App.surf`（经度/纬度/缩放/倾斜/朝向/过渡）为唯一权威，`EarthMap` 仅作为纹理源；
- `EarthDetail` 按相机几何计算可见球面覆盖半径（星下点、高度、倾斜角、视锥对角 ×1.35 余量），镜头触及地平线时窗口扩展到完整可见球冠；网格顶点在半径 `EARTH_R + 20 m` 的球面上按弧长细分（步长 0.007 rad、每轴 ≤192 段）；
- 纹理窗口是持久化的：绘制在固定 2048×2048 离屏 Canvas 上，平移时复用不重绘；仅当视口足迹越出窗口、分辨率比失配（`ratio = 视口 px/° 与窗口 px/° 之比`，交互中 0.66–1.5、静止 0.88–1.5；触及 2048 上限时以可达分辨率 `kCap` 判定并按 `kCap/kScr×0.78` 降档）或地表图层/时刻变化时重建，节流 42 ms；分辨率档位按 1.2 次幂量化；
- 球面姿态由 `earthQuat(jd)` 单一四元数链驱动：`EarthDetail.place(quat, earthPos)`、`spinDir(v, quat)`、`earthFrame(lon, lat, quat)` 均使用地固→世界四元数（`SolarScene` 对地球 `mesh.quaternion.copy(earthQuat(jd))`、`mesh.rotation.y=0`），`surf.lon` 即真实地理经度；`coverage()` 的半宽 `gamma` 只夹到上限 1.35 rad，不设固定下限（极区 `dLon=180°`）；
- 近地时基础球与基础云层隐藏，由球面纹理统一表现；场景经 `setSceneShift(-camPos)` 平移到相机原点，近平面 `max(0.12, alt×0.004)`、远平面为地平线距离 3 倍，保证深度精度；
- 交互：滚轮 / ±键在 `surf.zoomTarget` 上做对数空间指数趋近（光标锚定，正俯视时保持光标下地面点不动）；拖拽平移带松手惯性（`panVel` 指数衰减）；右键 / Shift 拖拽调整 `tilt` / `heading`；双击以光标为锚点放大 2.4×；近地探针约 15 Hz 对球面解析求交并报出真实海拔与经纬度；缩放到 `EXIT_ZOOM` 以下或按 `ESC`/点击「返回太空」时 `exitSurface()` 退出并按当前星下点对齐轨道相机朝向，无跳变。

### 3.4 行星位置与时间

- 默认：JPL Approximate Elements（Standish, 1800–2050），每儒略世纪线性外推根数，牛顿迭代解开普勒方程，精度约 arcsec 级；
- 矮行星/小行星/彗星：公开轨道根数 + 由周期换算的 `dL`（度/儒略世纪），随时间真实运动；
- 可选：DE440 SPK Type 2 二进制历表（`SPKReader` 切比雪夫插值，米级精度），文件由用户自行提供；
- 时间轴范围 2000–2100（JD 2451545–2488070），六档流速，行星自转按 `rotationAngle(body, jd)` 计算；
- 地球定向：`src/core/orientation.js` 以 astronomy-engine 的 `Rotation_EQD_EQJ` 合成 J2000 赤道→真赤道岁差/章动（IAU 2006/2000B），再绕 Y 轴施加 `gastRad(jd)`；`gastRad = SiderealTime(date)×15° + dut1×ω`，`dut1At(jd)` 对 `src/data/eop.js` 的 IERS EOP 20 C04 逐日表（1962–2026，0.1 ms）线性插值（表外取端点）；`earthQuat(jd)/earthQuatInv(jd)` 按 jd 缓存只读单例；
- 太阳下点：`subsolarPoint(jd)` 取得太阳黄道方向后先经 `Rotation_EQJ_EQD` 回到真赤道，再经 `earthQuatInv` 化简得到地固经纬度（等价于真赤道坐标减 GAST），保证晨昏线、视太阳时与 3D 地球姿态严格一致。

### 3.5 程序化着色与纹理

- **太阳**：3D Simplex fbm 米粒组织 + 黑子 + 边缘增亮，外层叠加两层菲涅尔日冕光晕（叠加混合）；
- **地球**：3D 球体采样代码生成的等距圆柱纹理（`earthTexture.js`：扫描线掩膜 → 可分离 Catmull-Rom 重采样 0.1° 真实高程 + 1 m 设色查表 + 山体阴影 + 极冠 + 海岸/冰缘描边 + 真实河流；海洋直接使用真实水深，陆地/冰川叠加 2 倍频程细节），叠加动态 fbm 云层、极冠、海洋镜面高光与大气边缘散射；
- **气态巨行星**：纬向条带 + 湍流；木星大红斑按经纬度定位；土星/天王星环为程序化条带 + 卡西尼环缝着色器；
- **冰巨星**：柔和条带；**金星**：旋转硫酸云；**火星**：铁锈地貌 + 暗区 + 极冠；**岩石/卫星**：ridged 撞击坑 + 月海暗斑；**月球自转/天平动**：`rotation.js moonIAU(d,T)` 按 IAU WGCCRE 2015（E1–E13 周期项）给出自转轴与自转角，含 ±8° 光学/物理天平动与极轴倾角，`SolarScene` 以 `setFromUnitVectors(UP, axis)·rotY(W)` 合成姿态；
- **光照**：统一以太阳（原点）方向计算 Lambert + 轮廓大气散射，夜半球自然变暗；
- **星空**：真实亮星（逐点大小/颜色）+ 程序化暗星 + 沿银道面聚集的银河带，点精灵着色器柔边加法混合，随相机平移。

### 3.6 卫星与天体标注

- 卫星为场景根级对象，每帧按母星位置 + 倾角修正的圆轨道偏移定位，互不继承母星缩放；
- 卫星轨道线随母星平移，可由独立图层开关控制；
- 标签在屏幕空间按优先级（太阳→行星→矮行星→小行星→彗星→卫星）做防重叠筛选，焦点天体始终保留；标签可点击聚焦。

### 3.7 图层筛选

`LayerManager`（`src/data/layers.js`）集中管理 28 个可见性开关，分三组：宇宙场景（星空、行星、矮行星、命名小行星、彗星、天体轨道、卫星、卫星轨道、小行星带、柯伊伯带、天体标注）、地球地表（海岸线、河流水系、冰川冰盖、公路网络、城市建成区、经纬网、海拔、昼夜晨昏线、城市、地理名称、云层）、界面元素（品牌、尺度仪表、信息卡、时间轴、层级导航、操作帮助）。默认隐藏卫星、命名小行星、彗星、小行星带、柯伊伯带、城市、地名、海拔，保持画面精简；`onLayerChange()` 将状态分发到场景对象、地球细节渲染器与 UI。

### 3.8 海拔与云层世界图层

`terrain.js` 以 0.1°×0.1° 全球高程格网（3600×1800，格心 `lat=-89.95+i·0.1, lon=-179.95+j·0.1`，5 m 量化，范围 -10635～7000 m，由 Mapzen/AWS Terrain Tiles v1.1 z6 terrarium 瓦片构建期拼接重采样、|lat|>85° 由 ETOPO1 0.25° 补齐）为底：

- 基础读取：`elevationAt` Catmull-Rom 双三次插值；`elevationWorldFast(lon,lat,type)` 双线性 + `fbmFast` 快速细节（海洋 2 倍频程 ≈100 m、陆地 2 倍频程幅度随海拔增大、冰 ×0.3），供世界缓存与低倍补丁使用；
- 高倍细节：`landFineDetail` 在 3 个尺度之上追加米级微起伏循环（振幅 2–6 m、波长每级 ÷3.2，仅当波长 ≥5 屏幕像素时启用）；`seafloorDetail` 深海丘陵；
- 局部起伏场 `roughGrid` 改为分帧构建 `primeRelief(budgetMs=2)`（每帧推进至多 8 行），未完成时 `localRelief` 回退 `roughAt` 按点现算 3×3 高差；
- 类型判定：`rasterTypes`（`src/render/raster.js`）把 Natural Earth 1:10m 陆/湖/冰多边形按线性投影扫描线 evenodd 光栅化到任意尺寸栅格（活动边表 AET、按起始行分桶，支持洞与经度 ±wrapDx 环绕副本），2048×1024 三类合计约 22 ms、4096×2048 约 22 ms，替代 Canvas2D 大面积路径填充（首屏 15.5 s → 毫秒级）；矢量点判定（`surfaceType`）仍用于探针/光标读数。

2D 地图分层：
- 低倍用 2048×1024 世界高程缓存 `buildElevationWorld`（两遍：先 `elevationWorldFast` 采样高程到 `Int16Array`，再查表设色 + 山体阴影；湖/冰面单独设色，海洋近侧夹紧；扫描线掩膜 16 ms，整幅约 60 ms，生成一次永久缓存）；
- `cam.zoom ≥ 8.2` 时叠加视口高程补丁：`EarthMap.startPatchJob(baseKey,q)` 同步建掩膜与缓冲，`stepPatch(budgetMs=7)` 每帧推进至多 7 ms——阶段 0 逐行采样高程（陆 `landElevation+landFineDetail`、海 `oceanDepth+seafloorDetail`、冰 ×0.28、湖与浮冰架 0），阶段 1 逐行设色（3×3 坡度光照、`elevationColorLUT`、裸岩、雪线、阴阳坡 ±420 m 积雪差异、极地、冰川覆盖、浮冰架）；完成后 `putImageData` 到备用画布、交换 `_elevPatch/_patchAlt`、写 `_elevMeta{key,baseKey,q,lon,lat,zoom,scale,pw,ph,ms}` 并置 `_patchDirty`，窗口仅在下一帧重绘一次；draft 0.35 档（约 63 万像素）先出图，静止后按 full 档（上限约 180 万像素）升级；
- 冰川/冰盖由 `ice` 掩膜驱动（`rasterTypes` 类型 3/4）：高纬冰盖与极高海拔按坡度做冷蓝—暖白双向光照，冰川末端与陡崖露出裸岩，避免纯白平涂；
- 昼夜晨昏线缓存 1024×512（0.35°/px），`solarState(jd)` 按儒略日缓存太阳下点与赤纬，叠加高斯暮光暖橙带；夜面城市按 12000 城人口对数加权绘制暖色光斑，`project()` 对经度差归一化到 ±180°；`buildDayNightWorld` 重建节流 120 ms；
- 全部图层数据无外部图片素材，均由内嵌矢量/高程数据在运行期由 Canvas 2D 生成。

### 3.9 地球矢量地图

等距圆柱投影，支持平移/缩放/飞行插值（quintic 缓动 + 跨大缩放拉远弧线）。地物数据为 Natural Earth 1:10m 矢量（海岸线、湖泊、河流、冰川、建成区、公路）与内嵌城市/地名；按缩放自适应线宽、抽稀与透明度；经度按 ±360° 环绕绘制并归一化经度差；光标处约 15 Hz 探针给出海拔/海拔类型与经纬度读数；标注与城市随缩放自适应显示。

### 3.10 部署

`.github/workflows/deploy.yml`：push 到 `main`/`master` 或手动 `workflow_dispatch` → `npm ci && npm run build` → `actions/upload-pages-artifact` + `actions/deploy-pages`。Vite `base: './'` 使产物可部署于任意子路径（Pages 地址 `https://ntars.github.io/skyspan/`）。

## 4. 数据边界

| 精度类型 | 实现方式 | 真实性 |
| --- | --- | --- |
| 行星位置 | JPL 近似历表 | 真实（arcsec 级） |
| 行星位置（可选） | DE440 | 真实（米级） |
| 行星/卫星物理参数 | NASA Fact Sheet / 公开资料 | 真实 |
| 亮星位置与星等 | Hipparcos / YBSC（内嵌星表） | 真实 |
| 矮行星/小行星/彗星轨道 | JPL SBDB 近似根数 | 近似（可视化用） |
| 地球海岸线/湖泊/河流/冰川/建成区/公路 | Natural Earth 1:10m（内嵌，0.001°≈111 m 量化） | 真实（约百米级矢量） |
| 陆地/湖泊/冰川类型判定 | 1:10m 矢量多边形 evenodd 精确判定 + 1° 网格索引 | 真实（与矢量边界一致） |
| 地表海拔/水深 | 0.1°×0.1° 格网 3600×1800（Mapzen/AWS Terrain Tiles v1.1 重采样，|lat|>85° ETOPO1 补齐；双三次插值 + 0.1° 邻域起伏驱动细节 + 高倍米级微起伏） | 真实格网测量值（≈11 km 分辨率，5 m 量化）+ 视觉细节 |
| 高倍地形光照/雪线/冰川 | 按真实坡度与海拔的解析光照与设色（draft/full 两档分帧补丁） | 视觉真实 |
| 地球定向/晨昏线/视太阳时 | IAU 2006 岁差 + IAU 2000B 章动 + IAU 2006 ERA 真恒星时 + IERS EOP 20 C04 UT1−UTC；`earthQuat(jd)` 四元数链 + 太阳下点 | 真实时刻（<1 mas 定向，星下点自洽 1e-9） |
| 地球自转/夜灯 | 同一定向链 + 太阳下点；12000 城人口对数加权 | 真实时刻 |
| 月球位置/自转/月相 | astronomy-engine（ELP 级）+ IAU WGCCRE 2015 自转/天平动（E1–E13）+ 真实日-月-地几何照亮比例 | 真实 |
| 其他天体表面 | 程序化噪声着色器 | 视觉真实，非地理真实 |

## 5. 离线策略

Service Worker（`public/sw.js`，缓存名 `skyspan-v2`）：导航请求网络优先（保证发版后立即更新，离线回退缓存）；同源静态资源缓存优先 + 后台刷新（stale-while-revalidate）。全部数据内嵌于 JS，无网络 API 调用，首次加载后可完全离线运行。
