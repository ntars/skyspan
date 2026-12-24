import { NOISE_GLSL } from './noise.glsl.js';

// 行星表面：按天体类型分派程序化着色器，全部 GLSL 生成，无纹理素材
// uType: 0 岩石 1 气态 2 冰巨星 3 地球(贴图) 4 太阳 5 月球/卫星 6 金星 7 火星
// uId: 0 太阳 / 1 水星 / 2 金星 / 3 地球 / 4 火星 / 5 木星 / 6 土星 / 7 天王星 / 8 海王星 / 9 月球
export const PLANET_VERT = /* glsl */`
varying vec2 vUv;
varying vec3 vNormalW;
varying vec3 vPosL;
varying vec3 vPosW;
void main(){
  vUv = uv;
  vPosL = position;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vec4 wp = modelMatrix * vec4(position,1.0);
  vPosW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

export const PLANET_FRAG = /* glsl */`
precision highp float;
uniform vec3 uColor;
uniform vec3 uColor2;
uniform vec3 uCamPos;
uniform vec3 uSunPos;
uniform vec3 uAtmo;
uniform float uTime;
uniform float uSeed;
uniform float uId;
uniform float uLight;
uniform float uSpec;
uniform float uSpot;
uniform int uType;
uniform sampler2D uMap;
uniform sampler2D uLights;
uniform float uFade;   // 轨道↔近地过渡透明系数（1 = 完全不透明，仅地球过渡期间 <1）
varying vec2 vUv;
varying vec3 vNormalW;
varying vec3 vPosL;
varying vec3 vPosW;
${NOISE_GLSL}

void main(){
  vec3 p = normalize(vPosL);
  vec3 n = normalize(vNormalW);
  vec3 l = normalize(uSunPos - vPosW);
  vec3 vdir = normalize(uCamPos - vPosW);
  vec3 col = uColor;
  float spec = 0.0;
  vec3 emit = vec3(0.0);

  if(uType==4){
    // 太阳：米粒组织 + 明亮活动区 + 黑子（半影/本影）+ 临边昏暗（日冕由外层光晕壳负责）
    float gran = fbm(p*28.0 + vec3(uTime*0.05, 0.0, 0.0), 5);
    float gran2 = fbm(p*70.0 + vec3(0.0, uTime*0.04, 0.0), 3);
    float actv = fbm(p*9.0 + vec3(4.0, 0.0, uSeed), 4);
    float spotN = smoothstep(0.46, 0.68, fbm(p*4.2 + uSeed, 4));
    float spot = spotN * smoothstep(0.54, 0.76, fbm(p*11.0 + uSeed*0.5, 3));
    vec3 hot = vec3(1.0, 0.95, 0.82);
    vec3 cool = vec3(1.0, 0.64, 0.20);
    col = mix(hot, cool, clamp(0.34 + gran*0.32 + gran2*0.24, 0.0, 1.0));
    col = mix(col, vec3(1.0, 0.42, 0.07), smoothstep(0.10, 0.62, actv) * 0.26);
    // 黑子：暗核 + 较浅半影
    float penumbra = smoothstep(0.42, 0.68, spotN);
    col = mix(col, vec3(0.60, 0.26, 0.06), penumbra * 0.55);
    col = mix(col, vec3(0.36, 0.12, 0.03), spot * 0.72);
    // 临边昏暗：日面边缘更暗更红
    float mu = max(dot(n, vdir), 0.0);
    col *= 0.60 + 0.40 * pow(mu, 0.55);
    col.r *= 0.92 + 0.08 * mu;
    gl_FragColor = vec4(col*1.42, 1.0);
    return;
  }

  if(uType==3){
    // 地球：真实等距圆柱纹理（NE 10m 海岸线/湖/河/冰 + ETOPO1 0.1° 高程）+ 动态光照
    // 白昼：受光面 + 海面菲涅尔/镜面高光 + 边缘蓝色大气；晨昏：暖橙散射带；夜晚：深蓝暗面 + 城市灯光自发光
    vec3 tex = texture2D(uMap, vUv).rgb;
    float ocean = smoothstep(0.045, 0.17, tex.b - tex.g);
    float ice = smoothstep(0.82, 0.90, abs(p.y));
    float cl = fbm(p*3.6 + vec3(uTime*0.006, 0.0, 0.0), 5) + 0.28*snoise(p*7.0 + vec3(3.0));
    float cloud = smoothstep(0.28, 0.68, cl) * 0.36;
    vec3 surf = mix(tex, vec3(0.93,0.96,1.0), ice*0.85);
    surf = mix(surf, vec3(0.95,0.97,1.0), cloud);
    float ndl = dot(n, l);
    float day = smoothstep(-0.12, 0.14, ndl);
    float sunUp = max(ndl, 0.0);
    vec3 lit = surf * (0.028 + 1.08 * pow(sunUp + 0.0001, 0.78) * smoothstep(-0.06, 0.12, ndl));
    // 晨昏带：日出/日落的暖橙红散射（海面稍弱）
    float term = exp(-pow((ndl + 0.015) / 0.088, 2.0));
    vec3 twilight = vec3(1.0, 0.42, 0.16) * term * (1.0 - ocean*0.35) * (0.15 + 0.22*ocean);
    // 海面：掠射角反射天空蓝 + 太阳镜面高光
    vec3 h = normalize(l + vdir);
    float fres = pow(1.0 - max(dot(n, vdir), 0.0), 4.0);
    vec3 seaRefl = vec3(0.10, 0.26, 0.52) * (0.20 + 0.80*day);
    lit = mix(lit, seaRefl, ocean * fres * 0.60);
    spec = pow(max(dot(n, h), 0.0), 110.0) * ocean * (1.0 - cloud) * (0.50 + 0.90*day) * smoothstep(0.0, 0.08, ndl) * 1.35;
    // 夜面城市灯光：真实城市/建成区权重，暖色核心 + 较冷外围
    float l0 = texture2D(uLights, vUv).r;
    float nightK = smoothstep(0.05, -0.13, ndl);
    vec3 lamp = mix(vec3(1.0, 0.62, 0.28), vec3(1.0, 0.86, 0.62), smoothstep(0.25, 0.85, l0));
    emit = l0 * nightK * lamp * (0.85 + 1.55 * l0);
    // 大气边缘（Rayleigh 近似）：昼面蓝、晨昏暖橙
    float rim = pow(1.0 - max(dot(n, vdir), 0.0), 3.0);
    vec3 atmo = mix(vec3(0.26, 0.52, 0.98), vec3(0.95, 0.42, 0.16), clamp(term*0.85, 0.0, 1.0));
    col = lit + twilight + spec + emit + rim * atmo * (0.08 + 0.55*smoothstep(-0.18, 0.35, ndl));
    gl_FragColor = vec4(col, uFade);
    return;
  }

  if(uType==6){
    // 金星：浓厚硫酸云，Y 形超旋转条带 + 极区暗冠，柔和奶油黄
    float sw = fbm(vec3(p.x*2.6 + uTime*0.003, p.y*4.6, p.z*2.6) + uSeed, 5);
    float chev = fbm(vec3(p.x*4.0 - abs(p.y)*2.6, p.y*7.0, p.z*4.0) + sw*0.7, 4);
    float yband = sin(p.y*11.0 + chev*4.0)*0.5+0.5;
    col = mix(vec3(0.78, 0.63, 0.36), vec3(0.98, 0.90, 0.68), sw*0.42 + yband*0.34 + 0.16);
    col = mix(col, vec3(0.70, 0.56, 0.33), smoothstep(0.72, 0.95, abs(p.y))*0.55);
    col += vec3(0.055, 0.045, 0.02) * smoothstep(0.40, 0.90, fbm(p*8.0 + 2.0, 3));
  } else if(uType==7){
    // 火星：铁锈/赭石色 + 低反照率暗区（玄武岩）+ 极冠 + 水手谷式赤道暗纹
    float terr = fbm(p*3.1 + uSeed, 5);
    float dark = smoothstep(0.08, 0.55, fbm(p*1.9 + vec3(9.0, 2.0, 4.0), 4));
    float fine = fbm(p*9.0 + vec3(1.0), 4);
    vec3 rustA = vec3(0.56, 0.26, 0.12), rustB = vec3(0.86, 0.50, 0.27), basalt = vec3(0.33, 0.20, 0.14);
    col = mix(rustA, rustB, terr*0.5 + 0.5);
    col = mix(col, basalt, dark*0.56);
    float canyon = smoothstep(0.62, 0.86, fbm(vec3(p.x*5.0, p.y*20.0, p.z*2.0), 3)) * smoothstep(0.30, 0.05, abs(p.y + 0.12));
    col = mix(col, vec3(0.38, 0.19, 0.10), canyon*0.42);
    float capN = smoothstep(0.945, 0.978, p.y + fine*0.012);
    float capS = smoothstep(0.95, 0.982, -p.y + fine*0.012);
    col = mix(col, vec3(0.97, 0.96, 0.93), clamp(capN + capS, 0.0, 1.0));
    col *= 0.92 + 0.14*fine;
  } else if(uType==1){
    // 气态巨行星：湍流扭曲的纬向带纹 + 风暴
    float turb = fbm(p*7.0 + vec3(uTime*0.004), 4);
    float fineT = fbm(p*18.0 + turb, 3);
    float lat = p.y + turb*0.035 + fineT*0.012;
    if(uId > 4.5 && uId < 5.5){
      // 木星：奶油/赭褐交替条带 + 灰蓝极区 + 大红斑椭圆涡旋
      float b1 = sin(lat*23.0 + 0.4)*0.5 + 0.5;
      float b2 = sin(lat*47.0 + 1.7)*0.5 + 0.5;
      float b3 = sin(lat*95.0 + 0.9)*0.5 + 0.5;
      vec3 cream = vec3(0.93, 0.84, 0.68);
      vec3 ochre = vec3(0.74, 0.46, 0.23);
      vec3 rust  = vec3(0.60, 0.32, 0.17);
      vec3 zone = mix(ochre, cream, smoothstep(0.25, 0.78, b1));
      zone = mix(zone, rust, b2*0.30);
      zone = mix(zone, cream, b3*0.14);
      float beltDark = smoothstep(0.35, 0.9, sin(lat*12.0 + 0.6)*0.5 + 0.5);
      zone *= 1.0 - 0.16*beltDark;
      float pole = smoothstep(0.62, 0.96, abs(p.y));
      zone = mix(zone, vec3(0.42, 0.44, 0.50), pole*0.62);
      float lon = atan(p.z, p.x);
      float dLon = abs(lon - (-0.55));
      float dLat = abs(p.y - (-0.35));
      float oval = smoothstep(0.20, 0.05, dLat + dLon*0.10) * smoothstep(0.52, 0.25, dLon);
      float swirl = 0.5 + 0.5*sin(atan(p.y + 0.35, (lon + 0.55)*0.35)*6.0 + dLat*38.0);
      vec3 grs = mix(vec3(0.70, 0.26, 0.14), vec3(0.88, 0.44, 0.24), swirl*0.5 + 0.2);
      zone = mix(zone, grs, oval*0.92);
      col = zone * (0.86 + 0.22*turb + 0.06*fineT);
    } else if(uId > 5.5 && uId < 6.5){
      // 土星：柔和金赭条带 + 北极六边形急流暗环
      float b1 = sin(lat*17.0 + 0.3)*0.5 + 0.5;
      float b2 = sin(lat*37.0 + 1.1)*0.5 + 0.5;
      vec3 pale = vec3(0.93, 0.86, 0.70);
      vec3 gold = vec3(0.80, 0.67, 0.44);
      vec3 tanC = vec3(0.68, 0.54, 0.34);
      col = mix(tanC, gold, b1*0.65 + 0.20);
      col = mix(col, pale, smoothstep(0.35, 0.9, b2)*0.42);
      float pole = smoothstep(0.70, 0.97, abs(p.y));
      col = mix(col, vec3(0.55, 0.58, 0.60), pole*0.55);
      float ang = atan(p.z, p.x)*6.0;
      float hexd = length(vec2(cos(ang)*0.50, (p.y - 0.93)*2.4));
      float hex = smoothstep(0.88, 0.95, p.y) * smoothstep(0.62, 0.30, hexd);
      col = mix(col, vec3(0.44, 0.50, 0.57), hex*0.42);
      col *= 0.90 + 0.16*turb;
    } else {
      float bands = sin(p.y*42.0 + turb*2.4 + uSeed);
      float fine = sin(p.y*96.0 + turb*4.0)*0.5 + 0.5;
      col = mix(uColor, uColor2, smoothstep(-0.7, 0.7, bands)*0.75 + fine*0.2);
      col *= 0.82 + 0.25*turb;
      col *= 1.0 - 0.25*smoothstep(0.55, 0.95, abs(p.y));
    }
  } else if(uType==2){
    // 冰巨星
    float turb = fbm(p*3.2 + vec3(uTime*0.002), 4);
    if(uId > 6.5 && uId < 7.5){
      // 天王星：均质淡青 + 微弱纬向带 + 极区亮冠
      float b = sin(p.y*22.0 + turb*0.8)*0.5 + 0.5;
      col = mix(vec3(0.62, 0.84, 0.88), vec3(0.72, 0.90, 0.93), b*0.7 + turb*0.15);
      col = mix(col, vec3(0.79, 0.93, 0.95), smoothstep(0.55, 0.95, p.y)*0.50);
      col *= 0.94 + 0.10*turb;
    } else {
      // 海王星：深蓝 + 大暗斑 + 白色甲烷卷云
      float b = sin(p.y*18.0 + turb*1.2)*0.5 + 0.5;
      col = mix(vec3(0.14, 0.28, 0.68), vec3(0.28, 0.46, 0.86), b*0.65 + turb*0.18);
      float lon = atan(p.z, p.x);
      float dLon = abs(lon - 0.9), dLat = abs(p.y + 0.32);
      float gds = smoothstep(0.26, 0.08, dLat + dLon*0.12) * smoothstep(0.60, 0.30, dLon);
      col = mix(col, vec3(0.06, 0.12, 0.36), gds*0.82);
      float cir = smoothstep(0.62, 0.82, fbm(vec3(p.x*3.0, p.y*22.0, p.z*3.0) + turb, 4));
      col = mix(col, vec3(0.86, 0.93, 1.0), cir*0.42);
      col *= 0.92 + 0.12*turb;
    }
  } else {
    // 岩石行星 / 卫星 / 矮行星 / 小行星：撞击坑 + 起伏 + 月海（月球用大尺度暗海与高地）
    float crater = ridged(p*13.0 + uSeed, 6);
    float rough = fbm(p*30.0, 5);
    float h = crater*0.62 + rough*0.38;
    col = uColor * (0.60 + 0.66*h);
    col = mix(col, uColor2, smoothstep(0.58, 0.88, h)*0.8);
    if(uId > 8.5 && uId < 9.5){
      float mariaM = smoothstep(0.42, 0.68, fbm(p*1.8 + vec3(4.2, 1.3, 7.7), 4));
      col = mix(col, vec3(0.31, 0.32, 0.35), mariaM*0.58);
      col = mix(col, vec3(0.80, 0.79, 0.77), smoothstep(0.55, 0.90, h)*0.18);
    } else {
      float maria = smoothstep(0.48, 0.72, fbm(p*2.0 + vec3(uSeed*0.37), 4));
      col *= 1.0 - maria*0.32;
    }
    // 新鲜撞击坑的明亮辐射纹
    float rays = smoothstep(0.68, 0.88, ridged(p*22.0 + uSeed*1.7, 4));
    col += uColor * rays * 0.10;
  }

  // 光照：太阳位于 uSunPos（世界坐标），漫反射 + 环境光
  float ndl = dot(n, l);
  float diff = smoothstep(-0.06, 0.32, ndl) * uLight;
  float amb = 0.035;
  col = col * (amb + diff) + vec3(spec) + emit;

  // 边缘大气散射（被太阳照亮的一侧）
  float rim = pow(1.0 - max(dot(n, vdir), 0.0), 3.0);
  col += rim * uAtmo * (0.18 + 0.9*max(ndl, 0.0));

  gl_FragColor = vec4(col, uFade);
}
`;

export const STAR_FRAG = /* glsl */`
precision highp float;
uniform float uTime;
varying vec3 vPosL;
${NOISE_GLSL}
void main(){
  vec3 p=normalize(vPosL);
  float g=fbm(p*18.0+vec3(uTime*0.02),5);
  float s=smoothstep(0.35,0.8,fbm(p*6.0,4));
  vec3 col=mix(vec3(1.0,0.85,0.45),vec3(1.0,0.35,0.05),g*0.5+0.5);
  col=mix(col,vec3(0.5,0.14,0.02),s*0.6);
  gl_FragColor=vec4(col*1.4,1.0);
}
`;

// 日冕光晕：菲涅尔边缘，叠加混合
export const GLOW_VERT = /* glsl */`
varying vec3 vNormalW;
varying vec3 vPosW;
void main(){
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vec4 wp = modelMatrix * vec4(position,1.0);
  vPosW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
export const GLOW_FRAG = /* glsl */`
precision highp float;
uniform vec3 uColor;
uniform vec3 uCamPos;
uniform float uPower;
uniform float uGain;
uniform float uTime;
varying vec3 vNormalW;
varying vec3 vPosW;
void main(){
  vec3 n = normalize(vNormalW);
  vec3 vdir = normalize(uCamPos - vPosW);
  float rim = pow(1.0 - abs(dot(n, vdir)), uPower);
  // 缓慢呼吸的日冕脉动 + 细碎射线感
  float pulse = 1.0 + 0.055*sin(uTime*0.85);
  float rays = 1.0 + 0.04*sin(uTime*1.7 + vPosW.x*0.0000004 + vPosW.y*0.0000003);
  gl_FragColor = vec4(uColor * rim * uGain * pulse * rays, rim * uGain * pulse);
}
`;

// 行星环：径向真实结构（C/B/A 环 + 卡西尼缝 + 恩克缝）+ 受光/背光 + 行星本影（土星环影）
export const RING_VERT = /* glsl */`
varying vec3 vPosL;
varying vec3 vPosW;
void main(){
  vPosL = position;
  vec4 wp = modelMatrix * vec4(position,1.0);
  vPosW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
export const RING_FRAG = /* glsl */`
precision highp float;
uniform vec3 uColor;
uniform vec3 uColor2;
uniform float uInner;
uniform float uOuter;
uniform float uGap;
uniform float uKind;       // 1 = 土星（详细环系）；0 = 其它窄环
uniform vec3 uSunPos;
uniform vec3 uPlanetPos;
uniform float uPlanetR;
varying vec3 vPosL;
varying vec3 vPosW;
void main(){
  float r = length(vPosL.xy);
  float t = (r - uInner) / (uOuter - uInner);
  if(t < 0.0 || t > 1.0) discard;
  float fine = 0.5 + 0.5*sin(t*520.0 + sin(t*137.0)*2.0);
  float bands = 0.5 + 0.5*sin(t*63.0 + sin(t*17.0)*1.6);
  float a; vec3 col;
  if(uKind > 0.5){
    // 土星：0–0.22 C 环（暗）、0.22–0.575 B 环（最亮）、0.575–0.60 卡西尼缝、0.60–0.90 A 环（含 0.855 恩克缝）、0.965 F 环
    float cRing = smoothstep(0.0, 0.03, t) * (1.0 - smoothstep(0.20, 0.235, t));
    float bRing = smoothstep(0.215, 0.255, t) * (1.0 - smoothstep(0.555, 0.578, t));
    float aRing = smoothstep(0.578, 0.605, t) * (1.0 - smoothstep(0.90, 0.925, t));
    a = cRing*0.22*(0.45 + 0.55*bands)
      + bRing*(0.56 + 0.38*bands)*(0.74 + 0.26*fine)
      + aRing*(0.56 + 0.30*bands)*(0.80 + 0.20*fine);
    a *= 1.0 - 0.94*smoothstep(0.026, 0.0, abs(t - 0.585));
    a *= 1.0 - 0.80*smoothstep(0.010, 0.0, abs(t - 0.855));
    a += 0.34*smoothstep(0.005, 0.0, abs(t - 0.968));
    vec3 bright = mix(uColor2, uColor, clamp(bRing*0.68 + bands*0.22, 0.0, 1.0));
    col = bright * (0.80 + 0.34*bands) * (0.90 + 0.12*fine);
    // 环边缘与薄环略透明
    a *= smoothstep(0.0, 0.015, t) * (1.0 - smoothstep(0.985, 1.0, t));
  } else {
    // 天王星等窄暗环
    a = 0.10 + 0.32*bands;
    a *= 1.0 - 0.85*smoothstep(0.05, 0.0, abs(t - uGap));
    a *= smoothstep(0.0, 0.06, t) * (1.0 - smoothstep(0.92, 1.0, t));
    col = mix(uColor, uColor2, bands*0.6);
  }
  // 行星本影：环点落在行星背光圆柱内时压暗（晨昏线附近半影过渡）
  vec3 toSun = uSunPos - vPosW;
  float tSun = dot(uPlanetPos - vPosW, toSun) / max(1e-6, dot(toSun, toSun));
  float shadow = 0.0;
  if(tSun > 0.0){
    vec3 cp = vPosW + toSun * tSun;
    float d = length(cp - uPlanetPos) / max(1.0, uPlanetR);
    shadow = smoothstep(1.06, 0.92, d);
  }
  col *= mix(1.0, 0.13, shadow);
  gl_FragColor = vec4(col, clamp(a, 0.0, 1.0) * mix(1.0, 0.72, shadow));
}
`;

// 云层球：独立壳层，纬向漂移动画 + 昼/晨昏/夜三态光照
export const CLOUD_VERT = /* glsl */`
varying vec3 vNormalW;
varying vec3 vPosL;
varying vec3 vPosW;
void main(){
  vPosL = position;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  vec4 wp = modelMatrix * vec4(position,1.0);
  vPosW = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;
export const CLOUD_FRAG = /* glsl */`
precision highp float;
uniform vec3 uCamPos;
uniform vec3 uSunPos;
uniform float uTime;
uniform float uFade;   // 轨道↔近地过渡透明系数
varying vec3 vNormalW;
varying vec3 vPosL;
varying vec3 vPosW;
${NOISE_GLSL}
void main(){
  vec3 p = normalize(vPosL);
  vec3 n = normalize(vNormalW);
  vec3 l = normalize(uSunPos - vPosW);
  vec3 vdir = normalize(uCamPos - vPosW);
  // 纬向漂移（赤道快、高纬慢的差速风）+ 湍流演化
  float drift = uTime * 0.0045;
  vec3 pw = vec3(p.x*cos(drift) - p.z*sin(drift), p.y, p.x*sin(drift) + p.z*cos(drift));
  float c1 = fbm(pw*3.2 + vec3(uTime*0.004, 0.0, 0.0), 5);
  float c2 = snoise(pw*7.5 + vec3(3.0, uTime*0.006, 0.0)) * 0.35;
  float band = 0.55 + 0.45*sin(p.y*6.0 + c1*3.0);   // 信风带结构
  float cl = (c1 + c2) * band + 0.12;
  float alpha = smoothstep(0.40, 0.76, cl) * 0.94;
  // 昼面洁白、晨昏暖橙、夜面深蓝灰（保留微弱轮廓）
  float ndl = dot(n, l);
  float lit = smoothstep(-0.20, 0.26, ndl);
  float term = exp(-pow((ndl + 0.01) / 0.13, 2.0));
  vec3 col = mix(vec3(0.05, 0.075, 0.13), vec3(1.0, 0.985, 0.97), lit);
  col = mix(col, vec3(1.0, 0.50, 0.27), term*0.52);
  float rim = pow(max(dot(n, vdir), 0.0), 2.0);
  col *= 0.70 + 0.35*rim;
  gl_FragColor = vec4(col, alpha * (0.68 + 0.32*rim) * uFade);
}
`;

// 星带：开普勒差速旋转（角速度按轨道半径，随仿真时刻演化）
export const BELT_VERT = /* glsl */`
attribute float aSize;
attribute float aOmega;   // rad / day（仿真日）
uniform float uPhi;       // 当前仿真日距 J2000
varying float vDepth;
void main(){
  float ang = -uPhi * aOmega;           // 负号：与行星公转方向一致
  float ca = cos(ang), sa = sin(ang);
  vec3 p = vec3(position.x*ca + position.z*sa, position.y, -position.x*sa + position.z*ca);
  vec4 mv = modelViewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  gl_PointSize = aSize;
  vDepth = -mv.z;
}
`;
export const BELT_FRAG = /* glsl */`
precision highp float;
uniform vec3 uColor;
uniform float uOpacity;
varying float vDepth;
void main(){
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c) * 2.0;
  float a = smoothstep(1.0, 0.25, d) * uOpacity;
  gl_FragColor = vec4(uColor, a);
}
`;

// 星空：每点独立大小与颜色，圆形柔边辉光 + 轻微闪烁（亮星几乎不闪）
export const STARS_VERT = /* glsl */`
attribute float aSize;
attribute vec3 aColor;
attribute float aTwinkle;
uniform float uTime;
varying vec3 vColor;
void main(){
  float tw = 1.0 + aTwinkle * (0.22 * sin(uTime * (1.2 + aTwinkle * 2.2) + position.x * 0.001));
  vColor = aColor * tw;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
  gl_PointSize = aSize * tw;
}
`;
export const STARS_FRAG = /* glsl */`
precision highp float;
varying vec3 vColor;
void main(){
  vec2 c = gl_PointCoord - 0.5;
  float d = length(c) * 2.0;
  float a = smoothstep(1.0, 0.0, d);
  a *= a;
  float core = smoothstep(0.38, 0.0, d);
  gl_FragColor = vec4(vColor * (a + core*0.7), a);
}
`;

// 彗尾：沿局部 -Y 方向延伸的锥形，离核越远越淡 + 等离子尾闪烁
export const TAIL_FRAG = /* glsl */`
precision highp float;
uniform vec3 uColor;
uniform float uTime;
varying vec3 vPosL;
void main(){
  float t = clamp(-vPosL.y, 0.0, 1.0);
  float flick = 0.85 + 0.15 * sin(uTime * 2.1 + vPosL.y * 46.0) * sin(uTime * 3.7 + vPosL.y * 17.0);
  float width = (0.012 + 0.11*t) * flick;
  float r = length(vPosL.xz);
  float a = smoothstep(width, 0.0, r) * pow(1.0 - t, 1.6) * flick;
  gl_FragColor = vec4(uColor * a * 1.4, a);
}
`;
