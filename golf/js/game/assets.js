// Photo-based textures (public domain sources, see README): loaded once, shared by every hole.
import * as THREE from 'three';
import { parseGolfer } from './golfer.js';

export const tex = {};
let pending = null;

async function image(name) {
  const im = new Image();
  im.decoding = 'async';
  im.src = `./textures/${name}`;
  await im.decode();
  return im;
}

function tiled(im, srgb, renderer) {
  const t = new THREE.Texture(im);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  t.needsUpdate = true;
  return t;
}

// The foliage atlas ships as color + alpha images. Joining them by hand (instead of using one
// image with transparency) keeps leaf color in the transparent texels, so edges don't go dark.
function joinAtlas(rgb, alpha, renderer) {
  const S = rgb.naturalWidth;
  const c = document.createElement('canvas'); c.width = c.height = S;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(alpha, 0, 0);
  const a = g.getImageData(0, 0, S, S).data;
  g.drawImage(rgb, 0, 0);
  const src = g.getImageData(0, 0, S, S).data;
  const data = new Uint8Array(S * S * 4);
  for (let y = 0; y < S; y++) {
    const sr = y * S * 4, dr = (S - 1 - y) * S * 4;
    for (let x = 0; x < S * 4; x += 4) {
      data[dr + x] = src[sr + x]; data[dr + x + 1] = src[sr + x + 1]; data[dr + x + 2] = src[sr + x + 2]; data[dr + x + 3] = a[sr + x];
    }
  }
  c.width = c.height = 1; // iOS caps total canvas memory: release it right away
  const t = new THREE.DataTexture(data, S, S, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  t.needsUpdate = true;
  return t;
}

export function loadTextures(renderer) {
  if (!pending) {
    pending = (async () => {
      const model = fetch('./textures/golfer.bin').then((r) => { if (!r.ok) throw new Error('golfer model missing'); return r.arrayBuffer(); });
      const [rgb, alpha, turf, rough, turfN, roughN, sandN, body, bodyN] = await Promise.all(
        ['foliage_rgb.webp', 'foliage_a.webp', 'turf.webp', 'rough.webp', 'turf_n.webp', 'rough_n.webp', 'sand_n.webp', 'golfer.webp', 'golfer_n.webp'].map(image));
      tex.foliage = joinAtlas(rgb, alpha, renderer);
      tex.turf = tiled(turf, true, renderer); tex.rough = tiled(rough, true, renderer);
      tex.turfN = tiled(turfN, false, renderer); tex.roughN = tiled(roughN, false, renderer); tex.sandN = tiled(sandN, false, renderer);
      tex.golfer = { map: tiled(body, true, renderer), normal: tiled(bodyN, false, renderer), model: parseGolfer(await model) };
      return tex;
    })();
    pending.catch(() => { pending = null; }); // allow a retry after a failed download
  }
  return pending;
}
