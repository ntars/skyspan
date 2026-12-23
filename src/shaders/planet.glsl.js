import { NOISE_GLSL } from './noise.glsl.js';

// 行星表面：按天体类型分派程序化着色器，全部 GLSL 生成，无纹理素材
// uType: 0 岩石 1 气态 2 冰巨星 3 地球(贴图) 4 太阳 5 月球/卫星 6 金星 7 火星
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
    // 太阳：米粒组织 + 黑子 + 边缘增亮（自发光，不参与光照）
    float gran = fbm(p*26.0 + vec3(uTime*0.05), 5);
    float spot = smoothstep(0.46,0.72, fbm(p*4.0+uSeed,4));
    float limb = pow(1.0 - max(dot(n, vdir), 0.0), 1.6);
    col = mix(vec3(1.0,0.86,0.42), vec3(1.0,0.44,0.10), gran*0.5+0.5);
    col = mix(col, vec3(0.32,0.10,0.02), spot*0.55);
    col += limb*vec3(1.0,0.45,0.12)*0.55;
    gl_FragColor = vec4(col*1.35,1.0);
    return;
  }

  if(uType==3){
    // 地球：程序生成的等距圆柱纹理（真实海岸线 + ETOPO1 高程）+ 动态云层 + 夜面城市灯光
    vec3 tex = texture2D(uMap, vUv).rgb;
    float ocean = smoothstep(0.04, 0.18, tex.b - tex.g);
    // 云层（由独立云球负责，此处保留少量卷云）
    float cl = fbm(p*3.6 + vec3(uTime*0.006, 0.0, 0.0), 5) + 0.28*snoise(p*7.0 + vec3(3.0));
    float cloud = smoothstep(0.28, 0.68, cl) * 0.4;
    // 极冠
    float ice = smoothstep(0.82, 0.90, abs(p.y));
    vec3 surf = mix(tex, vec3(0.93,0.96,1.0), ice*0.85);
    surf = mix(surf, vec3(0.95,0.97,1.0), cloud);
    col = surf;
    // 海洋镜面高光
    vec3 h = normalize(l + vdir);
    float ndl0 = dot(n, l);
    spec = pow(max(dot(n,h),0.0), 70.0) * ocean * (1.0-cloud) * 0.65 * step(0.0, ndl0);
    // 夜面城市灯光（真实时刻晨昏线）
    float lights = texture2D(uLights, vUv).r;
    float night = smoothstep(0.09, -0.15, ndl0);
    emit = lights * night * vec3(1.0, 0.76, 0.44) * 0.22;   // 自发光项：不参与后续漫反射衰减
    // 夜间微弱散射
    col += vec3(0.01,0.02,0.05);
  } else if(uType==6){
    // 金星：浓厚的硫酸云，缓慢旋转的条纹
    float sw = fbm(vec3(p.x*3.0 + uTime*0.004, p.y*5.0, p.z*3.0) + uSeed, 5);
    float bands = sin(p.y*14.0 + sw*3.0)*0.5+0.5;
    col = mix(vec3(0.80,0.66,0.40), vec3(0.98,0.90,0.68), sw*0.5+bands*0.35);
    col = mix(col, vec3(0.72,0.58,0.34), smoothstep(0.75,0.95,abs(p.y))*0.5);
  } else if(uType==7){
    // 火星：铁锈色地表 + 暗区 + 极冠
    float terr = fbm(p*3.2+uSeed, 5);
    float dark = smoothstep(0.55,0.85, fbm(p*2.0+vec3(9.0),4));
    col = mix(vec3(0.50,0.21,0.10), vec3(0.85,0.47,0.25), terr*0.5+0.5);
    col = mix(col, vec3(0.30,0.14,0.09), dark*0.55);
    float cap = smoothstep(0.86, 0.93, abs(p.y));
    col = mix(col, vec3(0.96,0.95,0.92), cap*0.9);
  } else if(uType==1){
    // 气态巨行星：纬向条带 + 湍流 + 风暴
    float turb = fbm(p*8.0+vec3(uTime*0.004), 5);
    float bands = sin(p.y*42.0 + turb*2.4 + uSeed);
    float fine = sin(p.y*96.0 + turb*4.0)*0.5+0.5;
    col = mix(uColor, uColor2, smoothstep(-0.7,0.7,bands)*0.75 + fine*0.2);
    col *= 0.82 + 0.25*turb;
    // 大红斑（仅木星 uSpot=1）
    if(uSpot>0.5){
      float lon = atan(p.z, p.x);
      float dLon = abs(lon - (-0.55));
      float dLat = abs(p.y - (-0.36));
      float spot = smoothstep(0.42,0.12, dLat) * smoothstep(0.55,0.18, dLon);
      col = mix(col, vec3(0.72,0.27,0.14), spot*0.85);
    }
    // 极区偏暗
    col *= 1.0 - 0.25*smoothstep(0.55, 0.95, abs(p.y));
  } else if(uType==2){
    // 冰巨星：柔和的纬向条带
    float turb = fbm(p*4.0+vec3(uTime*0.002), 4);
    float b = sin(p.y*26.0 + turb*1.5)*0.5+0.5;
    col = mix(uColor, uColor2, b*0.5 + turb*0.2);
    col *= 1.0 - 0.2*smoothstep(0.6, 0.95, abs(p.y));
  } else {
    // 岩石 / 卫星：撞击坑 + 地貌起伏 + 月海
    float crater = ridged(p*13.0+uSeed, 6);
    float rough = fbm(p*30.0, 5);
    float h = crater*0.65 + rough*0.35;
    col = uColor * (0.62 + 0.62*h);
    col = mix(col, uColor2, smoothstep(0.58,0.88,h)*0.8);
    // 月海暗斑
    float maria = smoothstep(0.52,0.75, fbm(p*2.2+vec3(uSeed*0.37), 4));
    col *= 1.0 - maria*0.35;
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

// 行星环：径向程序化条带 + 缝隙（卡西尼环缝等），无贴图
export const RING_VERT = /* glsl */`
varying vec3 vPosL;
void main(){
  vPosL = position;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
}
`;
export const RING_FRAG = /* glsl */`
precision highp float;
uniform vec3 uColor;
uniform vec3 uColor2;
uniform float uInner;
uniform float uOuter;
uniform float uGap;
varying vec3 vPosL;
void main(){
  float r = length(vPosL.xy);
  float t = (r - uInner) / (uOuter - uInner);
  if(t < 0.0 || t > 1.0) discard;
  float bands = sin(t*95.0 + sin(t*23.0)*1.8)*0.5+0.5;
  float mid = sin(t*240.0+1.7)*0.5+0.5;
  float fine = sin(t*620.0)*0.5+0.5;
  float a = 0.16 + 0.36*bands + 0.16*mid + 0.07*fine;
  // 卡西尼环缝（uGap>0 时）
  if(uGap > 0.0){
    a *= 1.0 - 0.9*smoothstep(0.035, 0.0, abs(t - uGap));
    a *= 1.0 - 0.6*smoothstep(0.012, 0.0, abs(t - 0.24));
  }
  a *= smoothstep(0.0, 0.04, t) * smoothstep(1.0, 0.92, t);
  vec3 col = mix(uColor, uColor2, mid*0.6 + fine*0.25);
  col *= 0.85 + 0.3*bands;
  gl_FragColor = vec4(col, a*0.85);
}
`;

// 云层球：独立壳层，纬向漂移动画 + 晨昏线光照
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
  float alpha = smoothstep(0.42, 0.78, cl) * 0.92;
  // 光照：正面受光，边缘薄透
  float ndl = dot(n, l);
  float lit = smoothstep(-0.18, 0.25, ndl);
  float rim = pow(max(dot(n, vdir), 0.0), 2.0);
  vec3 col = vec3(1.0, 0.99, 0.97) * (0.10 + 1.05*lit) * (0.75 + 0.25*rim);
  gl_FragColor = vec4(col, alpha * (0.55 + 0.45*rim) * uFade);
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
