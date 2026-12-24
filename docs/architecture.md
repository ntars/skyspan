# 架构说明

## 1. 系统定位

纯前端 Web PWA。所有视觉元素由代码实时生成，零外部图片/贴图/字体/模型素材。数值数据随应用本地提供：JPL 轨道根数、亮星星表、海岸线经纬度、IERS EOP UT1−UTC 以 JS 常量内嵌（属代码数据）；0.1° 全球高程/水深格网以独立二进制文件 `public/data/elevation.bin`（6.93 MB，zigzag-delta varint，5 m 量化）提供，由 Worker 异步解码后注入 `terrain`。二进制数据同样不是视觉素材，仓库内无位图/模型文件。

## 2. 分层

```
src/
├── main.js                 入口：先 await loadElevation() 再动态 import('./core/App.js')，启动层报错与淡出
├── core/
│   ├── App.js              主控制器：跨尺度导航、转场、时间（跳转/步进/倒放）、交互、键盘、深链/分享、自适应分辨率、图层调度
│   ├── astro.js            儒略日、开普勒方程、JPL 近似轨道、坐标变换（Three.js Y-up）、GAST/太阳下点
│   ├── orientation.js      IAU 2006 岁差 + IAU 2000B 章动 + IAU 2006 ERA + UT1−UTC：earthQuat(jd) 四元数定向（按 jd 缓存）
│   ├── ephemeris.js        星历接口：JPL 近似（默认）+ DE440 适配器（可选）
│   ├── elevationLoader.js  fetch elevation.bin → Worker 解码（20 s 超时）→ 失败回退主线程 decodeElevBytes → setElevGrid
│   ├── elevationWorker.js  高程解码 Worker（零拷贝转移 Int16Array 到主线程）
│   └── terrain.js          真实高程（0.1° 格网 + 双三次插值 + 多尺度细节/米级微起伏 + 分帧起伏场 primeRelief）与分层设色/快速世界采样
├── data/
│   ├── constants.js        物理常量与尺度定义
│   ├── bodies.js           太阳/行星/矮行星/命名小行星/彗星/卫星数据（含物理参数与简介）
│   ├── stars.js            真实亮星星表（J2000 赤经赤纬、星等、颜色）
│   ├── coastlines.js       Natural Earth 1:10m 海岸线/湖泊/河流/冰川/建成区/公路（内嵌压缩）+ 城市/地名数据
│   ├── elevation.js        高程格网常量 + decodeElevBytes()（zigzag-delta varint → Int16Array 米）
│   ├── eop.js              IERS EOP 20 C04 逐日 UT1−UTC（1962–2026，0.1 ms Float32）
│   └── layers.js           图层定义与状态管理（默认精简）
├── render/
│   ├── SolarScene.js       Three.js 场景：天体、环、轨道、卫星、星空、小行星带、彗尾；相机相对渲染（setSceneShift）；setRenderScale 自适应像素比
│   ├── EarthDetail.js      近地球面细节：球面网格补丁（≤192 段/轴）+ 固定 2048×2048 离屏纹理窗口（地球始终为球体）；时刻变化时限频重绘
│   ├── EarthMap.js         Canvas 2D 地表矢量纹理源（海岸线/湖泊/河流/冰川/建成区/公路/海拔补丁/三层昼夜过渡/夜灯/云层/探针）
│   ├── patchCore.js        视口高程补丁纯计算模块（阶段 0 采高程、阶段 1 设色；可被主线程或 Worker 复用）
│   ├── patchWorker.js      高程补丁 Worker（自取 elevation.bin + 解码 + OffscreenCanvas → ImageBitmap 转移回主线程）
│   ├── raster.js           纯 JS 扫描线（AET）evenodd 多边形光栅化（支持洞与经度 ±360° 环绕）
│   └── earthTexture.js     代码生成地球 3D 等距圆柱纹理（扫描线掩膜 + 可分离重采样）
├── shaders/
│   ├── noise.glsl.js       Simplex 噪声 + fbm + ridged
│   └── planet.glsl.js      行星/太阳/日冕/行星环/星空/彗尾/云层着色器（按 uId 分天体面貌）
└── ui/
    ├── UI.js               顶部栏、搜索、HUD、信息卡、时间轴、时间跳转弹层、图层抽屉、更新条
    └── style.css           含安全区（safe-area-inset）、响应式断点 1680/1400/1240/1024/900
public/
├── data/elevation.bin      0.1° 全球高程/水深格网（3600×1800，5 m 量化，-10635~7000 m）
├── sw.js                   Service Worker 模板：'__BUILD_HASH__' 与 ['__PRECACHE_LIST__'] 由构建插件注入
└── manifest / icons        PWA 清单与 SVG 图标
tests/
├── unit/                   node --test：高程解码、真实高程样本、儒略日/开普勒、太阳下点、地球定向四元数
└── e2e/                    CDP 无头浏览器场景（布局、昼夜、时间/分享交互、地表键盘、移动端、多天体外貌）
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
- 纹理窗口是持久化的：绘制在固定 2048×2048 离屏 Canvas 上，平移时复用不重绘；仅当视口足迹越出窗口、分辨率比失配（交互中 0.66–1.5、静止 0.88–1.5；触及 2048 上限时以 `kCap` 判定并按 `kCap/kScr×0.78` 降档）或地表图层/时刻变化时重建，节流 42 ms；分辨率档位按 1.2 次幂量化；时刻变化（播放/倒放/拖动时间轴）时限频（150 ms）调用 `earth.render()` 刷新贴图；
- 球面姿态由 `earthQuat(jd)` 单一四元数链驱动：`EarthDetail.place(quat, earthPos)`、`spinDir(v, quat)`、`earthFrame(lon, lat, quat)` 均使用地固→世界四元数，`surf.lon` 即真实地理经度；
- 近地时基础球与基础云层隐藏，由球面纹理统一表现；场景经 `setSceneShift(-camPos)` 平移到相机原点，近平面 `max(0.12, alt×0.004)`、远平面为地平线距离 3 倍；
- 交互：滚轮 / ±键对 `surf.zoomTarget` 做对数空间指数趋近（光标锚定）；拖拽平移带松手惯性；右键 / Shift 拖拽调整 `tilt`/`heading`；地表模式下方向键 / WASD 平移（460 px/s）、Q/E 调整倾斜（±0.75/s）；双击以光标为锚点放大 2.4×；探针约 15 Hz 解析求交并报出真实海拔与经纬度；缩放到 `EXIT_ZOOM` 以下或 `ESC`/「返回太空」时 `exitSurface()` 退出并按星下点对齐轨道相机。

### 3.4 行星位置、时间与深链

- 默认：JPL Approximate Elements（Standish, 1800–2050），每儒略世纪线性外推根数，牛顿迭代解开普勒方程，精度约 arcsec 级；
- 矮行星/小行星/彗星：公开轨道根数 + 由周期换算的 `dL`（度/儒略世纪），随时间真实运动；
- 可选：DE440 SPK Type 2 二进制历表（`SPKReader` 切比雪夫插值），文件由用户自行提供；
- 时间轴范围 2000–2100（JD 2451545–2488070），六档流速；行星自转按 `rotationAngle(body, jd)` 计算；`dateFromJD` 四舍五入到整秒，避免 08:30:00 显示成 08:29:59；
- 时间交互：`jumpToDate(v)` 把 datetime-local 按 UTC 解释并夹在 J2000–MAX_JD（越界提示并拒绝）、`stepDays(±1)`、`setReverse(on)` 倒放（播放时 `jd += (reverse?-speed:speed)*dt/86400`，越界回卷）；`J` 或点击日期按钮打开 `#tl-pop`；
- 分享与深链：`buildShareURL()` 写入 `t`（UTC 整秒）、`focus/dist/yaw/pitch/view` 或 `view=surface&lon&lat&zoom&tilt&heading`；`applyDeepLink(params)` 在启动时还原（地表直落目标点，跳过飞行过渡）并支持 `on/off/elevation` 图层参数；`shareView()` 复制到剪贴板并 `history.replaceState`；
- 地球定向：`src/core/orientation.js` 以 astronomy-engine 的 `Rotation_EQD_EQJ` 合成 J2000 赤道→真赤道岁差/章动（IAU 2006/2000B），再绕 Y 轴施加 `gastRad(jd)`；`gastRad = SiderealTime(date)×15° + dut1×ω`，`dut1At(jd)` 对 `src/data/eop.js` 的 IERS EOP 20 C04 逐日表（1962–2026，0.1 ms）线性插值（表外取端点）；
- 太阳下点：`subsolarPoint(jd)` 先经 `Rotation_EQJ_EQD` 回到真赤道，再经 `earthQuatInv` 归算地固经纬度，保证晨昏线、视太阳时与 3D 地球姿态严格一致。

### 3.5 程序化着色与纹理

- **太阳**（uId=0）：3D Simplex fbm 米粒组织 + 活动区亮斑 + 黑子半影/本影 + 临边昏暗；外层叠加两层菲涅尔日冕光晕；
- **地球**（uId=3）：3D 球体采样等距圆柱纹理（`earthTexture.js`），着色器内置白昼受光 + 海面镜面高光/菲涅尔 + 暮光带 + 夜面城市灯光自发光 + 大气边缘散射；独立云层按白昼/晨昏/夜间三态改变色调；
- **火星**（uId=4）：铁锈/赭色地表、玄武岩暗区、水手谷尺度条带、极冠（含南极干冰/水冰冠与细节噪声扰动）；
- **木星**（uId=5）：奶油-赭石纬向条带 + 湍流 + 极区灰蓝雾霾 + 椭圆大红斑涡旋；**土星**（uId=6）：金赭条带 + 北极六边形；
- **天王星**（uId=7）：淡青均质 + 极淡条带；**海王星**（uId=8）：深蓝 + 大暗斑 + 甲烷卷云；
- **岩石/卫星**（uId=1/2/9 等）：ridged 撞击坑 + 月海/辐射纹；**月球自转/天平动**：`rotation.js moonIAU(d,T)` 按 IAU WGCCRE 2015（E1–E13）并含 ±8° 天平动；
- **行星环**（`RING_FRAG`）：uKind=1 为土星 C/B/A 环、卡西尼缝、恩克缝与 F 环；uKind=0 为天王星环；按 `uSunPos/uPlanetPos/uPlanetR` 计算行星本影压暗；
- **星空**：真实亮星（逐点大小/颜色）+ 程序化暗星 + 银河带；点精灵加法混合，`transparent:false` 使其归入不透明队列并以 `renderOrder=-10` 最先绘制、`depthWrite/depthTest:false`，随后天体的不透明片元覆盖星空，星点不会叠在行星表面；
- **渲染分辨率自适应**：`App.loop` 维护帧时间 EMA `_ftAvg`，每 70 帧若 >32 ms 则 `_renderScale *= 0.84`（下限 0.6），<15 ms 连续 3 次 ×1.12（上限 1），经 `SolarScene.setRenderScale(k)` 设置像素比并重设尺寸。

### 3.6 卫星与天体标注

- 卫星为场景根级对象，每帧按母星位置 + 倾角修正的圆轨道偏移定位，互不继承母星缩放；卫星轨道线可由独立图层开关控制；
- 标签在屏幕空间按优先级（太阳→行星→矮行星→小行星→彗星→卫星）做防重叠筛选，焦点天体始终保留；标签可点击聚焦；`Enter` 在轨道模式调用 `focusCenter()` 聚焦画面中心 120 px 内最近可见天体。

### 3.7 图层筛选

`LayerManager`（`src/data/layers.js`）集中管理 28 个可见性开关，分三组：宇宙场景、地球地表、界面元素。默认隐藏卫星、命名小行星、彗星、小行星带、柯伊伯带、城市、地名、海拔；`onLayerChange()` 将状态分发到场景对象、地球细节渲染器与 UI。

### 3.8 海拔、昼夜与云层图层

`terrain.js` 以 0.1°×0.1° 全球高程格网（3600×1800，格心 `lat=-89.95+i·0.1, lon=-179.95+j·0.1`，5 m 量化，范围 -10635～7000 m，Mapzen/AWS Terrain Tiles v1.1 z6 terrarium 重采样、|lat|>85° 由 ETOPO1 补齐）为底；格网由 `loadElevation()` 异步注入，未注入时 `grid()` 抛出明确错误：

- 基础读取：`elevationAt` Catmull-Rom 双三次插值；`elevationWorldFast(lon,lat,type)` 双线性 + `fbmFast` 快速细节，供世界缓存与低倍补丁使用；
- 高倍细节：`landFineDetail` 追加米级微起伏（振幅 2–6 m、波长每级 ÷3.2，仅当波长 ≥5 屏幕像素时启用）；`seafloorDetail` 深海丘陵；
- 局部起伏场 `roughGrid` 分帧构建 `primeRelief(budgetMs=2)`，未完成时 `localRelief` 回退按点现算 3×3 高差；
- 类型判定：`rasterTypes`（`src/render/raster.js`）把 Natural Earth 1:10m 陆/湖/冰多边形按线性投影扫描线 evenodd 光栅化到任意尺寸栅格（活动边表 AET、按起始行分桶，支持洞与经度环绕副本）；矢量点判定（`surfaceType`）仍用于探针/光标读数；
- 低倍用 2048×1024 世界高程缓存 `buildElevationWorld`（两遍：采样高程到 `Int16Array` → 查表设色 + 山体阴影；约 60 ms，生成一次永久缓存）；
- `cam.zoom ≥ 8.2` 时叠加视口高程补丁（像素上限 `PATCH_MAX_PX=1.8e6`）：
  - 主路径 `EarthMap.startWorkerJob()`：`new Worker(patchWorker.js)` 自行 fetch `elevation.bin` 并解码一次，收到 `{lon,lat,zoom,pxPerRad,w,h,q}` 后调用 `patchCore.createPatchJob/stepPatchJob`，经 OffscreenCanvas `putImageData` 后 `transferToImageBitmap()` 返回 `ImageBitmap`；主线程在 `_onWorkerMsg` 中关闭旧 bitmap、置 `_elevPatch` 与 `_elevMeta` 并标记 `_patchDirty`；过期 id（与当前 baseKey 不符）直接丢弃；Worker 出错则 `_workerBroken=true` 回退；
  - 回退路径 `startPatchJob/stepPatch(7)` 主线程每帧至多推进 7 ms，完成后 `putImageData` 到备用画布 `_patchAlt` 并交换；
  - 补丁两阶段：阶段 0 逐行采样（陆 `landElevation+landFineDetail`、海 `oceanDepth+seafloorDetail`、冰 ×0.28、湖/浮冰架 0）；阶段 1 设色（`elevationColorLUT` 海拔色、西北照明 + 曲率遮蔽 shade 0.5–1.42、坡度裸岩 0.58–1.6、雪线 `5500 − (|lat|−25)×110` 并按坡向阴阳坡加减、积雪随光照暖白/冷蓝、冰川冰盖按纬度/高程露岩 + 蓝冰裂隙、浮冰架蓝灰陡坎、内陆湖 (51,131,202)）；draft 0.35 档先出图，静止后 full 档升级；
- 昼夜晨昏线（`EarthMap.buildDayNightWorld`，1024×512 = 0.35°/px，节流 120 ms，jd 变化 <0.005 天复用缓存）：按太阳高度角余弦 cosZ 叠加三层高斯过渡——暖橙暮光带（cosZ≈-0.045±0.062 → 255,92,42）、蓝调时刻（≈-0.135±0.070 → 44,74,136）、深夜海军蓝（4,10,27），alpha 上限 0.90；`drawNightLights` 按 12000 城人口对数加权绘制暖色光斑（低倍光晕、高倍收敛为点状），仅夜侧显示；
- 道路/建成区在晨昏遮罩之后绘制：夜面按自发光色呈现金色路网与城市，昼面呈自然色；
- 云层 `buildCloudWorld` 为世界空间缓存图，随缩放淡出（zoom ≥ 8 停用）。

### 3.9 地球矢量地图

等距圆柱投影，支持平移/缩放/飞行插值（quintic 缓动 + 大缩放拉远弧线）。地物数据为 Natural Earth 1:10m 矢量与内嵌城市/地名；按缩放自适应线宽、抽稀与透明度；经度按 ±360° 环绕绘制并归一化经度差；标注与城市随缩放自适应显示。

### 3.10 构建与部署

- Vite 构建：`main.js` 先 `await loadElevation()` 再 `import('./core/App.js')`，形成「入口 4.6 kB + App/terrain/patchWorker 按需分块 + three」产物；`vite.config.js` 的 `pwaVersionPlugin` 在 `closeBundle` 按产物 `rel:size` 计算 sha1 前 10 位，注入 `dist/sw.js` 的缓存名 `skyspan-<hash>` 与 14 项预缓存清单；`chunkSizeWarningLimit: 4000`；
- PWA（`public/sw.js`）：install 时后台预缓存 SHELL + 清单（仅 `response.type==='basic'` 同源响应）；activate 清理旧的 `skyspan-*`/`skyspan-v2` 缓存；页面 `setupPWA()` 监听 `updatefound`/`controllerchange`/`visibilitychange`（>30 min），通过 `postMessage('SKIP_WAITING')` 切换并显示 `#update-bar`「发现新版本 · 立即刷新」；
- `.github/workflows/deploy.yml`：push 到 `main`/`master` 或手动触发 → `npm ci && npm run build` → `upload-pages-artifact` + `deploy-pages`；`base: './'` 支持任意子路径。

## 4. 数据边界

| 精度类型 | 实现方式 | 真实性 |
| --- | --- | --- |
| 行星位置 | JPL 近似历表 | 真实（arcsec 级） |
| 行星位置（可选） | DE440 | 真实（米级） |
| 行星/卫星物理参数 | NASA Fact Sheet / 公开资料 | 真实 |
| 亮星位置与星等 | Hipparcos / YBSC（内嵌星表） | 真实 |
| 矮行星/小行星/彗星轨道 | JPL SBDB 近似根数 | 近似（可视化用） |
| 地球海岸线/湖泊/河流/冰川/建成区/公路 | Natural Earth 1:10m（内嵌，0.001°≈111 m 量化） | 真实（约百米级矢量） |
| 地表海拔/水深 | 0.1°×0.1° 格网 3600×1800（Mapzen/AWS Terrain Tiles v1.1 重采样；双三次插值 + 细节） | 真实格网测量值（≈11 km 分辨率，5 m 量化）+ 视觉细节 |
| 高倍地形光照/雪线/冰川 | 按真实坡度/海拔/坡向的设色（Worker 补丁 draft/full 两档） | 视觉真实 |
| 地球定向/晨昏线/视太阳时 | IAU 2006 岁差 + IAU 2000B 章动 + IAU 2006 ERA 真恒星时 + IERS EOP 20 C04 UT1−UTC；`earthQuat(jd)` + 太阳下点 | 真实时刻（<1 mas 定向） |
| 地球自转/夜灯 | 同一定向链 + 太阳下点；12000 城人口对数加权 | 真实时刻 |
| 月球位置/自转/月相 | astronomy-engine（ELP 级）+ IAU WGCCRE 2015 自转/天平动（E1–E13） | 真实 |
| 其他天体表面 | 程序化噪声着色器（按天体分 uId 面貌） | 视觉真实，非地理真实 |

## 5. 离线策略

Service Worker（`public/sw.js`，缓存名随构建哈希变化 `skyspan-<hash>`）：安装时预缓存入口、各 JS/CSS 分块、`data/elevation.bin`、图标与清单；导航请求网络优先（发版后立即拿到新 HTML，离线回退缓存）；同源静态资源缓存优先并后台刷新（stale-while-revalidate）。`data/elevation.bin` 与全部代码随预缓存提供，无第三方运行时请求，首次加载后完全离线可运行。

## 6. 测试

- `npm test`：`tests/unit/core.test.mjs`（node --test）——高程 varint 解码、真实 `elevation.bin` 完整解码与样本核对、儒略日/开普勒、至点/分点太阳下点、`earthQuat` 单位性/恒星日复原/GAST 速率；
- `npm run test:e2e`：`tests/e2e/run.mjs` 启动（或复用）`vite preview` 与无头 Chrome，经 CDP 顺序执行 `tests/e2e/scenarios/*.json`，任何断言失败、页面异常或 console error/warning 都判失败；场景覆盖 1280 桌面顶部栏防重叠、昼夜太阳下点与读数、时间弹层/跳转/越界/步进/倒放/分享、地表深链/信息卡/键盘平移/倾斜/分享、390 移动端布局与弹层、多天体着色器编译与聚焦；截图输出到 `tests/e2e/out/`（已忽略提交）。
