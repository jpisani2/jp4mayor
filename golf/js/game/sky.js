// Sky dome. Clouds are painted once into a texture when the hole loads, so they can be detailed
// without costing anything per frame.
import * as THREE from 'three';

const W = 3072, H = 768;

export function bakeClouds(renderer, amount, sunDir) {
  const rt = new THREE.WebGLRenderTarget(W, H, { depthBuffer: false, wrapS: THREE.RepeatWrapping, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
  const mat = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false,
    uniforms: { uAmount: { value: amount }, uSun: { value: sunDir } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      varying vec2 vUv; uniform float uAmount; uniform vec3 uSun;
      float h(vec2 p){ vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      float n(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*f*(f*(f*6.0-15.0)+10.0); return mix(mix(h(i),h(i+vec2(1,0)),f.x), mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x), f.y); }
      const mat2 R = mat2(0.8, 0.6, -0.6, 0.8);
      float dens(vec2 p){
        vec2 q = p + vec2(n(p * 1.3 + 3.1), n(p * 1.3 + 9.7)) * 0.35;
        float s = 0.0, a = 0.5, b = 0.0, c = 0.5; vec2 u = q;
        for (int i = 0; i < 7; i++) { float v = n(u); s += v * a; b += (1.0 - abs(v * 2.0 - 1.0)) * c; u = R * u * 2.03; a *= 0.5; c *= 0.52; }
        float th = mix(0.66, 0.36, uAmount);
        return smoothstep(th, th + 0.17, s * 0.78 + b * 0.2);
      }
      void main(){
        float az = vUv.x * 6.2831853, el = pow(vUv.y, 1.4) * 1.5707963;
        vec3 d = vec3(cos(az) * cos(el), sin(el), sin(az) * cos(el));
        vec2 p = d.xz / (d.y + 0.16) * 1.35 + 11.3;
        float c = dens(p), light = 1.0;
        if (c > 0.004) {
          vec2 l = normalize(uSun.xz + 1e-4) * 0.05; float sum = 0.0;
          for (int i = 1; i <= 5; i++) sum += dens(p + l * float(i));
          light = exp(-sum * 0.42) * (0.6 + 0.4 * (1.0 - c)) + 0.12;
        }
        gl_FragColor = vec4(c, clamp(light, 0.0, 1.0), 0.0, 1.0);
      }`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat); quad.frustumCulled = false;
  const scene = new THREE.Scene(); scene.add(quad);
  const prev = renderer.getRenderTarget();
  renderer.setRenderTarget(rt); renderer.render(scene, new THREE.Camera()); renderer.setRenderTarget(prev);
  quad.geometry.dispose(); mat.dispose();
  return rt;
}

export function skyMaterial(env, cloudTex, time) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { uTop: { value: env.top }, uHor: { value: env.horizon }, uGround: { value: env.groundHaze }, uSun: { value: env.sunDir }, uSunCol: { value: env.sunCol }, uTime: time, uCl: { value: cloudTex } },
    vertexShader: 'varying vec3 vD; void main(){ vD = normalize(position); vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }',
    fragmentShader: `
      uniform vec3 uTop, uHor, uGround, uSun, uSunCol; uniform float uTime; uniform sampler2D uCl;
      varying vec3 vD;
      void main(){
        vec3 d = normalize(vD); float y = d.y;
        vec3 col = mix(uHor, uTop, pow(clamp(y, 0.0, 1.0), 0.5));
        col = mix(col, uGround, smoothstep(0.0, -0.25, y));
        float hz = pow(1.0 - abs(y), 6.0);
        float toward = max(dot(normalize(vec3(d.x, 0.0, d.z) + 1e-5), normalize(vec3(uSun.x, 0.0, uSun.z) + 1e-5)), 0.0);
        col += uSunCol * hz * toward * toward * 0.22 * (1.2 - uSun.y);
        float sd = max(dot(d, uSun), 0.0);
        col += uSunCol * (pow(sd, 1600.0) * 14.0 + pow(sd, 90.0) * 0.25 + pow(sd, 9.0) * 0.14);
        if (y > 0.0) {
          float el = asin(clamp(y, 0.0, 1.0)) / 1.5707963;
          vec2 c = textureLod(uCl, vec2(atan(d.z, d.x) / 6.2831853 + uTime * 0.0003, pow(el, 0.7142857)), 0.0).rg;
          float a = c.r * smoothstep(0.015, 0.16, y);
          vec3 cc = uSunCol * (0.1 + 1.35 * c.g) + uTop * 0.4;
          cc = mix(uHor, cc, smoothstep(0.0, 0.3, y) * 0.8 + 0.2);
          cc += uSunCol * pow(sd, 8.0) * (1.1 - c.r) * 0.9;
          col = mix(col, cc, a * 0.96);
        }
        gl_FragColor = vec4(col, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

// Fog is mixed in after tone mapping, so it has to be given the already tone-mapped horizon color
export function toneMapped(color, exposure) {
  const k = exposure / 0.6, r = color.r * k, g = color.g * k, b = color.b * k;
  const f = (v) => (v * (v + 0.0245786) - 0.000090537) / (v * (0.983729 * v + 0.432951) + 0.238081);
  const x = f(0.59719 * r + 0.35458 * g + 0.04823 * b), y = f(0.076 * r + 0.90834 * g + 0.01566 * b), z = f(0.0284 * r + 0.13383 * g + 0.83777 * b);
  const c = (v) => Math.max(0, Math.min(1, v));
  return new THREE.Color(c(1.60475 * x - 0.53108 * y - 0.07367 * z), c(-0.10208 * x + 1.10813 * y - 0.00605 * z), c(-0.00327 * x - 0.07276 * y + 1.07602 * z));
}
