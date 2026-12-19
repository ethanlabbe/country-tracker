// Open elevation tiles (Terrarium format, AWS Open Data) and the pixel-art map surface drawn from them.

export const DEM = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
const hex = (s) => s.split(' ').map((c) => [0, 2, 4].map((i) => parseInt(c.slice(i, i + 2), 16)));
const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map((v) => v / 16 - 0.47);

const cache = new Map();
export function demTile(z, x, y) {
  const n = 2 ** z, k = `${z}/${((x % n) + n) % n}/${y}`;
  if (cache.has(k)) return cache.get(k);
  const p = (async () => {
    if (y < 0 || y >= n) return new Float32Array(65536);
    const r = await fetch(`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${k}.png`);
    if (!r.ok) throw new Error('elevation tile ' + r.status);
    const bmp = await createImageBitmap(await r.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
    const c = new OffscreenCanvas(256, 256).getContext('2d', { willReadFrequently: true }); c.drawImage(bmp, 0, 0);
    const d = c.getImageData(0, 0, 256, 256).data, h = new Float32Array(65536);
    for (let i = 0; i < 65536; i++) h[i] = d[i * 4] * 256 + d[i * 4 + 1] + d[i * 4 + 2] / 256 - 32768;
    return h;
  })();
  cache.set(k, p); p.catch(() => cache.delete(k));
  if (cache.size > 160) cache.delete(cache.keys().next().value);
  return p;
}

// rough tree line by latitude, in metres. Colours and forests follow it, so the Himalaya is not one white sheet.
const TREES = [[-90, -3000], [-62, -300], [-50, 1000], [-43, 1300], [-34, 2900], [-20, 4200], [0, 3900], [28, 4000], [36, 3300], [40, 3100], [44, 2400], [48, 2120], [52, 2120], [56, 1700], [62, 900], [70, 200], [90, -800]];
const treeLine = (lat) => { const i = Math.max(1, TREES.findIndex(([a]) => a >= lat)), [a, p] = TREES[i - 1], [b, q] = TREES[i]; return p + ((q - p) * (lat - a)) / (b - a); };

// ---- map surface ----------------------------------------------------------
// Each band: from this height (m) where the tree line is 2,120 m, as in the Rockies. Shadow -> light.
const SKIN = {
  day: {
    ink: hex('7d86a3')[0],                        // security paper: mint, then rose, then lilac
    bands: [[-1e9, hex('b7c9bd cbdacb dce6d5 e9eddf')], [1560, hex('a6beb6 bcd0c5 d2dfd1 e3e9da')], [2120, hex('c39fae d8bcc5 e9d4d6 f4e8e2')], [2420, hex('ac96ba c6b4ce ddcfe0 f1e9ef')], [2850, hex('a3aacb c5cce0 e2e7f0 fdfdfb')]],
    tree: hex('86a897')[0], forest: [1250, 2080],
  },
  night: {
    ink: hex('080618')[0],                        // under the UV lamp: the higher, the brighter it glows
    bands: [[-1e9, hex('0e0b27 141033 1b1642 251e58')], [1560, hex('100f30 171a44 1f2658 29356e')], [2120, hex('1d1445 35206b 543399 7a4ccb')], [2420, hex('2a1a5c 4c2c92 7f49d0 b574f5')], [2850, hex('2b3f7a 4a79b8 6fc3ea c4f6ff')]],
    tree: hex('0a1a30')[0], forest: [1250, 2080],
  },
};

export async function surfaceTile(theme, z, x, y) {
  const h = await demTile(z, x, y), S = SKIN[theme], img = new ImageData(256, 256), o = img.data;
  const m = (40075016.7 / 2 ** z / 256) * (1 / Math.cosh(Math.PI * (1 - (2 * (y + 0.5)) / 2 ** z)));
  const ex = z < 12 ? 1 + (12 - z) * 0.28 : 1, step = z >= 13 ? 100 : z >= 11 ? 200 : z >= 9 ? 500 : 0;
  const lat = (j) => (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + j / 256)) / 2 ** z))) * 180) / Math.PI;
  for (let j = 0; j < 256; j++) for (let t = treeLine(lat(j)), spread = Math.max(0.6, Math.min(2, 1 + (t - 2120) / 1900)), i = 0; i < 256; i++) {
    const k = j * 256 + i, e = h[k], w = 2120 + (h[k] - t) / spread, l = h[i ? k - 1 : k], r = h[i < 255 ? k + 1 : k], u = h[j ? k - 256 : k], d = h[j < 255 ? k + 256 : k];
    const gx = ((r - l) / ((i && i < 255 ? 2 : 1) * m)) * ex, gy = ((d - u) / ((j && j < 255 ? 2 : 1) * m)) * ex;
    const n = 1 / Math.sqrt(1 + gx * gx + gy * gy), lit = (gx * 0.56 + gy * 0.5) * n + 0.66 * n;   // light from the north-west
    const b = BAYER[(j & 3) * 4 + (i & 3)];
    let c;
    if (e <= 0 && z < 12) continue;                  // left clear: map.js paints the sea and the low land under it
    else {
      let q = 0; while (q < S.bands.length - 1 && w + b * 70 >= S.bands[q + 1][0]) q++;
      const ramp = S.bands[q][1]; c = ramp[Math.max(0, Math.min(3, Math.round(lit * 3.5 - 0.35 + b * 0.9)))];
      if (z >= 10 && w > S.forest[0] && w < S.forest[1] + b * 160 && n > 0.72) {           // little tree stamps
        const a = i & 7, s = (j + (((i >> 3) & 1) << 2)) & 7;
        if ((s === 2 && a === 3) || (s === 3 && a > 1 && a < 5) || (s === 4 && a > 0 && a < 6)) c = S.tree;
      }
      if (step && i < 255 && j < 255) {
        const s = Math.floor(e / step);
        if ((s !== Math.floor(r / step) || s !== Math.floor(d / step)) && (i + j) % 3) c = c.map((v, q) => (v * 2 + S.ink[q] * 1.3) / 3.3);
      }
    }
    o[k * 4] = c[0]; o[k * 4 + 1] = c[1]; o[k * 4 + 2] = c[2]; o[k * 4 + 3] = 255;
  }
  return createImageBitmap(img);
}
