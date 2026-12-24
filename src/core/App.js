// 主控制器：跨尺度连续缩放、地球近地球面细节（始终为球体）、时间系统、交互
import * as THREE from 'three';
import { SolarScene } from '../render/SolarScene.js';
import { EarthDetail, EARTH_R, SHELL, earthFrame, dirEarth } from '../render/EarthDetail.js';
import { UI } from '../ui/UI.js';
import { AU, J2000, OBLIQUITY } from '../data/constants.js';
import { BODY_BY_ID, MOONS } from '../data/bodies.js';
import { LAYERS, LayerManager } from '../data/layers.js';
import { CITIES } from '../data/coastlines.js';
import { julianDate, subsolarPoint, norm2pi } from './astro.js';
import { earthQuat, earthQuatInv } from './orientation.js';
import { helioPositionOf } from './ephemeris.js';
import { elevationAt, elevationLabel, primeRelief } from './terrain.js';

const Y_AXIS = new THREE.Vector3(0, 1, 0);
// 影响地球二维贴图内容的地表图层：仅这些图层切换时才需重建球面细节窗口
const EARTH_LAYER_IDS = new Set(['coast', 'rivers', 'ice', 'roads', 'urban', 'graticule', 'elevation', 'dayNight', 'cities', 'places', 'clouds']);

const MAX_JD = J2000 + 36525;      // 2100-01-01
const REDUCE_MOTION = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const LEVELS = {
  solar:   { name:'太阳系', distance: 2.2e13, focus:'sun' },
  outer:   { name:'外行星', distance: 1.2e13, focus:'sun' },
  inner:   { name:'内行星', distance: 7.5e11, focus:'sun' },
  earth:   { name:'地球近景', distance: 2.2e7, focus:'earth' }
};
const GLOBE_K = 2.32e7;            // 近地球面相机高度映射：alt(m) = GLOBE_K / zoom（zoom 2.4 ≈ 地月距离视角下地球填满屏幕）
const ENTER_DIST = 1.55e7;         // 聚焦地球后低于此距离进入近地球面视图（alt ≈ 9.1e6 m）
const ZOOM_MIN = 2.3;              // 近地视图最小 zoom（低于 2.4 自动退回轨道视角）
const ZOOM_MAX = 220000;           // 近地视图最大 zoom（≈ 105 m 高度，约 0.1 m/px）
const EXIT_ZOOM = 2.4;
const DEG = Math.PI / 180;

function fmtDistance(m) {
  if (m >= 0.05 * AU) return `${(m / AU).toFixed(m > 10 * AU ? 0 : 2)} AU`;
  const km = m / 1000;
  if (km >= 1e8) return `${(km / 1e8).toFixed(2)} 亿 km`;
  if (km >= 1e4) return `${(km / 1e4).toFixed(1)} 万 km`;
  if (km >= 1) return `${km.toFixed(km >= 100 ? 0 : 1)} km`;
  return `${m.toFixed(0)} m`;
}

export class App {
  constructor() {
    this.sceneCanvas = document.getElementById('scene');

    this.layers = new LayerManager((id, on) => this.onLayerChange(id, on));
    this.solar = new SolarScene(this.sceneCanvas);
    // 地球近地细节：EarthMap 渲染到离屏 Canvas 作为球面纹理，始终以球体呈现
    this._nadTmp = new THREE.Vector3();
    this.detail = new EarthDetail(this.layers);
    this.solar.scene.add(this.detail.group);
    this.earth = this.detail.earth;

    // 相机：目标点 + 距离（米）+ 轨道角；distTarget 用于滚轮/按键缩放惯性平滑
    this.cam = { target: new THREE.Vector3(0, 0, 0), distance: LEVELS.solar.distance, yaw: 0.55, pitch: 0.45, distTarget: null };
    this.camTrace = null;     // 3D 平滑飞行动画状态
    this.focusId = 'sun';
    this.jd = julianDate(new Date());
    this.playing = false;
    this.speed = 86400;       // 默认 1 天/秒
    this.earthBlend = 0;      // 近地目标状态：0=轨道 1=近地球面（两者都是球体）
    this.surfBlend = 0;       // 连续过渡系数：随时间向 earthBlend 缓动，驱动相机/基础球/云层/补丁的连续淡入淡出
    // 近地相机状态（经纬/缩放/倾角/方位/飞行）；zoomTarget/anchor 用于平滑缩放并锚定光标
    this.surf = { lon: 108, lat: 30, zoom: 2.8, zoomTarget: null, anchorX: null, anchorY: null, tilt: 0, heading: 0, trace: null };
    this.lastTime = performance.now();
    this._renderScale = 1; this._ftAvg = 16; this._adaptN = 0; this._adaptStable = 0;
    this.keys = new Set();
    this.pointer = { down: false, x: 0, y: 0, moved: 0, button: 0, shift: false, id: -1, pointerType: 'mouse', multi: false };
    this.activePointers = new Set();
    this.pointerHoverX = -1e4; this.pointerHoverY = -1e4;
    this.hoverOnCanvas = false;
    this.panVel = { x: 0, y: 0, t: 0 };
    this.probe = null;        // 近地地表光标探针读数
    this.probePin = null;     // 单击钉住的地表探针（屏幕坐标）
    this._pendingCity = null; // 搜索城市/地名：先飞到地球近景再落入目标
    this._hintShown = false;
    this._isTouch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
    this.reduceMotion = REDUCE_MOTION;
    this._probeTimer = 0;
    this._probeDir = new THREE.Vector3();
    this._probeV = new THREE.Vector3();
    this._probeC = new THREE.Vector3();
    this._probeHit = new THREE.Vector3();
    // 复用临时向量
    this._frame = { n: new THREE.Vector3(), east: new THREE.Vector3(), north: new THREE.Vector3() };
    this._gdir = new THREE.Vector3(); this._offset = new THREE.Vector3();
    this._target = new THREE.Vector3(); this._camPos = new THREE.Vector3(); this._look = new THREE.Vector3();
    this._earthPos = new THREE.Vector3(); this._tmpPos = new THREE.Vector3();
    // 过渡插值用：轨道/近地两套相机位姿
    this._p1 = new THREE.Vector3(); this._d1 = new THREE.Vector3(); this._u1 = new THREE.Vector3();
    this._p2 = new THREE.Vector3(); this._d2 = new THREE.Vector3(); this._u2 = new THREE.Vector3();
    this._n1 = 1; this._f1 = 1; this._n2 = 1; this._f2 = 1;
    this._lv = new THREE.Vector3(); this._ltmp = new THREE.Vector3();
    this._hudSolarJd = NaN; this._hudSolar = null;

    this.ui = new UI({
      onLevel: (k) => this.gotoLevel(k),
      onTimeScrub: (v) => this.scrubTime(v),
      onPlay: (on) => this.setPlaying(on),
      onSpeed: (s) => { this.speed = s; },
      onSearch: (item) => this.searchTo(item),
      onLayer: (id, on) => this.layers.set(id, on),
      onLayersPreset: (mode) => this.applyLayerPreset(mode),
      onExitSurface: () => this.exitSurface(),
      onLabelClick: (id) => this.focus(id),
      onNow: () => this.jumpToNow(),
      onShare: () => this.shareView(),
      onTimeJump: (v) => this.jumpToDate(v),
      onStepDays: (d) => this.stepDays(d),
      onReverse: (on) => this.setReverse(on)
    });
    this.ui.setSpeedActive(this.speed);
    this.ui.setPlaying(false);
    this.applyAllLayers();

    this.bindInput();
    this.resize();
    window.addEventListener('resize', () => this.resize());

    this.updateCamera();
    this.solar.update(this.jd, this.solar.camera.position);
    this.ui.setInfo(BODY_BY_ID.sun);
    this.ui.setActiveLevel('solar');
    requestAnimationFrame(() => this.loop());
    this.ui.toast('已就绪 · 滚轮缩放，点击天体或标签聚焦');

    // 深链接：?view=surface&lon&lat&zoom&tilt&heading&city&t=ISO  /  ?view=solar|outer|inner|earth&focus=&dist=&yaw=&pitch=  /  ?t=ISO
    this.applyDeepLink(new URLSearchParams(location.search));
  }

  /** 解析并应用深链 / 分享链接（时间、图层、视角、聚焦） */
  applyDeepLink(params) {
    const num = (k) => {
      const v = params.get(k);
      return v != null && v !== '' && isFinite(+v) ? +v : null;
    };
    const t = params.get('t'), jdP = num('jd');
    if (t) {
      const d = new Date(t);
      if (!isNaN(d.getTime())) this.jd = Math.max(J2000, Math.min(MAX_JD, julianDate(d)));
    } else if (jdP != null) this.jd = Math.max(J2000, Math.min(MAX_JD, jdP));

    // 图层优先于视图应用（地表视图依赖图层状态）
    const view = params.get('view');
    if (view === 'surface' && params.get('elevation') === '1') this.layers.set('elevation', true);
    for (const id of (params.get('on') || '').split(',').filter(Boolean)) this.layers.set(id, true);
    for (const id of (params.get('off') || '').split(',').filter(Boolean)) this.layers.set(id, false);
    if (params.get('elevation') === '1') this.layers.set('elevation', true);

    if (view === 'surface') {
      const city = params.get('city') ? CITIES.find(x => x.name === params.get('city')) : null;
      const lon = num('lon') ?? (city ? city.lon : 108);
      const lat = num('lat') ?? (city ? city.lat : 30);
      const zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, num('zoom') ?? 20));
      this.enterSurface(lon, lat, zoom);
      // 深链直达：跳过开场飞行过渡，直接落在目标点上空（便于分享/刷新后立即看到目标）
      this.surf.trace = null; this.surf.zoomTarget = null;
      this.surf.lon = ((lon + 540) % 360) - 180; this.surf.lat = Math.max(-85, Math.min(85, lat)); this.surf.zoom = zoom;
      this.surf.tilt = Math.max(0, Math.min(1.2, num('tilt') ?? 0));
      this.surf.heading = num('heading') ?? 0;
      this.surfBlend = 1;
      this.detail.invalidate();
      return;
    }
    if (view && LEVELS[view]) this.gotoLevel(view);
    if (params.get('focus')) this.focus(params.get('focus'));
    // 轨道视角精确还原（分享链接）：距离/方位/俯仰
    const dist = num('dist'), yaw = num('yaw'), pitch = num('pitch');
    if (dist != null && dist > 0) {
      const fid = params.get('focus') || this.focusId;
      const rec = this.solar.bodies.get(fid);
      if (rec) {
        if (this.earthBlend > 0.5) this.exitSurface();
        this._pendingCity = null;
        this.focusId = fid;
        this.camTrace = null; this.cam.distTarget = null;
        const min = this.zoomLimits().min;
        this.cam.target.copy(rec.root.position);
        this.cam.distance = Math.max(min, Math.min(1.2e14, dist));
        if (yaw != null) this.cam.yaw = yaw;
        if (pitch != null) this.cam.pitch = Math.max(-1.45, Math.min(1.45, pitch));
        this.ui.setInfo(BODY_BY_ID[fid] || rec.body);
        this.solar.setFocus(fid);
      }
    }
  }

  /** 当前视角分享链接：包含时刻、视图/层级、相机或地表参数（复现同一画面） */
  buildShareURL() {
    const p = new URLSearchParams();
    // 四舍五入到整秒再截断，避免浮点误差把 04:00:00 写成 03:59:59
    p.set('t', new Date(Math.round((this.jd - 2440587.5) * 86400000)).toISOString().slice(0, 19) + 'Z');
    if (this.earthBlend > 0.5) {
      const c = this.surf;
      p.set('view', 'surface');
      p.set('lon', (((c.lon + 540) % 360) - 180).toFixed(4));
      p.set('lat', c.lat.toFixed(4));
      p.set('zoom', c.zoom.toFixed(2));
      if (c.tilt > 0.005) p.set('tilt', c.tilt.toFixed(3));
      if (Math.abs(c.heading) > 0.005) p.set('heading', c.heading.toFixed(3));
    } else {
      const logD = Math.log10(this.cam.distance);
      const lvl = logD >= 13.2 ? 'solar' : logD >= 12.0 ? 'outer' : logD >= 10.5 ? 'inner' : null;
      // 总是写入精确相机参数（比层级更准确；focus 保证目标）
      p.set('focus', this.focusId);
      p.set('dist', this.cam.distance.toExponential(5));
      p.set('yaw', this.cam.yaw.toFixed(4));
      p.set('pitch', this.cam.pitch.toFixed(4));
      if (lvl) p.set('view', lvl);
    }
    return `${location.origin}${location.pathname}?${p.toString()}`;
  }

  shareView() {
    const url = this.buildShareURL();
    if (url.length > 1900) {
      this.ui.toast('链接过长，已改为复制核心信息？');
      return url;
    }
    const done = () => {
      try { history.replaceState(null, '', url); } catch { /* file:// 等 */ }
      this.ui.toast('已复制当前视角链接');
    };
    const fallback = () => {
      try {
        const ta = document.createElement('textarea');
        ta.value = url; ta.style.position = 'fixed'; ta.style.opacity = '0';
        document.body.appendChild(ta); ta.select();
        const ok = document.execCommand('copy');
        ta.remove();
        return ok;
      } catch { return false; }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done, () => { if (fallback()) done(); else this.ui.toast('复制失败 · 请手动复制地址栏'); });
    } else if (fallback()) done();
    else this.ui.toast('复制失败 · 请手动复制地址栏');
    return url;
  }

  /** 跳转到 UTC 日期时间（datetime-local 字符串按 UTC 解释） */
  jumpToDate(v) {
    const str = /Z|[+-]\d\d:?\d\d$/.test(v) ? v : `${v}Z`;
    const d = new Date(str);
    if (isNaN(d.getTime())) { this.ui.toast('无效的日期时间'); return false; }
    const jd = julianDate(d);
    if (jd < J2000 || jd > MAX_JD) { this.ui.toast('时间范围：2000-01-01 至 2100-01-01 UTC'); return false; }
    this.jd = jd;
    this.ui.closeTimePop();
    this.ui.toast(`已跳转：${v.replace('T', ' ')} UTC`);
    return true;
  }

  stepDays(days) {
    this.jd = Math.max(J2000, Math.min(MAX_JD, this.jd + days));
    this.ui.toast(days > 0 ? '时间 +1 天' : '时间 −1 天');
  }

  setReverse(on) {
    this.reverse = !!on;
    this.ui.setReverse(!!on);
    if (on && !this.playing) this.setPlaying(true);
    this.ui.toast(on ? '时间倒放' : '时间正放');
  }

  resize() {
    const w = innerWidth, h = innerHeight;
    this.solar.resize(w, h);
    this.detail.invalidate();
  }

  // ---------- 图层 ----------
  applyAllLayers() {
    for (const l of LAYERS) {
      if (l.id.startsWith('ui')) continue;
      this.onLayerChange(l.id, this.layers.get(l.id));
    }
  }

  applyLayerPreset(mode) {
    if (mode === 'all') this.layers.all(true);
    else this.layers.reset();
    for (const l of LAYERS) this.ui.setLayerChecked(l.id, this.layers.get(l.id));
  }

  updateOrbitVisibility() {
    const orbitsOn = this.layers.get('orbits');
    for (const { line, body } of this.solar.orbitLines) {
      let catOn = true;
      if (body.type === 'minor') catOn = this.layers.get('minor');
      else if (body.type === 'comet') catOn = this.layers.get('comets');
      line.visible = orbitsOn && catOn;
    }
  }

  onLayerChange(id, on) {
    const s = this.solar;
    switch (id) {
      case 'stars':      s.stars.visible = on; break;
      case 'asteroids':  if (s.asteroids) s.asteroids.visible = on; break;
      case 'kuiper':     if (s.kuiper) s.kuiper.visible = on; break;
      case 'orbits':     this.updateOrbitVisibility(); break;
      case 'planets':
      case 'dwarfs':
      case 'minor':
      case 'comets': {
        const type = id === 'planets' ? 'planet' : id === 'dwarfs' ? 'dwarf' : id === 'minor' ? 'minor' : 'comet';
        for (const [, rec] of s.bodies) {
          if (rec.body.type === type) rec.root.visible = on;
        }
        this.updateOrbitVisibility();
        break;
      }
      case 'moons':
        for (const [, rec] of s.bodies) if (rec.isMoon) rec.root.visible = on;
        break;
      case 'moonOrbits':
        for (const { line } of s.moonOrbitLines) line.visible = on && this.layers.get('moons');
        break;
    }
    if (id === 'moons' && !on) {
      for (const { line } of s.moonOrbitLines) line.visible = false;
    }
    if (id.startsWith('ui')) this.ui.setUiVisible(id, on);
    else if (EARTH_LAYER_IDS.has(id)) this.detail.invalidate();
    this.ui.setLayerChecked(id, on);
  }

  // ---------- 输入 ----------
  isCanvasTarget(e) {
    return e.target === this.sceneCanvas || e.target === document.getElementById('app');
  }

  bindInput() {
    const app = document.getElementById('app');

    app.addEventListener('wheel', (e) => {
      // 光标悬停在天体标签上时也允许滚轮缩放（标签仅拦截点击聚焦）
      if (!this.isCanvasTarget(e) && !(e.target && e.target.closest && e.target.closest('.label'))) return;
      e.preventDefault();
      // 归一化不同 deltaMode（行/页滚轮），触控板与鼠标滚轮手感一致
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * innerHeight : e.deltaY;
      const f = Math.exp(Math.max(-320, Math.min(320, dy)) * 0.0012);
      if (this.earthBlend > 0.5) {
        this.zoomGlobe(1 / f, e.clientX, e.clientY);
      } else {
        this.zoom(f);
      }
    }, { passive: false });

    // 双击：地表模式下以光标为锚点平滑放大；轨道模式下聚焦命中天体，未命中则拉近
    app.addEventListener('dblclick', (e) => {
      if (!this.isCanvasTarget(e)) return;
      e.preventDefault();
      if (this.earthBlend > 0.5) {
        this.zoomGlobe(2.4, e.clientX, e.clientY);
      } else if (!this.pickAt(e.clientX, e.clientY)) {
        this.zoom(0.55);
      }
    });

    app.addEventListener('contextmenu', (e) => { if (this.earthBlend > 0.5) e.preventDefault(); });

    app.addEventListener('pointerdown', (e) => {
      if (!this.isCanvasTarget(e)) return;
      this.activePointers.add(e.pointerId);
      if (this.activePointers.size > 1) {
        // 多指手势（双指缩放/倾斜）：取消单指拖拽与点击
        this.pointer.down = false;
        this.pointer.multi = true;
        this.pointer.x = e.clientX; this.pointer.y = e.clientY;
        this.panVel.x = 0; this.panVel.y = 0;
        app.classList.remove('dragging');
        return;
      }
      this.pointer = {
        down: true, x: e.clientX, y: e.clientY, moved: 0, button: e.button, shift: e.shiftKey,
        lastT: performance.now(), pointerType: e.pointerType || 'mouse', id: e.pointerId, multi: false
      };
      this.panVel.x = 0; this.panVel.y = 0; this.panVel.mode = null;
      if (this.earthBlend > 0.5) {
        // 新的按压解除上一次钉点，拖拽/单击后重新决定
        if (this.probePin) { this.probePin = null; this.ui.setProbe(null); }
      }
      app.classList.add('dragging');
      try { app.setPointerCapture(e.pointerId); } catch { /* 合成事件无捕获 */ }
    });

    app.addEventListener('pointermove', (e) => {
      if (this.activePointers.size > 1) return;
      this.pointerHoverX = e.clientX; this.pointerHoverY = e.clientY;
      this.hoverOnCanvas = this.isCanvasTarget(e);
      if (!this.pointer.down || e.pointerId !== this.pointer.id) return;
      const dx = e.clientX - this.pointer.x, dy = e.clientY - this.pointer.y;
      this.pointer.moved += Math.abs(dx) + Math.abs(dy);
      const now = performance.now();
      const dtm = Math.max(1, now - (this.pointer.lastT || now));
      this.pointer.lastT = now;
      this.pointer.x = e.clientX; this.pointer.y = e.clientY;
      // 记录拖拽速度（像素/毫秒）供松手后惯性衰减
      const vx = Math.max(-4, Math.min(4, dx / dtm)), vy = Math.max(-4, Math.min(4, dy / dtm));
      this.panVel.x += (vx - this.panVel.x) * 0.45;
      this.panVel.y += (vy - this.panVel.y) * 0.45;
      this.panVel.t = now;
      if (this.earthBlend > 0.5) {
        if (this.pointer.button === 2 || this.pointer.shift) {
          // 右键 / Shift 拖拽：绕目标点旋转并倾斜视角（可看到球面地平线弧度）
          this.panVel.mode = 'globeRotate';
          this.surf.heading -= dx * 0.004;
          this.surf.tilt = Math.max(0, Math.min(1.2, this.surf.tilt + dy * 0.004));
        } else {
          this.panVel.mode = 'panGlobe';
          this.panGlobe(dx, dy);
        }
      } else {
        this.panVel.mode = 'orbit';
        this.camTrace = null;
        this._pendingCity = null;
        this.cam.distTarget = null;
        this.cam.yaw -= dx * 0.005;
        this.cam.pitch = Math.max(-1.45, Math.min(1.45, this.cam.pitch + dy * 0.005));
      }
    });

    app.addEventListener('pointerup', (e) => {
      this.activePointers.delete(e.pointerId);
      if (this.pointer.multi) {
        if (this.activePointers.size === 0) this.pointer.multi = false;
        this.pointer.down = false;
        this.panVel.x = 0; this.panVel.y = 0;
        app.classList.remove('dragging');
        return;
      }
      if (!this.pointer.down || (e.pointerId != null && this.pointer.id != null && e.pointerId !== this.pointer.id)) return;
      const wasClick = this.pointer.moved < 6;
      const idle = performance.now() - (this.panVel.t || 0);
      if (this.pointer.moved < 6 || idle > 90) { this.panVel.x = 0; this.panVel.y = 0; }
      this.pointer.down = false;
      app.classList.remove('dragging');
      if (wasClick) {
        if (this.earthBlend > 0.5) this.pinProbeAt(e.clientX, e.clientY);
        else this.pickAt(e.clientX, e.clientY);
      }
    });
    app.addEventListener('pointercancel', (e) => {
      this.activePointers.delete(e.pointerId);
      this.pointer.down = false;
      this.pointer.multi = false;
      this.panVel.x = 0; this.panVel.y = 0;
      app.classList.remove('dragging');
    });

    // 双指手势：捏合缩放（锚定中点）+ 双指拖动倾斜/旋转（移动端可看到地平线）
    let pinch = null;
    app.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2) {
        const [a, b] = e.touches;
        pinch = {
          d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1,
          mx: (a.clientX + b.clientX) / 2, my: (a.clientY + b.clientY) / 2
        };
        this.pointer.multi = true;
        this.pointer.down = false;
        app.classList.remove('dragging');
      } else if (e.touches.length < 2) pinch = null;
    }, { passive: true });
    app.addEventListener('touchmove', (e) => {
      if (e.touches.length !== 2 || !pinch) return;
      const [a, b] = e.touches;
      const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) || 1;
      const mx = (a.clientX + b.clientX) / 2, my = (a.clientY + b.clientY) / 2;
      const f = d / pinch.d;
      const dmx = mx - pinch.mx, dmy = my - pinch.my;
      pinch.d = d; pinch.mx = mx; pinch.my = my;
      if (this.earthBlend > 0.5) {
        if (Math.abs(f - 1) > 0.002) this.zoomGlobe(f, mx, my);
        if (Math.abs(dmx) > 0.2) this.surf.heading -= dmx * 0.0045;
        if (Math.abs(dmy) > 0.2) this.surf.tilt = Math.max(0, Math.min(1.2, this.surf.tilt + dmy * 0.0045));
        this.panVel.x = 0; this.panVel.y = 0;
      } else {
        if (Math.abs(f - 1) > 0.002) this.zoom(1 / f);
        if (Math.abs(dmx) > 0.2) this.cam.yaw -= dmx * 0.004;
        if (Math.abs(dmy) > 0.2) this.cam.pitch = Math.max(-1.45, Math.min(1.45, this.cam.pitch + dmy * 0.004));
      }
    }, { passive: true });
    app.addEventListener('touchend', () => {}, { passive: true });

    window.addEventListener('keydown', (e) => {
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const k = e.key.toLowerCase();
      if (e.key === 'Escape') {
        // 先关闭浮层面板/搜索建议；否则返回上一层
        if (this.ui.closeTopPanel && this.ui.closeTopPanel()) { e.preventDefault(); return; }
        if (this.earthBlend > 0.5) this.exitSurface(); else this.gotoLevel('solar');
        return;
      }
      this.keys.add(k);
      if (e.key === ' ') { e.preventDefault(); this.setPlaying(!this.playing); }
      else if (k === 'f') this.focus(this.focusId);
      else if (k === 'r') { this.resetView(); }
      else if (k === '+' || k === '=') { if (this.earthBlend > 0.5) this.zoomGlobe(1.25); else this.zoom(0.8); }
      else if (k === '-') { if (this.earthBlend > 0.5) this.zoomGlobe(0.8); else this.zoom(1.25); }
      else if (k === 't') this.jumpToNow();
      else if (k === 'j') { e.preventDefault(); this.ui.openTimePop && this.ui.openTimePop(); }
      else if (k === 'u') { this.shareView(); }
      else if (k === 'enter') {
        e.preventDefault();
        if (this.earthBlend > 0.5) this.ui.restoreInfo && this.ui.restoreInfo();
        else this.focusCenter();
      }
      else if (k === 'c') {
        if (this.focusId === 'earth' && this.earthBlend < 0.5 && this.cam.distance < 3.2e7) this.enterSurface();
      } else if (/^[0-9]$/.test(k)) this.focusByDigit(k);
    });
    window.addEventListener('keyup', (e) => this.keys.delete(e.key.toLowerCase()));
  }

  /** 重置视角到全景并恢复默认朝向（先退出地表/层级过渡，再写入默认朝向，避免被 exitSurface 覆盖） */
  resetView() {
    this.panVel.x = 0; this.panVel.y = 0;
    this._pendingCity = null;
    this.gotoLevel('solar');
    this.cam.yaw = 0.55; this.cam.pitch = 0.45;
  }

  /** 当前聚焦天体的缩放上下限（米） */
  zoomLimits() {
    const rec = this.solar.bodies.get(this.focusId);
    // 太阳半径 6.96e8 m：下限不能低于日面（含日冕层），否则会进入太阳内部
    const min = rec ? Math.max(rec.body.radius * (this.focusId === 'sun' ? 1.35 : 1.25), 1e4) : 1e6;
    return { min, max: 1.2e14 };
  }

  zoom(f) {
    this.camTrace = null;
    this._pendingCity = null;
    const { min, max } = this.zoomLimits();
    const base = this.cam.distTarget != null ? this.cam.distTarget : this.cam.distance;
    this.cam.distTarget = Math.max(min, Math.min(max, base * f));
    this.syncEarth();
    // 焦点天体在地球附近时，平滑缩放过程中越界在 updateZoomInertia 中进入近地视图
    if (this.focusId === 'earth' && this.earthBlend < 0.5 && this.cam.distTarget < ENTER_DIST && this.cam.distance < ENTER_DIST) {
      this.enterSurface();
    }
  }

  /** 轨道相机缩放惯性：对数距离空间指数趋近目标 */
  updateZoomInertia(dt) {
    if (this.earthBlend > 0.5 || this.cam.distTarget == null) return;
    const cur = this.cam.distance, tgt = this.cam.distTarget;
    const a = 1 - Math.exp(-dt * 13);
    const nd = Math.exp(Math.log(cur) + (Math.log(tgt) - Math.log(cur)) * a);
    if (Math.abs(nd - tgt) / Math.max(1, tgt) < 0.0015) {
      this.cam.distance = tgt;
      this.cam.distTarget = null;
    } else this.cam.distance = nd;
    if (this.focusId === 'earth' && this.earthBlend < 0.5 && this.cam.distance < ENTER_DIST) this.enterSurface();
  }

  /** 近地球面缩放（平滑 + 光标锚定）：k 为倍率，px/py 为屏幕锚点 */
  zoomGlobe(k, px = null, py = null) {
    const c = this.surf;
    const base = c.zoomTarget != null ? c.zoomTarget : c.zoom;
    const target = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, base * k));
    if (Math.abs(target - base) < 1e-6) return;
    c.zoomTarget = target;
    if (px != null && py != null) { c.anchorX = px; c.anchorY = py; }
    else if (c.anchorX == null) { c.anchorX = innerWidth / 2; c.anchorY = innerHeight / 2; }
    c.trace = null;
  }

  /** 每帧推进近地缩放惯性；应用光标锚定 */
  updateSurfZoom(dt) {
    const c = this.surf;
    if (this.earthBlend < 0.5 || c.zoomTarget == null) return;
    const z0 = c.zoom, zt = c.zoomTarget;
    const a = 1 - Math.exp(-dt * 13);
    let z1 = Math.exp(Math.log(z0) + (Math.log(zt) - Math.log(z0)) * a);
    if (Math.abs(z1 - zt) / zt < 0.0015) { z1 = zt; c.zoomTarget = null; }
    this.applyGlobeZoomRatio(z1 / z0, c.anchorX, c.anchorY);
    if (c.zoom <= EXIT_ZOOM && this.earthBlend > 0.5) this.exitSurface();
  }

  /** 将当前 surf.zoom 乘以 ratio，并按光标锚点保持锚点下地面不动（仅近正俯视） */
  applyGlobeZoomRatio(ratio, px = null, py = null) {
    const c = this.surf;
    const z0 = c.zoom;
    const z1 = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z0 * ratio));
    if (z1 === z0) return;
    if (c.tilt < 0.02 && px != null && py != null) {
      const alt0 = Math.max(30, GLOBE_K / z0 - SHELL);
      const mpp = 2 * alt0 * Math.tan(24 * DEG) / innerHeight;
      const dLat = -(py - innerHeight / 2) * mpp / 111320;
      const dLon = (px - innerWidth / 2) * mpp / (111320 * Math.max(0.05, Math.cos(c.lat * DEG)));
      const keep = 1 - (z0 / z1);     // 放大后光标处偏移按比例缩小，保持光标下的地面点不动
      c.lat += dLat * keep;
      c.lon += dLon * keep;
    }
    c.zoom = z1;
    c.trace = null;
    this.clampSurf();
  }

  clampSurf() {
    const c = this.surf;
    c.lat = Math.max(-85, Math.min(85, c.lat));
    c.lon = ((c.lon + 540) % 360) - 180;
  }

  /** 近地球面平移：按屏幕像素换算到当地地面米数（球面切向） */
  panGlobe(dx, dy) {
    const c = this.surf;
    c.zoomTarget = null;
    const alt = Math.max(30, GLOBE_K / c.zoom - SHELL);
    const tiltK = 1 + 1.1 * Math.sin(this.surf.tilt);
    const mpp = 2 * alt * Math.tan(24 * DEG) / innerHeight * tiltK;
    c.lat += dy * mpp / 111320;
    c.lon -= dx * mpp / (111320 * Math.max(0.05, Math.cos(c.lat * DEG)));
    this.clampSurf();
    c.trace = null;
  }

  /** 近地飞行：经纬最短路径 + 缩放对数插值（含大跨度缩放时的拉远弧线） */
  surfFlyTo(lon, lat, zoom, dur = 1.15) {
    if (this.reduceMotion) dur *= 0.4;
    const c = this.surf;
    let d = lon - c.lon;
    while (d > 180) d -= 360;
    while (d < -180) d += 360;
    const z0 = c.zoomTarget != null ? c.zoomTarget : c.zoom;
    c.zoomTarget = null;
    const l0 = Math.log(z0), l1 = Math.log(zoom);
    // 从最小缩放（已是最远全景）放大时不再先拉远，避免中途跌出 ZOOM_MIN；其余大跨度放大带拉远弧线
    const arc = (l1 > l0 && l0 > Math.log(3.0)) ? -Math.min(1.7, Math.abs(l1 - l0) * 0.34 + 0.16) : 0;
    c.trace = {
      from: { lon: c.lon, lat: c.lat, zoom: z0, logZoom: l0 },
      to: { lon: c.lon + d, lat, zoom, logZoom: l1 },
      arc, t: 0, dur
    };
  }

  updateSurfTrace(dt) {
    const c = this.surf, tr = c.trace;
    if (!tr) return;
    tr.t += dt / tr.dur;
    const t = Math.min(1, tr.t);
    // Quintic ease-in-out：起步/收尾更柔和
    const e = t < 0.5 ? 16 * t * t * t * t * t : 1 - Math.pow(-2 * t + 2, 5) / 2;
    const { from, to } = tr;
    c.lon = ((from.lon + (to.lon - from.lon) * e + 540) % 360) - 180;
    c.lat = from.lat + (to.lat - from.lat) * e;
    const logZ = from.logZoom + (to.logZoom - from.logZoom) * e + (tr.arc || 0) * Math.sin(Math.PI * t);
    c.zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, Math.exp(logZ)));
    if (t >= 1) {
      c.trace = null;
      c.lon = ((to.lon + 540) % 360) - 180;
      c.lat = to.lat;
      c.zoom = to.zoom;
    }
  }

  /**
   * 3D 平滑飞行：目标点沿二次贝塞尔弧线（大跨度时绕开太阳）+ 距离对数插值 + 额外拉远弧线；
   * followId 指定时终点每帧跟随移动天体（播放/加速期间聚焦不丢）。
   */
  flyToCam(target, distance, dur = 1.5, followId = null) {
    this.cam.distTarget = null;
    if (this.reduceMotion) dur *= 0.4;
    const tr = {
      from: { x: this.cam.target.x, y: this.cam.target.y, z: this.cam.target.z, dist: Math.max(1, this.cam.distance) },
      to: { x: target.x, y: target.y, z: target.z, dist: Math.max(1, distance) },
      followId, ctrl: { x: 0, y: 0, z: 0 }, arc: 0, t: 0, dur
    };
    this._prepCamTrace(tr);
    this.camTrace = tr;
  }

  /** 刷新飞行终点（跟随移动天体）并重算路径控制点与距离弧线 */
  _prepCamTrace(tr) {
    if (tr.followId) {
      const rec = this.solar.bodies.get(tr.followId);
      if (rec) { tr.to.x = rec.root.position.x; tr.to.y = rec.root.position.y; tr.to.z = rec.root.position.z; }
    }
    const f = tr.from, t = tr.to;
    const dx = t.x - f.x, dy = t.y - f.y, dz = t.z - f.z;
    const span = Math.hypot(dx, dy, dz);
    let cx = (f.x + t.x) * 0.5, cy = (f.y + t.y) * 0.5, cz = (f.z + t.z) * 0.5;
    if (span > 1e9) {
      const l2 = span * span;
      let tt = -(f.x * dx + f.y * dy + f.z * dz) / l2;
      tt = Math.max(0, Math.min(1, tt));
      // 仅当线段在两端之间掠过太阳附近（非端点本身）时向外弯曲，避免镜头直面穿过日冕
      if (tt > 0.06 && tt < 0.94) {
        const qx = f.x + dx * tt, qy = f.y + dy * tt, qz = f.z + dz * tt;
        const q = Math.hypot(qx, qy, qz);
        if (q < span * 0.30) {
          let ox = cx - qx, oy = cy - qy, oz = cz - qz;
          const ol = Math.hypot(ox, oy, oz);
          if (ol < span * 0.04) { ox = 0; oy = 1; oz = 0; }
          else { ox /= ol; oy /= ol; oz /= ol; }
          const bend = span * 0.34 * (1 - (q / (span * 0.30)) * 0.55);
          cx += ox * bend; cy += oy * bend; cz += oz * bend;
        }
      }
    }
    tr.ctrl.x = cx; tr.ctrl.y = cy; tr.ctrl.z = cz;
    const l0 = Math.log(f.dist), l1 = Math.log(t.dist);
    const dAvg = Math.max(1, (f.dist + t.dist) * 0.5);
    tr.arc = Math.min(1.5, 0.45 * Math.abs(l1 - l0) + 0.30 * Math.max(0, Math.log10(1 + span / dAvg)));
  }

  updateCamTrace(dt) {
    const tr = this.camTrace;
    if (!tr) return;
    tr.t += dt / tr.dur;
    const t = Math.min(1, tr.t);
    this._prepCamTrace(tr);
    const e = t < 0.5 ? 16 * t * t * t * t * t : 1 - Math.pow(-2 * t + 2, 5) / 2;
    const u = 1 - e;
    const f = tr.from, c = tr.ctrl, to = tr.to;
    this.cam.target.set(
      u * u * f.x + 2 * u * e * c.x + e * e * to.x,
      u * u * f.y + 2 * u * e * c.y + e * e * to.y,
      u * u * f.z + 2 * u * e * c.z + e * e * to.z
    );
    const l0 = Math.log(f.dist), l1 = Math.log(to.dist);
    this.cam.distance = Math.exp(l0 + (l1 - l0) * e + tr.arc * Math.sin(Math.PI * t));
    if (t >= 1) {
      this.camTrace = null;
      this.cam.target.set(to.x, to.y, to.z);
      this.cam.distance = to.dist;
    }
  }

  /** 依据「聚焦地球 + 距离」自动进入近地球面视图（球体，不切换成平面图） */
  syncEarth() {
    if (this.focusId === 'earth' && this.earthBlend < 0.5 && this.cam.distance < ENTER_DIST) {
      this.enterSurface();
    }
  }

  /** 当前轨道相机对应的星下点 + 等价 zoom */
  orbitNadir() {
    const cp = Math.cos(this.cam.pitch);
    // 相机相对地心的世界方向（J2000 赤道）→ 地球固连系（完整岁差章动 + 恒星时）
    const wd = this._nadTmp.set(cp * Math.sin(this.cam.yaw), Math.sin(this.cam.pitch), cp * Math.cos(this.cam.yaw));
    wd.applyQuaternion(earthQuatInv(this.jd));
    const lat = Math.asin(Math.max(-1, Math.min(1, wd.y))) / DEG;
    let lon = Math.atan2(-wd.z, wd.x) / DEG;
    lon = ((lon + 540) % 360) - 180;
    const alt = Math.max(9e5, this.cam.distance - EARTH_R);
    const zoom = Math.max(ZOOM_MIN + 0.2, Math.min(ZOOM_MAX, GLOBE_K / alt));
    return { lon, lat: Math.max(-85, Math.min(85, lat)), zoom };
  }

  enterSurface(lon = null, lat = null, zoom = null) {
    const wasOrbit = this.earthBlend < 0.5;
    this.earthBlend = 1;
    this.focusId = 'earth';
    this.cam.distTarget = null;
    this.panVel.x = 0; this.panVel.y = 0;
    const nad = this.orbitNadir();
    if (lon === null || lat === null) { lon = nad.lon; lat = nad.lat; }
    lat = Math.max(-85, Math.min(85, lat));
    if (zoom === null) zoom = nad.zoom;
    this.surf.tilt = 0; this.surf.heading = 0;
    this.surf.zoomTarget = null; this.surf.anchorX = null; this.surf.anchorY = null;
    if (wasOrbit) {
      // 从轨道视角进入：先把近地相机放到当前星下点，再飞向目标（保持球体且视觉连续）
      this.surf.lon = nad.lon; this.surf.lat = nad.lat; this.surf.zoom = nad.zoom; this.surf.trace = null;
      if (lon !== nad.lon || lat !== nad.lat || Math.abs(zoom - nad.zoom) > 0.01) this.surfFlyTo(lon, lat, zoom);
    } else {
      this.surfFlyTo(lon, lat, zoom);
    }
    this.ui.setInfo(BODY_BY_ID.earth);
    this.ui.setActiveLevel('surface');
    this.probePin = null; this.probe = null; this.ui.setProbe(null);
    // 目标地此刻若处于夜间，提示用户如何切到白昼；首次进入地表时补充手势提示
    const sunAlt = this._localSunAlt(lon, lat);
    const night = sunAlt != null && sunAlt < -4;
    if (night) this.ui.toast('当地此刻处于夜间 · 按 T 回当前时刻，或播放/拖动时间轴查看白昼', 4200);
    else this.ui.toast('地球近地视图 · 球面矢量细节');
    if (!this._hintShown) {
      this._hintShown = true;
      clearTimeout(this._tiltHintTimer);
      this._tiltHintTimer = setTimeout(() => {
        if (this.earthBlend > 0.5) {
          this.ui.toast(this._isTouch
            ? '双指拖动可倾斜视角看地平线 · 双指缩放 · 轻触地表钉住探针'
            : '右键或 Shift+拖拽可倾斜视角看地平线 · 单击地表钉住探针', 4600);
        }
      }, night ? 4400 : 2700);
    }
  }

  /** 目标点当前太阳高度角（度）：用于夜间提示 */
  _localSunAlt(lon, lat) {
    try {
      const earthV = helioPositionOf('earth', this.jd);
      if (!earthV) return null;
      const ss = subsolarPoint({ x: -earthV.x, y: -earthV.y, z: -earthV.z }, this.jd);
      if (!ss) return null;
      const la = lat * DEG, dec = ss.lat * DEG, dLon = (lon - ss.lon) * DEG;
      const v = Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(dLon);
      return Math.asin(Math.max(-1, Math.min(1, v))) / DEG;
    } catch { return null; }
  }

  exitSurface() {
    this.earthBlend = 0;
    const earthPos = this.solar.getWorldPosition('earth', this._tmpPos);
    const c = this.surf;
    const alt = Math.max(9.6e6, GLOBE_K / Math.max(ZOOM_MIN, c.zoom));
    // 轨道相机对准当前星下点，进出无缝衔接（地固经纬度经完整地球定向转到世界方向）
    const wd = dirEarth(c.lon, c.lat, this._nadTmp).applyQuaternion(earthQuat(this.jd));
    this.cam.target.copy(earthPos);
    this.cam.distance = EARTH_R + alt;
    this.cam.yaw = Math.atan2(wd.x, wd.z);
    this.cam.pitch = Math.max(-1.45, Math.min(1.45, Math.asin(Math.max(-1, Math.min(1, wd.y)))));
    this.camTrace = null;
    this.cam.distTarget = null;
    this.focusId = 'earth';
    this.surf.tilt = 0; this.surf.heading = 0; this.surf.trace = null;
    this.surf.zoomTarget = null; this.surf.anchorX = null; this.surf.anchorY = null;
    this.panVel.x = 0; this.panVel.y = 0;
    this.probePin = null; this.probe = null; this.ui.setProbe(null);
    this._pendingCity = null;
    this.ui.setActiveLevel('earth');
    this.ui.setInfo(BODY_BY_ID.earth);
    this.ui.toast('已返回轨道视角');
  }

  pickAt(px, py) {
    const cam = this.solar.camera;
    const ndc = new THREE.Vector2((px / innerWidth) * 2 - 1, -(py / innerHeight) * 2 + 1);
    const raycaster = new THREE.Raycaster();
    raycaster.setFromCamera(ndc, cam);
    const meshes = [];
    for (const [, rec] of this.solar.bodies) if (rec.root.visible) meshes.push(rec.mesh);
    const hits = raycaster.intersectObjects(meshes, false);
    if (hits.length) {
      const body = hits[0].object.userData.body;
      if (body) { this.focus(body.id); return true; }
    }
    // 兜底：最近投影点（容差 22px），便于点中小天体
    let best = null, bestD = 22;
    const p = new THREE.Vector3();
    for (const [id, rec] of this.solar.bodies) {
      if (!rec.root.visible) continue;
      p.copy(rec.root.position).project(cam);
      if (p.z > 1) continue;
      const x = (p.x * 0.5 + 0.5) * innerWidth, y = (-p.y * 0.5 + 0.5) * innerHeight;
      const d = Math.hypot(x - px, y - py);
      if (d < bestD) { bestD = d; best = id; }
    }
    if (best) { this.focus(best); return true; }
    return false;
  }

  focus(id, silent = false) {
    const rec = this.solar.bodies.get(id);
    if (!rec) return;
    if (this.earthBlend > 0.5) this.exitSurface();
    this._pendingCity = null;
    this.focusId = id;
    this.surf.zoomTarget = null; this.surf.trace = null;
    const body = rec.body;
    // 聚焦的天体若属于默认关闭的图层（卫星/命名小行星/彗星），自动打开该图层，避免「聚焦到不可见天体」
    if (rec.isMoon) { if (!this.layers.get('moons')) this.layers.set('moons', true); }
    else if (body.type === 'minor') { if (!this.layers.get('minor')) this.layers.set('minor', true); }
    else if (body.type === 'comet') { if (!this.layers.get('comets')) this.layers.set('comets', true); }
    else if (body.type === 'dwarf') { if (!this.layers.get('dwarfs')) this.layers.set('dwarfs', true); }
    this.flyToCam(rec.root.position, Math.max(body.radius * 5, 1e5), 1.5, id);
    const B = BODY_BY_ID[id] || body;
    const parentName = rec.isMoon ? (BODY_BY_ID[body.parent]?.name || '') : '';
    this.ui.setInfo({ ...B, type: rec.isMoon ? 'moon' : B.type }, { parentName });
    if (id === 'earth') {
      this.surf.lon = 108;
      this.surf.lat = 30;
      this.surf.trace = null;
    }
    if (!silent) this.ui.toast(`聚焦：${body.name}`);
    // 切换层级高亮（行星近景不点亮「地球」）
    const logD = Math.log10(Math.max(body.radius * 5, 1e5));
    this.ui.setActiveLevel(logD >= 13.2 ? 'solar' : logD >= 12.0 ? 'outer' : logD >= 10.5 ? 'inner' : (id === 'earth' ? 'earth' : null));
  }

  gotoLevel(key) {
    if (key === 'surface') { this.enterSurface(); return; }
    const L = LEVELS[key];
    if (!L) return;
    if (this.earthBlend > 0.5) this.exitSurface();
    this._pendingCity = null;
    this.earthBlend = 0;
    this.focusId = L.focus;
    this.cam.pitch = 0.45;
    this.surf.zoomTarget = null; this.surf.trace = null;
    let target;
    if (L.focus === 'earth') {
      target = this.solar.getWorldPosition('earth');
      this.surf.lon = 108; this.surf.lat = 30; this.surf.trace = null;
      this.ui.setInfo(BODY_BY_ID.earth);
    } else {
      target = new THREE.Vector3(0, 0, 0);
      this.ui.setInfo(BODY_BY_ID.sun);
    }
    this.flyToCam(target, L.distance, 1.5, L.focus);
    this.ui.setActiveLevel(key);
    this.ui.toast(`层级：${L.name}`);
  }

  /** 时间跳回当前时刻 */
  jumpToNow() {
    this.jd = julianDate(new Date());
    this.ui.toast('已回到当前时刻');
  }

  searchTo(item) {
    this._pendingCity = null;
    if (item.kind === 'body') {
      this.focus(item.data.id);
    } else if (item.kind === 'city' || item.kind === 'place') {
      const d = item.data;
      if (this.earthBlend > 0.5) {
        this.enterSurface(d.lon, d.lat, item.kind === 'place' ? 60 : 120);
        this.ui.toast(`定位：${item.name}`);
      } else {
        // 先飞到地球近景，到达后再落入目标点：避免从太阳系全景直切地表的突兀过渡
        this._pendingCity = { lon: d.lon, lat: d.lat, zoom: item.kind === 'place' ? 60 : 120 };
        this.focusId = 'earth';
        this.surf.zoomTarget = null; this.surf.trace = null;
        this.ui.setInfo(BODY_BY_ID.earth);
        this.ui.setActiveLevel('earth');
        const rec = this.solar.bodies.get('earth');
        if (rec) this.flyToCam(rec.root.position, 2.8e7, 1.05, 'earth');
        this.ui.toast(`定位：${item.name}`);
      }
    }
  }

  // ---------- 时间 ----------
  setPlaying(on) {
    this.playing = on;
    this.ui.setPlaying(on);
  }

  scrubTime(v) {
    this.jd = J2000 + v * 36525;
  }

  // ---------- 每帧 ----------
  loop() {
    const now = performance.now();
    // 页面隐藏：暂停时间推进/渲染（rAF 本身也会被节流），回到前台后时间不跳变
    if (typeof document !== 'undefined' && document.hidden) {
      this.lastTime = now;
      requestAnimationFrame(() => this.loop());
      return;
    }
    const rawDt = Math.max(0.1, now - this.lastTime);
    const dt = Math.min(0.05, rawDt / 1000);
    this.lastTime = now;

    // 帧时间自适应分辨率：持续掉帧时降低渲染倍率（低端机/软件渲染），恢复流畅后再逐步回升
    this._ftAvg = this._ftAvg * 0.94 + rawDt * 0.06;
    if (++this._adaptN >= 70) {
      this._adaptN = 0;
      if (this._ftAvg > 32 && this._renderScale > 0.61) {
        this._renderScale = Math.max(0.6, this._renderScale * 0.84);
        if (this.solar.setRenderScale) this.solar.setRenderScale(this._renderScale);
        this._adaptStable = 0;
      } else if (this._ftAvg < 15 && this._renderScale < 0.99) {
        if (++this._adaptStable >= 3) {
          this._renderScale = Math.min(1, this._renderScale * 1.12);
          if (this.solar.setRenderScale) this.solar.setRenderScale(this._renderScale);
          this._adaptStable = 0;
        }
      } else this._adaptStable = 0;
    }

    if (this.playing) {
      this.jd += ((this.reverse ? -this.speed : this.speed) * dt) / 86400;
      if (this.jd > MAX_JD) this.jd = this.reverse ? MAX_JD : J2000;
      if (this.jd < J2000) this.jd = this.reverse ? J2000 : MAX_JD;
    }

    // 惯性：拖拽松手后的滑行 + 键盘轨道导航
    this.updatePanInertia(dt);
    if (this.earthBlend < 0.5) {
      if (this.keys.has('arrowup') || this.keys.has('w')) this.cam.pitch = Math.min(1.45, this.cam.pitch + dt * 0.9);
      if (this.keys.has('arrowdown') || this.keys.has('s')) this.cam.pitch = Math.max(-1.45, this.cam.pitch - dt * 0.9);
      if (this.keys.has('arrowleft') || this.keys.has('a')) this.cam.yaw -= dt * 0.9;
      if (this.keys.has('arrowright') || this.keys.has('d')) this.cam.yaw += dt * 0.9;
    } else {
      // 地表模式键盘导航：方向键/WASD 平移地表，Q/E 调整倾斜视角
      let px = 0, py = 0;
      if (this.keys.has('arrowleft') || this.keys.has('a')) px += dt * 460;
      if (this.keys.has('arrowright') || this.keys.has('d')) px -= dt * 460;
      if (this.keys.has('arrowup') || this.keys.has('w')) py += dt * 460;
      if (this.keys.has('arrowdown') || this.keys.has('s')) py -= dt * 460;
      if (px || py) this.panGlobe(px, py);
      if (this.keys.has('q')) this.surf.tilt = Math.max(0, this.surf.tilt - dt * 0.75);
      if (this.keys.has('e')) this.surf.tilt = Math.min(1.2, this.surf.tilt + dt * 0.75);
    }

    this.updateZoomInertia(dt);
    this.updateCamTrace(dt);
    // 搜索城市/地名：先到地球近景，飞行结束后再进入地表
    if (this._pendingCity && this.earthBlend < 0.5 && !this.camTrace) {
      const pc = this._pendingCity;
      this._pendingCity = null;
      this.enterSurface(pc.lon, pc.lat, pc.zoom);
    }
    this.updateSurfBlend(dt);
    if (this.earthBlend > 0.5) {
      this.updateSurfZoom(dt);
      this.updateSurfTrace(dt);
    }
    this.updateCamera();
    this.solar.setFocus(this.focusId);
    this.solar.update(this.jd, this.solar.camera.position, dt);
    // 聚焦天体跟随：轨道视角下相机目标始终跟随被聚焦天体（播放/加速时不至于飞出画面）
    if (this.earthBlend < 0.5 && !this.camTrace) {
      const fr = this.solar.bodies.get(this.focusId);
      if (fr) this.cam.target.copy(fr.root.position);
    }
    this.earth.jd = this.jd;
    // 高程补丁异步分帧推进（每帧 ≤ ~7 ms，避免高倍重建阻塞主线程）
    this.earth.stepPatch(7);
    // 局部起伏场分帧预热（每帧 ≤ 2 ms；完成后自动跳过，避免首次进入地表时一次性长阻塞）
    primeRelief(2);

    this._hoverTimer = (this._hoverTimer || 0) + dt;
    if (this._hoverTimer > 0.08) { this._hoverTimer = 0; this.updateHover(); }
    this.updateProbe(dt);

    // 近地球面细节：始终在 3D 球体上渲染（球面补丁纹理 + 相机相对渲染），不再切换成平面图；
    // surfBlend 过渡期间补丁与基础球交叉淡入淡出，任意缩放进出都无跳变
    if (this.surfBlend > 0.002) {
      const alt = Math.max(30, GLOBE_K / this.surf.zoom - SHELL);
      this.detail.update({
        lon: this.surf.lon, lat: this.surf.lat, alt,
        tilt: this.surf.tilt, heading: this.surf.heading,
        aspect: innerWidth / innerHeight, w: innerWidth, h: innerHeight,
        jd: this.jd, q: earthQuat(this.jd),
        earthPos: this.solar.getWorldPosition('earth', this._earthPos),
        busy: this.pointer.down || !!this.surf.trace || !!this.camTrace || this.surf.zoomTarget != null ||
              (this.surfBlend > 0.002 && this.surfBlend < 0.998)
      });
    } else if (this.detail.group.visible) {
      this.detail.group.visible = false;
    }
    this.solar.render();

    this.updateHUD();
    this.updateLabels();
    requestAnimationFrame(() => this.loop());
  }

  /** 拖拽松手后的惯性滑行（轨道旋转 / 地表平移 / 地表倾斜），指数衰减 */
  updatePanInertia(dt) {
    if (this.pointer.down) return;
    const v = this.panVel;
    const sp = Math.hypot(v.x, v.y);
    if (sp < 0.02 || !v.mode) { if (sp < 0.02) { v.x = 0; v.y = 0; } return; }
    const dx = v.x * dt * 1000, dy = v.y * dt * 1000;
    if (v.mode === 'panGlobe' && this.earthBlend > 0.5) {
      this.panGlobe(dx, dy);
    } else if (v.mode === 'globeRotate' && this.earthBlend > 0.5) {
      this.surf.heading -= dx * 0.004;
      this.surf.tilt = Math.max(0, Math.min(1.2, this.surf.tilt + dy * 0.004));
    } else if (v.mode === 'orbit' && this.earthBlend < 0.5) {
      this.camTrace = null;
      this.cam.distTarget = null;
      this.cam.yaw -= dx * 0.005;
      this.cam.pitch = Math.max(-1.45, Math.min(1.45, this.cam.pitch + dy * 0.005));
    } else {
      v.x = 0; v.y = 0; return;
    }
    const decay = Math.exp(-dt * 5.2);
    v.x *= decay; v.y *= decay;
  }

  /** 单击地表：钉住该屏幕位置的探针（再次单击移动，拖拽/滚轮缩放仍可用） */
  pinProbeAt(px, py) {
    if (this.earthBlend < 0.5) return;
    this.probePin = { x: px, y: py };
    this.pointerHoverX = px; this.pointerHoverY = py;
    this.hoverOnCanvas = true;
    this._probeTimer = 1;
    this.updateProbe(0.02);
  }

  /** 近地地表光标探针：解析射线-球面求交 -> 精确海拔/经纬度读数（悬停或钉点） */
  updateProbe(dt) {
    this._probeTimer += dt;
    if (this._probeTimer < 0.066) return;
    this._probeTimer = 0;
    const clear = () => { if (this.probe) { this.probe = null; this.ui.setProbe(null); } };
    const surfOk = this.earthBlend > 0.5 && this.surfBlend >= 0.9 && !this.pointer.down;
    let px = null, py = null;
    if (surfOk) {
      if (this.probePin) { px = this.probePin.x; py = this.probePin.y; }
      else if (this.hoverOnCanvas) { px = this.pointerHoverX; py = this.pointerHoverY; }
    }
    if (px == null) { clear(); return; }
    const cam = this.solar.camera;
    const dir = this._probeDir.set(
      (px / innerWidth) * 2 - 1,
      -(py / innerHeight) * 2 + 1,
      0.5
    ).unproject(cam).sub(cam.position).normalize();
    // 相机在相机相对渲染坐标系的原点；地心 = 地球世界坐标 - 场景平移量
    const shift = this.solar.sceneShift;
    const earthW = this.solar.getWorldPosition('earth', this._tmpPos);
    const c = this._probeC.copy(earthW);
    if (shift) c.sub(shift);
    const R = EARTH_R + SHELL;
    // 射线 origin=0：|t·dir - c|² = R²
    const b = -dir.dot(c);
    const cc = c.lengthSq() - R * R;
    const disc = b * b - cc;
    if (disc <= 0) { clear(); return; }
    const t = -b - Math.sqrt(disc);
    if (t <= 0) { clear(); return; }
    const hit = this._probeHit.copy(dir).multiplyScalar(t).sub(c).normalize();
    // 世界方向 -> 地球固连（逆地球定向：IAU 2006/2000B + 恒星时）-> 地理经纬度
    hit.applyQuaternion(earthQuatInv(this.jd));
    const lat = Math.asin(Math.max(-1, Math.min(1, hit.y))) / DEG;
    const lon = Math.atan2(-hit.z, hit.x) / DEG;
    const info = elevationAt(lon, lat);
    const lonN = ((lon + 540) % 360) - 180;
    const text = `${elevationLabel(info.elevation, info.lake)} · ${Math.abs(lat).toFixed(2)}°${lat >= 0 ? 'N' : 'S'} ${Math.abs(lonN).toFixed(2)}°${lonN >= 0 ? 'E' : 'W'}`;
    const pinned = !!this.probePin;
    this.probe = { lon: lonN, lat, ...info, pinned };
    this.ui.setProbe({ text, x: px, y: py, pinned, px, py });
  }

  /** 轨道相机位姿（结果写入 _p1/_d1/_u1/_n1/_f1，不直接应用） */
  orbitPose() {
    const { distance, yaw, pitch, target } = this.cam;
    const cp = Math.cos(pitch);
    this._p1.set(
      target.x + distance * cp * Math.sin(yaw),
      target.y + distance * Math.sin(pitch),
      target.z + distance * cp * Math.cos(yaw)
    );
    this._d1.set(target.x - this._p1.x, target.y - this._p1.y, target.z - this._p1.z).normalize();
    this._u1.set(0, 1, 0);
    this._n1 = Math.max(0.05, distance * 1e-5);
    this._f1 = Math.max(distance * 60, 2e12);
  }

  updateOrbitCamera() {
    this.solar.setSceneShift(null);
    this.orbitPose();
    const c = this.solar.camera;
    c.fov = 48;
    c.position.copy(this._p1);
    c.up.copy(this._u1);
    c.lookAt(this.cam.target);
    c.near = this._n1;
    c.far = this._f1;
    c.updateProjectionMatrix();
    this.applyEarthFade(0);
  }

  /** 近地相机位姿（结果写入 _p2/_d2/_u2/_n2/_f2 与 _camPos/_target/_gdir，不直接应用） */
  globePose() {
    const earthPos = this.solar.getWorldPosition('earth', this._earthPos);
    const frame = earthFrame(this.surf.lon, this.surf.lat, earthQuat(this.jd), this._frame);
    const alt = Math.max(30, GLOBE_K / this.surf.zoom - SHELL);
    const tilt = this.surf.tilt, heading = this.surf.heading;
    const ct = Math.cos(tilt), st = Math.sin(tilt);
    // 相机所在的地面方位（heading=0：相机位于目标正南，朝北看）
    this._gdir.copy(frame.north).multiplyScalar(-Math.cos(heading)).addScaledVector(frame.east, Math.sin(heading));
    this._offset.copy(frame.n).multiplyScalar(ct).addScaledVector(this._gdir, st);
    const d = alt / Math.max(0.22, ct);
    this._target.copy(earthPos).addScaledVector(frame.n, EARTH_R + SHELL);
    this._camPos.copy(this._target).addScaledVector(this._offset, d);
    this._p2.copy(this._camPos);
    this._d2.copy(this._target).sub(this._camPos);
    this._u2.copy(this._gdir).multiplyScalar(-1);
    const horizonDist = Math.sqrt(Math.max(1, (EARTH_R + alt) * (EARTH_R + alt) - EARTH_R * EARTH_R));
    this._n2 = Math.max(0.12, Math.min(50, alt * 0.004));
    this._f2 = Math.max(1e6, horizonDist * 3);
  }

  applyGlobePose() {
    this.solar.setSceneShift(this._camPos);
    const c = this.solar.camera;
    c.fov = 48;
    c.position.set(0, 0, 0);
    c.up.copy(this._u2);
    this._look.copy(this._d2);
    c.lookAt(this._look);
    c.near = this._n2;
    c.far = this._f2;
    c.updateProjectionMatrix();
  }

  /** 近地球面相机：以球面目标点为锚，按高度/倾角/方位放置相机，场景整体相机相对化 */
  updateGlobeCamera() {
    this.globePose();
    this.applyGlobePose();
    // 近地模式下基础球/云层完全淡出（由球面细节补丁单独呈现地球），见 applyEarthFade(1)
    this.applyEarthFade(1);
  }

  /**
   * 轨道↔近地连续过渡：两套相机位姿按 surfBlend 插值（位置/朝向线性、near/far 对数），
   * 基础球与云层淡出、球面细节补丁淡入 —— 任意缩放深度进出都连贯无跳变。
   */
  updateBlendCamera(b) {
    this.orbitPose();
    this.globePose();
    const e = b < 0.5 ? 2 * b * b : 1 - Math.pow(-2 * b + 2, 2) / 2;   // EaseInOut
    const p = this._camPos.copy(this._p1).lerp(this._p2, e);
    const dir = this._d1.lerp(this._d2, e).normalize();
    const up = this._u1.lerp(this._u2, e).normalize();
    const near = Math.exp(Math.log(this._n1) + (Math.log(this._n2) - Math.log(this._n1)) * e);
    const far = Math.exp(Math.log(this._f1) + (Math.log(this._f2) - Math.log(this._f1)) * e);
    this.solar.setSceneShift(p);
    const c = this.solar.camera;
    c.fov = 48;
    c.position.set(0, 0, 0);
    c.up.copy(up);
    c.lookAt(dir);
    c.near = near;
    c.far = far;
    c.updateProjectionMatrix();
  }

  updateCamera() {
    const b = this.surfBlend;
    if (b >= 0.999) { this.updateGlobeCamera(); return; }
    if (b <= 0.001) { this.updateOrbitCamera(); return; }
    this.updateBlendCamera(b);
    this.applyEarthFade(b);
  }

  /** 基础球与云层按过渡系数淡出/淡入（补丁透明度反向同步） */
  applyEarthFade(b) {
    const rec = this.solar.bodies.get('earth');
    if (!rec) return;
    const visible = b < 0.995;
    const patchMat = this.detail.mesh.material;
    patchMat.transparent = b > 0.001 && b < 0.995;
    patchMat.opacity = b;
    if (rec.mesh) {
      const u = rec.mesh.material.uniforms;
      if (u && u.uFade) u.uFade.value = 1 - b;
      rec.mesh.material.transparent = b > 0.001;
      rec.mesh.visible = visible;
    }
    if (rec.clouds) {
      const cu = rec.clouds.material.uniforms;
      if (cu && cu.uFade) cu.uFade.value = 1 - b;
      rec.clouds.visible = visible;
    }
  }

  /** 过渡系数缓动：向目标 earthBlend 指数趋近（约 0.8 s 完成），保证进出动画连贯 */
  updateSurfBlend(dt) {
    const diff = this.earthBlend - this.surfBlend;
    if (Math.abs(diff) < 0.004) this.surfBlend = this.earthBlend;
    else this.surfBlend += diff * Math.min(1, dt * 5.2);
  }

  updateHUD() {
    const d = this.cam.distance;
    const logD = Math.log10(d);
    const fov = 2 * d * Math.tan(24 * Math.PI / 180);
    const surface = this.surfBlend > 0.5;

    let levelKey;
    if (surface) levelKey = 'surface';
    else if (logD >= 13.2) levelKey = 'solar';
    else if (logD >= 12.0) levelKey = 'outer';
    else if (logD >= 10.5) levelKey = 'inner';
    else levelKey = this.focusId === 'earth' ? 'earth' : null;   // 行星近景不对应「地球」层级

    let levelName;
    if (surface) levelName = '地球地表';
    else if (levelKey === 'earth') levelName = '地球';
    else if (levelKey) levelName = LEVELS[levelKey].name;
    else levelName = '行星近景';

    let geo = '';
    let mppSurf = 0;
    if (surface) {
      const c = this.surf;
      const alt = Math.max(30, GLOBE_K / c.zoom - SHELL);
      const mpp = 2 * alt * Math.tan(24 * Math.PI / 180) / innerHeight;
      mppSurf = mpp;
      const lonNorm = ((c.lon + 540) % 360) - 180;
      const mppTxt = mpp >= 1000 ? `${(mpp / 1000).toFixed(mpp >= 100 ? 0 : 1)} km/px` : `${mpp.toFixed(mpp >= 10 ? 0 : 1)} m/px`;
      // 当地视太阳时 + 太阳高度角（真实时刻）
      let solar = '';
      if (this.jd != null) {
        let cached = this._hudSolarJd === this.jd ? this._hudSolar : null;
        if (!cached) {
          const earthV = helioPositionOf('earth', this.jd);
          if (earthV) cached = this._hudSolar = { ss: subsolarPoint({ x: -earthV.x, y: -earthV.y, z: -earthV.z }, this.jd) };
          this._hudSolarJd = this.jd;
        }
        const ss = cached && cached.ss;
        if (ss) {
          let dh = ((lonNorm - ss.lon) / 15 + 12) % 24;
          if (dh < 0) dh += 24;
          const hh = Math.floor(dh), mm = Math.floor((dh - hh) * 60);
          const la = c.lat * Math.PI / 180, dec = ss.lat * Math.PI / 180;
          const dLon = (lonNorm - ss.lon) * Math.PI / 180;
          const sunAlt = Math.asin(Math.max(-1, Math.min(1, Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(dLon))));
          solar = ` · 视太阳时 ${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} · ☀ ${(sunAlt * 180 / Math.PI).toFixed(0)}°`;
        }
      }
      geo = `${Math.abs(c.lat).toFixed(2)}°${c.lat >= 0 ? 'N' : 'S'} ${Math.abs(lonNorm).toFixed(2)}°${lonNorm >= 0 ? 'E' : 'W'} · ${mppTxt}${solar}`;
    }

    const body = BODY_BY_ID[this.focusId];
    this.ui.setHUD({
      level: levelName,
      fov: surface && mppSurf ? fmtDistance(innerWidth * mppSurf) : fmtDistance(fov),
      target: body ? body.name : this.focusId,
      geo,
      logFrac: surface ? 1 : (Math.log10(d) - 5) / (Math.log10(2.2e13) - 5),
      surface
    });
    this.ui.setActiveLevel(levelKey);
    this.ui.setTime(this.jd);
    this.ui.setRefine(surface && this.detail.busyState);

    // 信息卡实时距离
    if (!this.ui.infoClosed && this.layers.get('uiInfo')) {
      const rec = this.solar.bodies.get(this.focusId);
      if (rec) {
        const p = rec.root.position;
        const earthP = this.solar.bodies.get('earth').root.position;
        const rAU = p.length() / AU;
        let live = '';
        if (this.focusId === 'sun') live = `日地距 ${(earthP.length() / AU).toFixed(3)} AU`;
        else if (this.focusId === 'earth') live = `日心距 ${rAU.toFixed(3)} AU`;
        else {
          const dE = p.distanceTo(earthP);
          live = `日心距 ${rAU.toFixed(3)} AU · 距地 ${fmtDistance(dE)}`;
        }
        if (this.focusId === 'moon') {
          const phase = this.moonPhase();
          if (phase) live += ` · ${phase}`;
        }
        this.ui.setInfoLive(live);
      }
    }
  }

  /** 月相：照亮比例 + 名称（基于真实日-地-月几何） */
  moonPhase() {
    const moonRec = this.solar.bodies.get('moon');
    const m = moonRec && moonRec.moonData;
    if (!m) return '';
    const e = helioPositionOf('earth', this.jd);
    if (!e) return '';
    // 黄道坐标（Ecliptic J2000）：地心太阳方向 = -地球日心位置
    const ce = Math.cos(OBLIQUITY), se = Math.sin(OBLIQUITY);
    const yeq = -e.z, zeq = e.y;                 // 赤道坐标分量
    const ye = yeq * ce + zeq * se;              // 黄道 y 分量
    const lonSun = Math.atan2(-ye, -e.x);        // 地心太阳黄经
    const d = norm2pi(m.lon - lonSun);
    // 照亮比例由日-月-地心真实几何求距角（相位角 = π − 距角），而非平面黄经近似
    const sx = -e.x, sy = -e.y, sz = -e.z;
    const md = Math.hypot(m.vec.x, m.vec.y, m.vec.z) || 1;
    const sd = Math.hypot(sx, sy, sz) || 1;
    const cosEl = Math.max(-1, Math.min(1, (m.vec.x * sx + m.vec.y * sy + m.vec.z * sz) / (md * sd)));
    const k = (1 - cosEl) / 2;
    const names = d < Math.PI * 0.125 || d > Math.PI * 1.875 ? '新月'
      : d < Math.PI * 0.375 ? '娥眉月'
      : d < Math.PI * 0.625 ? '上弦月'
      : d < Math.PI * 0.875 ? '盈凸月'
      : d < Math.PI * 1.125 ? '满月'
      : d < Math.PI * 1.375 ? '亏凸月'
      : d < Math.PI * 1.625 ? '下弦月' : '残月';
    return `月相 ${names}（照亮 ${Math.round(k * 100)}%）`;
  }

  updateLabels() {
    if (this.earthBlend > 0.5 || !this.layers.get('bodyLabels')) { this.ui.updateLabels([]); return; }
    const cam = this.solar.camera;
    const items = [];
    const logD = Math.log10(this.cam.distance);
    const p = this._lv;
    const camSpace = this._ltmp;

    for (const [id, rec] of this.solar.bodies) {
      const t = rec.body.type;
      const isMoon = !!rec.isMoon;
      if (isMoon) {
        if (!this.layers.get('moons') || logD > 9.4) continue;
      } else if (t === 'planet') { if (!this.layers.get('planets')) continue; }
      else if (t === 'dwarf') { if (!this.layers.get('dwarfs')) continue; }
      else if (t === 'minor') { if (!this.layers.get('minor')) continue; }
      else if (t === 'comet') { if (!this.layers.get('comets')) continue; }

      p.copy(rec.root.position);
      camSpace.copy(p).applyMatrix4(cam.matrixWorldInverse);
      if (camSpace.z >= 0) continue;      // 相机后方
      const v = p.project(cam);
      if (v.z > 1) continue;
      if (v.x < -1.1 || v.x > 1.1 || v.y < -1.1 || v.y > 1.1) continue;
      const isFocus = id === this.focusId;
      items.push({
        id,
        name: rec.body.name,
        x: (v.x * 0.5 + 0.5) * innerWidth,
        y: (-v.y * 0.5 + 0.5) * innerHeight,
        visible: true,
        opacity: isFocus ? 1 : (isMoon ? 0.78 : 0.82),
        cls: isMoon ? 'moon' : id === 'earth' ? 'earth' : id === 'sun' ? 'sun' : t === 'dwarf' ? 'dwarf' : t === 'minor' ? 'minor' : t === 'comet' ? 'comet' : ''
      });
    }
    // 标签防重叠：按优先级（太阳→行星→矮行星→小行星→彗星→卫星）保留，焦点始终保留
    const placed = [];
    const filtered = [];
    for (const it of items) {
      const isFocus = it.id === this.focusId;
      if (!isFocus && placed.some(p => Math.abs(p.y - it.y) < 20 && Math.abs(p.x - it.x) < 74)) continue;
      placed.push(it);
      filtered.push(it);
    }
    this.ui.updateLabels(filtered);
  }

  /** 键盘 Enter：聚焦画面中心附近最近的天体（120 px 内） */
  focusCenter() {
    const cam = this.solar.camera;
    const p = new THREE.Vector3();
    let best = null, bestD = 120;
    const cx = innerWidth / 2, cy = innerHeight / 2;
    for (const [id, rec] of this.solar.bodies) {
      if (!rec.root.visible) continue;
      p.copy(rec.root.position).project(cam);
      if (p.z > 1) continue;
      const x = (p.x * 0.5 + 0.5) * innerWidth, y = (-p.y * 0.5 + 0.5) * innerHeight;
      const d = Math.hypot(x - cx, y - cy);
      if (d < bestD) { bestD = d; best = id; }
    }
    if (best) this.focus(best);
  }

  /** 数字键快捷聚焦：0 太阳 1-8 行星（水金地火木土天海） 9 地球 */
  focusByDigit(d) {
    const order = ['sun', 'mercury', 'venus', 'earth', 'mars', 'jupiter', 'saturn', 'uranus', 'neptune', 'earth'];
    const id = order[+d === 0 ? 0 : +d === 9 ? 9 : +d];
    if (this.solar.bodies.has(id)) this.focus(id);
  }

  /** 悬停天体：最近投影点容差 24px，显示名称提示 + pointer 光标 */
  updateHover() {
    if (this.earthBlend > 0.5) {
      this.ui.setHover(null);
      this.sceneCanvas.style.cursor = this.pointer.down ? 'grabbing' : 'crosshair';
      return;
    }
    if (this.pointer.down) { this.ui.setHover(null); this.sceneCanvas.style.cursor = 'grabbing'; return; }
    const cam = this.solar.camera;
    let best = null, bestD = 24;
    const p = this._hv || (this._hv = new THREE.Vector3());
    for (const [id, rec] of this.solar.bodies) {
      if (!rec.root.visible) continue;
      p.copy(rec.root.position).project(cam);
      if (p.z > 1) continue;
      const x = (p.x * 0.5 + 0.5) * innerWidth, y = (-p.y * 0.5 + 0.5) * innerHeight;
      const d = Math.hypot(x - this.pointerHoverX, y - this.pointerHoverY);
      if (d < bestD) { bestD = d; best = { id, x, y }; }
    }
    this.sceneCanvas.style.cursor = best ? 'pointer' : '';
    this.ui.setHover(best ? { name: this.solar.bodies.get(best.id).body.name, x: best.x, y: best.y } : null);
  }

  getTime() { return this.jd; }
}
