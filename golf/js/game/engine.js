// Single shared WebGL renderer + render loop.
import * as THREE from 'three';
import { getSettings } from '../core/store.js';
import { noteError } from '../core/errors.js';

let renderer = null, view = null, raf = 0, last = 0, canvasEl = null;
export const engine = { renderer: null, quality: 'high', time: 0, context: 0 }; // context: goes up when graphics memory was lost and is back, empty

export function qualityLevel() {
  const q = getSettings().quality;
  if (q && q !== 'auto') return q;
  const dpr = window.devicePixelRatio || 1;
  const mobile = /iPhone|iPad|Android/i.test(navigator.userAgent);
  if (!mobile) return 'high';
  return dpr >= 3 ? 'high' : 'medium';
}

export function initEngine(canvas) {
  canvasEl = canvas;
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance', stencil: false });
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; // film-like contrast and highlight roll-off
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false; // scenes request a refresh when a shadow actually changes
  engine.renderer = renderer;
  applyQuality();
  window.addEventListener('resize', resize);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && view) startLoop(); });
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); });
  // Three.js reloads what it has copies of; scenes see the new number and redraw the rest themselves
  canvas.addEventListener('webglcontextrestored', () => { engine.context++; renderer.shadowMap.needsUpdate = true; samples = []; skip = 90; });
  resize();
}
export function applyQuality() {
  if (!renderer) return;
  const q = qualityLevel();
  engine.quality = q;
  const dpr = window.devicePixelRatio || 1;
  baseRatio = q === 'high' ? Math.min(dpr, 2) : q === 'medium' ? Math.min(dpr, 1.5) : 1;
  setLevel(0);
  renderer.shadowMap.enabled = q !== 'low';
  resize();
}
// Auto detail: if frames run long, lower resolution and grass density one step at a time.
// Screens show frames in fixed steps (60, 30...), so one step may not visibly help: go all the way
// down before judging. If even the lowest level is no faster, something else is capping the frame
// rate (e.g. iOS Low Power Mode), so full detail is restored and left alone until the next launch.
const LEVELS = [[1, 1], [0.86, 0.75], [0.74, 0.5], [0.64, 0.3]];
let baseRatio = 1, level = 0, settled = false, samples = [], before = 0, skip = 0;
function setLevel(n) {
  level = n; samples = []; skip = 30;
  renderer.setPixelRatio(Math.max(0.8, baseRatio * LEVELS[n][0]));
  view?.setDetail?.(LEVELS[n][1]);
}
function watchFrameRate(ms) {
  if (settled || ms > 250 || (getSettings().quality || 'auto') !== 'auto') return;
  if (skip > 0) { skip--; return; }
  samples.push(ms);
  if (samples.length < 75) return;
  const mid = samples.sort((a, b) => a - b)[45];
  samples = [];
  if (mid <= 19.5) { before = 0; return; }
  if (!before) before = mid;
  if (level < LEVELS.length - 1) { setLevel(level + 1); resize(); return; }
  if (level && mid > before * 0.93) setLevel(0);
  settled = true; resize();
}
export function resize() {
  if (!renderer) return;
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setSize(w, h, false);
  canvasEl.style.width = w + 'px'; canvasEl.style.height = h + 'px';
  if (view?.camera) { view.camera.aspect = w / h; view.camera.updateProjectionMatrix(); }
  view?.onResize?.(w, h);
}
export function setView(v) {
  view = v;
  if (v) v.broken = false;
  before = 0; samples = []; skip = 90; // let a new scene finish compiling first
  v?.setDetail?.(LEVELS[level][1]);
  if (renderer) renderer.shadowMap.needsUpdate = true;
  if (v?.camera) { v.camera.aspect = window.innerWidth / window.innerHeight; v.camera.updateProjectionMatrix(); }
  canvasEl.style.visibility = v ? 'visible' : 'hidden';
  if (v) startLoop(); else cancelAnimationFrame(raf);
}
export function getView() { return view; }
function startLoop() {
  cancelAnimationFrame(raf);
  last = performance.now();
  const loop = (now) => {
    if (!view || view.broken || document.hidden) return;
    raf = requestAnimationFrame(loop);
    watchFrameRate(now - last);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    engine.time += dt;
    // a view that fails stops on its last picture, and says so if it can (onError), instead of failing every frame
    const v = view;
    try {
      v.update?.(dt, engine.time);
      if (view?.scene && view?.camera) renderer.render(view.scene, view.camera);
    } catch (e) { v.broken = true; if (v.onError) v.onError(e); else noteError(e, 'Drawing the background'); }
  };
  raf = requestAnimationFrame(loop);
}
