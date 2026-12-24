// Three.js 场景：天体球体（程序化/贴图着色）、轨道线、卫星、小行星带、柯伊伯带、真实亮星背景
// 坐标：Three.js Y-up 赤道坐标系（X 春分点，Y 北天极，Z = -Y_赤道），单位米
import * as THREE from 'three';
import {
  SUN, PLANETS, MOONS, DWARF_PLANETS, MINOR_BODIES, COMETS,
  ASTEROID_BELT, KUIPER_BELT
} from '../data/bodies.js';
import { getStars, bvToRGB } from '../data/stars.js';
import { AU, DEG, J2000 } from '../data/constants.js';
import { orbitPosition, sampleOrbit, mulberry32, raDecToVec, rotationAngle, eclipticToThree } from '../core/astro.js';
import { earthQuat } from '../core/orientation.js';
import { ephemeris, moonGeocentric } from '../core/ephemeris.js';
import { iauOrientation, hasIAU } from '../core/rotation.js';
import {
  PLANET_VERT, PLANET_FRAG, GLOW_VERT, GLOW_FRAG,
  RING_VERT, RING_FRAG, STARS_VERT, STARS_FRAG, TAIL_FRAG,
  CLOUD_VERT, CLOUD_FRAG, BELT_VERT, BELT_FRAG
} from '../shaders/planet.glsl.js';
import { buildEarthTextures } from './earthTexture.js';

const UP = new THREE.Vector3(0, 1, 0);

function typeOf(body) {
  if (body.id === 'sun') return 4;
  if (body.id === 'earth') return 3;
  if (body.id === 'venus') return 6;
  if (body.id === 'mars') return 7;
  if (['jupiter', 'saturn'].includes(body.id)) return 1;
  if (['uranus', 'neptune'].includes(body.id)) return 2;
  return 0;
}

const BODY_UIDS = {
  sun: 0, mercury: 1, venus: 2, earth: 3, mars: 4,
  jupiter: 5, saturn: 6, uranus: 7, neptune: 8, moon: 9
};

function atmoOf(body) {
  if (body.id === 'earth') return new THREE.Color(0.28, 0.52, 1.0).multiplyScalar(0.75);
  if (body.id === 'venus') return new THREE.Color(0.95, 0.78, 0.45).multiplyScalar(0.35);
  if (body.id === 'mars') return new THREE.Color(0.85, 0.42, 0.25).multiplyScalar(0.16);
  if (['jupiter', 'saturn'].includes(body.id)) return new THREE.Color(body.color).multiplyScalar(0.22);
  if (['uranus', 'neptune'].includes(body.id)) return new THREE.Color(body.color).multiplyScalar(0.3);
  if (body.type === 'moon') return new THREE.Color(0, 0, 0);
  return new THREE.Color(0, 0, 0);
}

export class SolarScene {
  constructor(canvas) {
    this.canvas = canvas;
    this.renderer = new THREE.WebGLRenderer({
      canvas, antialias: true, alpha: false,
      powerPreference: 'high-performance',
      logarithmicDepthBuffer: true
    });
    this.renderer.setClearColor(0x04060c, 1);
    this._dpr = Math.min(devicePixelRatio || 1, 2);
    this._renderScale = 1;
    this.renderer.setPixelRatio(this._dpr);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(48, 1, 1e-3, 1e14);
    this.startTime = performance.now();

    this.bodies = new Map();       // id -> rec
    this.orbitLines = [];          // { line, body, base }
    this.moonOrbitLines = [];      // { line, body, base }
    this.focusOrbit = 'sun';       // 当前聚焦天体：其轨道线平滑高亮
    // 近地相机相对渲染：场景整体平移 -cameraWorldPos，使近地顶点坐标保持在小量级（float32 精度）
    this.sceneShift = null;
    this._sunPos = new THREE.Vector3();
    this._tmp = new THREE.Vector3();
    this._tmpQ = new THREE.Quaternion();
    this._tmpV = new THREE.Vector3();
    this._tailDir = new THREE.Vector3(0, -1, 0);

    // 默认 1x1 黑色纹理（非贴图材质共用，避免 sampler 未绑定）
    this._blankTex = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
    this._blankTex.needsUpdate = true;
    this._glowTex = this.makeGlowTexture();   // 远处行星/矮行星/彗星的柔光标记
    const { map: earthTex, lights: earthLights } = buildEarthTextures(this.renderer.capabilities.getMaxAnisotropy());
    this.earthTex = earthTex;
    this.earthLights = earthLights;

    this.buildStars();
    this.buildBodies();
    this.buildMoons();
    this.buildBelts();
    this.buildOrbits();
    this.resize();
  }

  /** 生成径向渐变光晕贴图（远处小天体在星空中更易辨认） */
  makeGlowTexture() {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 64;
    const g = c.getContext('2d');
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.22, 'rgba(255,255,255,.62)');
    grd.addColorStop(0.5, 'rgba(255,255,255,.18)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  /** 星空：真实亮星（Hipparcos/YBSC 星表）+ 程序化暗星 + 银河带 */
  buildStars() {
    const pos = [], col = [], size = [], twk = [];
    const R = 1e12;
    const tmp = new THREE.Color();

    // 1) 真实恒星（Yale BSC5 全表 9096 颗，J2000 赤经/赤纬/星等/B-V 色指数）
    const cat = getStars();
    for (let i = 0; i < cat.length; i += 4) {
      const ra = cat[i], dec = cat[i + 1], mag = cat[i + 2], bv = cat[i + 3];
      const v = raDecToVec(ra, dec);
      pos.push(v.x * R, v.y * R, v.z * R);
      const rgb = bvToRGB(bv);
      const b = Math.max(0.02, Math.min(1, (6.6 - mag) / 8.0));
      const lum = 0.16 + 0.84 * Math.pow(b, 0.85);
      col.push(rgb[0] * lum, rgb[1] * lum, rgb[2] * lum);
      size.push(1.25 + b * b * 7.2);
      twk.push(mag < 2.2 ? 0.05 : 0.22);
    }

    // 2) 程序化暗星（按光谱色分布）
    const rnd = mulberry32(424242);
    const palette = [
      [0.72, 0.82, 1.0], [0.95, 0.95, 1.0], [1.0, 0.95, 0.82],
      [1.0, 0.82, 0.62], [1.0, 0.70, 0.50], [0.80, 0.86, 0.98]
    ];
    const N = 16000;
    for (let i = 0; i < N; i++) {
      const u = rnd() * 2 - 1, th = rnd() * Math.PI * 2;
      const s = Math.sqrt(1 - u * u);
      pos.push(R * s * Math.cos(th), R * u, R * s * Math.sin(th));
      const p = palette[(rnd() * palette.length) | 0];
      const b = 0.25 + Math.pow(rnd(), 3) * 0.75;
      col.push(p[0] * b, p[1] * b, p[2] * b);
      size.push(0.9 + Math.pow(rnd(), 5) * 2.2);
      twk.push(0.5 + rnd() * 0.5);
    }

    // 3) 银河带：沿银道面聚集的暗星
    const gp = raDecToVec(12.86, 27.13);                    // 银河北极
    const e1 = new THREE.Vector3().crossVectors(gp, UP).normalize();
    const e2 = new THREE.Vector3().crossVectors(gp, e1).normalize();
    const NB = 9000;
    for (let i = 0; i < NB; i++) {
      const l = rnd() * Math.PI * 2;
      const b = (rnd() + rnd() + rnd() - 1.5) * 0.22;        // ±19° 高斯近似
      const cb = Math.cos(b), sb = Math.sin(b);
      const x = cb * (Math.cos(l) * e1.x + Math.sin(l) * e2.x) + sb * gp.x;
      const y = cb * (Math.cos(l) * e1.y + Math.sin(l) * e2.y) + sb * gp.y;
      const z = cb * (Math.cos(l) * e1.z + Math.sin(l) * e2.z) + sb * gp.z;
      pos.push(x * R, y * R, z * R);
      const b2 = 0.14 + rnd() * 0.28;
      col.push(0.82 * b2, 0.86 * b2, 1.0 * b2);
      size.push(0.8 + rnd() * 0.9);
      twk.push(0.3 + rnd() * 0.5);
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aColor', new THREE.Float32BufferAttribute(col, 3));
    g.setAttribute('aSize', new THREE.Float32BufferAttribute(size, 1));
    g.setAttribute('aTwinkle', new THREE.Float32BufferAttribute(twk, 1));
    const m = new THREE.ShaderMaterial({
      vertexShader: STARS_VERT,
      fragmentShader: STARS_FRAG,
      uniforms: { uTime: { value: 0 } },
      // 不设 transparent：归入不透明队列并借 renderOrder=-10 最先绘制，随后天体的不透明片元覆盖星空
      transparent: false,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending
    });
    this.stars = new THREE.Points(g, m);
    this.stars.renderOrder = -10;        // 星空最先绘制（不参与对数深度缓冲，避免被天体遮挡错误）
    this.stars.frustumCulled = false;
    this.scene.add(this.stars);
  }

  makeMaterial(body) {
    const isEarth = body.id === 'earth';
    const type = typeOf(body);
    const c = new THREE.Color(body.color ?? 0x999999);
    const c2 = c.clone().offsetHSL(0.02, -0.06, type === 1 ? 0.20 : 0.12);
    return new THREE.ShaderMaterial({
      vertexShader: PLANET_VERT,
      fragmentShader: PLANET_FRAG,
      uniforms: {
        uColor:  { value: c },
        uColor2: { value: c2 },
        uCamPos: { value: new THREE.Vector3() },
        uSunPos: { value: new THREE.Vector3(0, 0, 0) },
        uAtmo:   { value: atmoOf(body) },
        uTime:   { value: 0 },
        uSeed:   { value: (body.id.length * 7.13 + body.id.charCodeAt(0) * 0.31) % 100 },
        uId:     { value: BODY_UIDS[body.id] ?? 0 },
        uLight:  { value: 1.12 },
        uSpec:   { value: isEarth ? 1 : 0 },
        uSpot:   { value: body.id === 'jupiter' ? 1 : 0 },
        uType:   { value: type },
        uMap:    { value: isEarth ? this.earthTex : this._blankTex },
        uLights: { value: isEarth ? this.earthLights : this._blankTex },
        uFade:   { value: 1 }
      }
    });
  }

  buildBodies() {
    const all = [SUN, ...PLANETS, ...DWARF_PLANETS, ...MINOR_BODIES, ...COMETS];
    for (const body of all) {
      const root = new THREE.Group();
      const rec = { body, root };
      // 转轴倾角：有 IAU 模型的天体由 tilt 四元数指向真实极轴；地球用完整 IAU 2006/2000B 定向
      const tilt = new THREE.Group();
      const iau = hasIAU(body.id) || body.id === 'earth';
      if (!iau) tilt.rotation.z = (body.tilt || 0) * DEG;
      root.add(tilt);

      const seg = body.id === 'sun' ? 96 : (body.type === 'planet' ? 96 : 40);
      const mat = this.makeMaterial(body);
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, seg, Math.max(16, seg / 2)), mat);
      mesh.scale.setScalar(body.radius);
      mesh.userData.body = body;
      tilt.add(mesh);

      // 远处光晕：行星在太阳系全景中只有几个像素，柔和光晕让它们可辨且不抢戏
      if (body.type !== 'star') {
        const sm = new THREE.SpriteMaterial({
          map: this._glowTex,
          color: new THREE.Color(body.color ?? 0xffffff),
          transparent: true, opacity: 0.5, depthWrite: false,
          blending: THREE.AdditiveBlending
        });
        const glow = new THREE.Sprite(sm);
        glow.scale.setScalar(body.radius * 6.2);
        glow.renderOrder = 2;
        root.add(glow);
        rec.glow = glow;
      }

      // 地球云层球（独立壳层 + 差速漂移动画）
      if (body.id === 'earth') {
        const cloudMat = new THREE.ShaderMaterial({
          vertexShader: CLOUD_VERT,
          fragmentShader: CLOUD_FRAG,
          uniforms: {
            uCamPos: { value: new THREE.Vector3() },
            uSunPos: { value: new THREE.Vector3(0, 0, 0) },
            uTime:   { value: 0 },
            uFade:   { value: 1 }
          },
          transparent: true,
          depthWrite: false
        });
        const clouds = new THREE.Mesh(
          new THREE.SphereGeometry(body.radius * 1.018, seg, Math.max(16, seg / 2)),
          cloudMat
        );
        clouds.renderOrder = 1;
        tilt.add(clouds);
        rec.clouds = clouds;
      }

      // 行星环（程序化条带 + 缝隙）
      if (body.ring) {
        const inner = body.radius * (body.id === 'saturn' ? 1.24 : 1.62);
        const outer = body.radius * (body.id === 'saturn' ? 2.27 : 2.02);
        const ringMat = new THREE.ShaderMaterial({
          vertexShader: RING_VERT,
          fragmentShader: RING_FRAG,
          uniforms: {
            uColor:  { value: new THREE.Color(body.id === 'saturn' ? 0xe2d2ac : 0x9fd6dc) },
            uColor2: { value: new THREE.Color(body.id === 'saturn' ? 0xb59a72 : 0x7fb6c0) },
            uInner:  { value: inner },
            uOuter:  { value: outer },
            uGap:    { value: body.id === 'saturn' ? 0.62 : 0.48 },
            uKind:   { value: body.id === 'saturn' ? 1 : 0 },
            uSunPos: { value: new THREE.Vector3() },
            uPlanetPos: { value: new THREE.Vector3() },
            uPlanetR: { value: body.radius }
          },
          transparent: true,
          side: THREE.DoubleSide,
          depthWrite: false
        });
        const ring = new THREE.Mesh(new THREE.RingGeometry(inner, outer, 192, 1), ringMat);
        ring.rotation.x = -Math.PI / 2;
        tilt.add(ring);
        rec.ring = ring;
        rec.ringMat = ringMat;
      }

      // 太阳日冕光晕（两层菲涅尔球）
      if (body.id === 'sun') {
        for (const [scale, power, gain, colHex] of [
          [1.45, 3.2, 0.55, 0xffb347],
          [2.4, 2.4, 0.16, 0xff8a2a]
        ]) {
          const glow = new THREE.Mesh(
            new THREE.SphereGeometry(body.radius * scale, 48, 24),
            new THREE.ShaderMaterial({
              vertexShader: GLOW_VERT,
              fragmentShader: GLOW_FRAG,
              uniforms: {
                uColor: { value: new THREE.Color(colHex) },
                uCamPos: { value: new THREE.Vector3() },
                uPower: { value: power },
                uGain: { value: gain },
                uTime: { value: 0 }
              },
              transparent: true,
              depthWrite: false,
              blending: THREE.AdditiveBlending
            })
          );
          root.add(glow);
        }
      }

      // 彗尾（沿远离太阳方向延伸的锥体）
      if (body.type === 'comet') {
        const geo = new THREE.ConeGeometry(1, 1, 24, 8, true);
        geo.translate(0, -0.5, 0);   // 顶点在原点，尾沿 -Y
        const tailMat = new THREE.ShaderMaterial({
          vertexShader: PLANET_VERT,
          fragmentShader: TAIL_FRAG,
          uniforms: {
            uColor: { value: new THREE.Color(body.color) },
            uTime: { value: 0 }
          },
          transparent: true,
          depthWrite: false,
          side: THREE.DoubleSide,
          blending: THREE.AdditiveBlending
        });
        const tail = new THREE.Mesh(geo, tailMat);
        tail.visible = false;
        root.add(tail);
        root.userData.tail = tail;
      }

      this.scene.add(root);
      rec.tilt = tilt; rec.mesh = mesh; rec.mat = mat; rec.iau = iau;
      this.bodies.set(body.id, rec);
    }
  }

  buildMoons() {
    const poleFor = (id) => {
      const o = iauOrientation(id, J2000);
      return o ? new THREE.Vector3(o.x, o.y, o.z) : new THREE.Vector3(0, 1, 0);
    };
    for (const moon of MOONS) {
      const mat = this.makeMaterial({ ...moon, type: 'moon' });
      const root = new THREE.Group();
      const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), mat);
      mesh.scale.setScalar(moon.radius);
      mesh.userData.body = moon;
      root.add(mesh);
      this.scene.add(root);

      // 卫星轨道面：取母星 J2000 赤道面（真实 IAU 极轴），倾角 i 相对母星赤道
      const pole = poleFor(moon.parent);
      const helper = Math.abs(pole.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      const e1 = new THREE.Vector3().crossVectors(pole, helper).normalize();
      const e2 = new THREE.Vector3().crossVectors(pole, e1).normalize();
      const poleQ = new THREE.Quaternion().setFromUnitVectors(UP, pole);
      this.bodies.set(moon.id, { body: moon, root, mesh, mat, isMoon: true, basis: { pole, e1, e2 }, poleQ });

      // 卫星轨道线（圆）
      const N = 128;
      const pts = new Float32Array((N + 1) * 3);
      const inc = (moon.i || 0) * DEG;
      const ci = Math.cos(inc), si = Math.sin(inc);
      const v = new THREE.Vector3();
      for (let k = 0; k <= N; k++) {
        const th = (k / N) * Math.PI * 2;
        const ct = Math.cos(th), st = Math.sin(th);
        v.set(0, 0, 0)
          .addScaledVector(e1, moon.a * ct)
          .addScaledVector(e2, moon.a * st * ci)
          .addScaledVector(pole, moon.a * st * si);
        pts[k * 3] = v.x; pts[k * 3 + 1] = v.y; pts[k * 3 + 2] = v.z;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pts, 3));
      const line = new THREE.Line(g, new THREE.LineBasicMaterial({
        color: moon.color, transparent: true, opacity: 0.36,
        blending: THREE.AdditiveBlending, depthWrite: false
      }));
      line.visible = false;
      this.scene.add(line);
      this.moonOrbitLines.push({ line, body: moon, base: 0.36 });
    }
  }

  buildBelts() {
    for (const belt of [ASTEROID_BELT, KUIPER_BELT]) {
      const N = belt.count;
      const pos = new Float32Array(N * 3);
      const size = new Float32Array(N);
      const omega = new Float32Array(N);   // rad / 仿真日（开普勒）
      const rnd = mulberry32(belt.seed);
      for (let i = 0; i < N; i++) {
        const r = belt.inner + (belt.outer - belt.inner) * Math.pow(rnd(), 0.7);
        const th = rnd() * Math.PI * 2;
        const inc = (rnd() - 0.5) * belt.inclination;
        const xe = r * Math.cos(th);
        const ye = r * Math.sin(th) * Math.cos(inc);
        const ze = r * Math.sin(th) * Math.sin(inc);
        const v = eclipticToThree(xe, ye, ze);
        pos[i * 3] = v.x; pos[i * 3 + 1] = v.y; pos[i * 3 + 2] = v.z;
        // 开普勒角速度：P(天) = 365.25 · a(AU)^1.5
        const aAU = r / AU;
        omega[i] = Math.PI * 2 / (365.25 * Math.pow(aAU, 1.5));
        size[i] = belt === ASTEROID_BELT ? 1.0 : 0.6;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('aOmega', new THREE.BufferAttribute(omega, 1));
      g.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
      const m = new THREE.ShaderMaterial({
        vertexShader: BELT_VERT,
        fragmentShader: BELT_FRAG,
        uniforms: {
          uPhi: { value: 0 },
          uColor: { value: new THREE.Color(belt === ASTEROID_BELT ? 0x9c9182 : 0x7a8ba8) },
          uOpacity: { value: belt === ASTEROID_BELT ? 0.16 : 0.05 }
        },
        transparent: true,
        depthWrite: false
      });
      const pts = new THREE.Points(g, m);
      pts.frustumCulled = false;
      pts.visible = false;
      this.scene.add(pts);
      if (belt === ASTEROID_BELT) this.asteroids = pts; else this.kuiper = pts;
    }
  }

  buildOrbits() {
    const all = [...PLANETS, ...DWARF_PLANETS, ...MINOR_BODIES, ...COMETS];
    for (const body of all) {
      const N = body.type === 'comet' ? 720 : 360;
      const pts = sampleOrbit(body, N);
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(pts, 3));
      const base = body.type === 'planet' ? 0.48 : body.type === 'comet' ? 0.32 : 0.30;
      const line = new THREE.Line(g, new THREE.LineBasicMaterial({
        color: body.color, transparent: true,
        opacity: base, blending: THREE.AdditiveBlending, depthWrite: false
      }));
      line.userData.bodyId = body.id;
      line.userData.kind = body.type;
      this.scene.add(line);
      this.orbitLines.push({ line, body, base });
      const rec = this.bodies.get(body.id);
      if (rec) rec.orbitLine = line;
    }
  }

  /** 每帧更新天体位置、自转、着色器 uniform */
  update(jd, cameraPos, dt = 1 / 60) {
    const t = (performance.now() - this.startTime) / 1000;
    const tmp = this._tmp, tmpQ = this._tmpQ, tmpV = this._tmpV;
    const easeK = 1 - Math.exp(-dt * 7.5);

    for (const [id, rec] of this.bodies) {
      const { root, body, mat, mesh } = rec;
      if (rec.isMoon) {
        const parent = this.bodies.get(body.parent);
        if (parent) {
          if (body.id === 'moon') {
            // 月球：astronomy-engine 真实历表（ELP 级）
            const m = moonGeocentric(jd);
            root.position.set(
              parent.root.position.x + m.vec.x,
              parent.root.position.y + m.vec.y,
              parent.root.position.z + m.vec.z
            );
            rec.moonData = m;
            // IAU WGCCRE 2015 月球定向：真实极轴 + 含 E1–E13 天平动项的本初子午线角
            const o = iauOrientation('moon', jd);
            tmpV.set(o.x, o.y, o.z);
            mesh.quaternion.setFromUnitVectors(UP, tmpV).multiply(tmpQ.setFromAxisAngle(UP, o.w));
          } else {
            // 其余卫星：在母星真实赤道面内按周期运动，倾角相对母星赤道
            const th = ((jd - J2000) / body.period) * Math.PI * 2 + (body.phase || 0);
            const inc = (body.i || 0) * DEG;
            const ci = Math.cos(inc), si = Math.sin(inc);
            const ct = Math.cos(th), st = Math.sin(th);
            const { pole, e1, e2 } = rec.basis;
            tmpV.copy(parent.root.position)
              .addScaledVector(e1, body.a * ct)
              .addScaledVector(e2, body.a * st * ci)
              .addScaledVector(pole, body.a * st * si);
            root.position.copy(tmpV);
            // 潮汐锁定：自转轴对齐母星极轴并朝向母星
            rec.mesh.quaternion.copy(rec.poleQ).multiply(tmpQ.setFromAxisAngle(UP, -th));
          }
        }
      } else if (id === 'sun') {
        root.position.set(0, 0, 0);
        const o = iauOrientation('sun', jd);
        if (o) {
          tmpV.set(o.x, o.y, o.z);
          rec.tilt.quaternion.setFromUnitVectors(UP, tmpV);
          mesh.rotation.y = o.w;
        } else {
          mesh.rotation.y = rotationAngle(body, jd);
        }
      } else {
        const v = ephemeris.positionOf(body, jd);
        root.position.set(v.x, v.y, v.z);
        if (rec.iau) {
          if (id === 'earth') {
            // 地球：IAU 2006/2000B 岁差章动 + 真恒星时（含 UT1-UTC），与地表模式/太阳下点完全一致
            rec.tilt.quaternion.copy(earthQuat(jd));
            mesh.rotation.y = 0;
          } else {
            // 行星/冥王星：IAU 真实极轴指向 + 本初子午线角 W（含逆向自转）
            const o = iauOrientation(id, jd);
            tmpV.set(o.x, o.y, o.z);
            rec.tilt.quaternion.setFromUnitVectors(UP, tmpV);
            mesh.rotation.y = o.w;
          }
        } else {
          mesh.rotation.y = rotationAngle(body, jd);
        }
        // 彗尾朝向背离太阳，长度随日心距变化
        const tail = root.userData.tail;
        if (tail) {
          const rAU = Math.max(0.2, v.r / AU);
          const active = rAU < 6;
          tail.visible = active;
          if (active) {
            const dir = tmp.set(v.x, v.y, v.z).normalize();
            tail.quaternion.setFromUnitVectors(this._tailDir, dir);
            const len = AU * 0.28 * Math.min(2.2, Math.pow(1.6 / rAU, 1.3));
            tail.scale.set(len * 0.06, len, len * 0.06);
            tail.material.uniforms.uColor.value.setHex(body.color).multiplyScalar(Math.min(1, 1.4 / rAU));
            tail.material.uniforms.uTime.value = t;
          }
        }
      }
      if (mat.uniforms.uTime) mat.uniforms.uTime.value = t;
      if (mat.uniforms.uCamPos) mat.uniforms.uCamPos.value.copy(cameraPos);
      // 光晕仅在天体很远（屏幕上是小点）时显示；靠近后收起避免淹没表面
      if (rec.glow) {
        const dx = cameraPos.x - root.position.x, dy = cameraPos.y - root.position.y, dz = cameraPos.z - root.position.z;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        const r = rec.body.radius;
        const vis = rec.mesh.visible && dist > r * 42;
        rec.glow.visible = vis;
        if (vis) {
          const k = Math.max(0, Math.min(1, (dist - r * 42) / (r * 90)));
          rec.glow.material.opacity = 0.16 + 0.4 * k;
        }
      }
      // 云层球
      if (rec.clouds) {
        const cu = rec.clouds.material.uniforms;
        cu.uTime.value = t;
        cu.uCamPos.value.copy(cameraPos);
      }
    }

    // 太阳世界坐标（场景平移时用于着色器光照方向）
    const sunRecPos = this.bodies.get('sun');
    this._sunPos.set(0, 0, 0);
    if (sunRecPos) this._sunPos.copy(sunRecPos.root.position);
    if (this.sceneShift) this._sunPos.sub(this.sceneShift);
    for (const [, rec] of this.bodies) {
      if (rec.mat && rec.mat.uniforms.uSunPos) rec.mat.uniforms.uSunPos.value.copy(this._sunPos);
      if (rec.clouds && rec.clouds.material.uniforms.uSunPos) rec.clouds.material.uniforms.uSunPos.value.copy(this._sunPos);
    }

    // 行星环：太阳/行星位置（场景平移时同步减去平移量）+ 本影
    for (const [, rec] of this.bodies) {
      if (!rec.ringMat) continue;
      const ru = rec.ringMat.uniforms;
      ru.uSunPos.value.copy(this._sunPos);
      ru.uPlanetPos.value.copy(rec.root.position);
      if (this.sceneShift) ru.uPlanetPos.value.sub(this.sceneShift);
    }

    // 星带差速旋转
    const phiDays = jd - J2000;
    if (this.asteroids) this.asteroids.material.uniforms.uPhi.value = phiDays;
    if (this.kuiper) this.kuiper.material.uniforms.uPhi.value = phiDays;
    if (this.stars && this.stars.material.uniforms) this.stars.material.uniforms.uTime.value = t;

    // 卫星轨道线跟随母星
    for (const { line, body } of this.moonOrbitLines) {
      const parent = this.bodies.get(body.parent);
      if (parent) line.position.copy(parent.root.position);
    }

    // 聚焦高亮：当前聚焦天体轨道线平滑提亮，其余轨道线略压暗
    const focusId = this.focusOrbit;
    const focusParent = this.bodies.get(focusId);
    const focusParentId = focusParent && focusParent.isMoon ? focusParent.body.parent : focusId;
    for (const { line, body, base } of this.orbitLines) {
      const target = body.id === focusParentId ? Math.min(0.95, base * 2.1) : base * 0.82;
      const cur = line.material.opacity;
      line.material.opacity = cur + (target - cur) * easeK;
    }
    for (const { line, body, base } of this.moonOrbitLines) {
      const target = (body.id === focusId || body.parent === focusId) ? Math.min(0.95, base * 2.2) : base * 0.85;
      const cur = line.material.opacity;
      line.material.opacity = cur + (target - cur) * easeK;
    }

    // 日冕光晕相机位置与脉动时间
    const sunRec = this.bodies.get('sun');
    if (sunRec) {
      sunRec.root.traverse(o => {
        if (o.material && o.material.uniforms && o.material.uniforms.uPower) {
          o.material.uniforms.uCamPos.value.copy(cameraPos);
          if (o.material.uniforms.uTime) o.material.uniforms.uTime.value = t;
        }
      });
    }

    // 星空球跟随相机（视差无穷远），并按远平面动态缩放：
    // 近地模式下星空落在远平面内可见天空；远景模式下星空位于所有可见天体之后，避免叠加遮挡
    this.stars.position.copy(cameraPos);
    const starR = Math.max(1e7, this.camera.far * 0.82);
    this.stars.scale.setScalar(starR / 1e12);
  }

  /** 设置聚焦天体（用于轨道线高亮动画），须为场景中存在的 id */
  setFocus(id) { this.focusOrbit = id; }

  /** 取天体世界坐标 */
  getWorldPosition(id, target = new THREE.Vector3()) {
    const rec = this.bodies.get(id);
    if (rec) return target.copy(rec.root.position);
    return target.set(0, 0, 0);
  }

  /** 场景平移：v 为相机世界坐标（近地模式传相机位置，常规模式传 null 复位） */
  setSceneShift(v) {
    this.sceneShift = v ? this.sceneShift ? this.sceneShift.copy(v) : v.clone() : null;
    if (v) this.scene.position.set(-v.x, -v.y, -v.z);
    else this.scene.position.set(0, 0, 0);
    this.scene.updateMatrixWorld(true);
  }

  resize(w = innerWidth, h = innerHeight) {
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h, false);
  }

  /** 帧时间自适应渲染倍率（0.5–1）：降低内部分辨率换取帧率，CSS 尺寸不变 */
  setRenderScale(k) {
    k = Math.max(0.5, Math.min(1, k));
    if (Math.abs(k - this._renderScale) < 0.005) return;
    this._renderScale = k;
    this.renderer.setPixelRatio(Math.max(0.5, this._dpr * k));
    this.renderer.setSize(innerWidth, innerHeight, false);
  }

  render() { this.renderer.render(this.scene, this.camera); }
}
