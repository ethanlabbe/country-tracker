// Country outlines: unpacking data/shapes.json and asking which country a point is in. No page or network access here.

/** shapes.json keeps every border once, as a run of differences. Two neighbours share the same run. */
export function unpack({ scale, arcs, shapes }) {
  const lines = arcs.map((a) => { const out = []; for (let i = 0, x = 0, y = 0; i < a.length; i += 2) out.push([(x += a[i]) / scale, (y += a[i + 1]) / scale]); return out; });
  const ring = (r) => r.flatMap((a, i) => { const l = a >= 0 ? lines[a] : [...lines[~a]].reverse(); return i ? l.slice(1) : l; });
  const polys = Object.fromEntries(Object.entries(shapes).map(([id, v]) => [id, v.map((p) => p.map(ring))]));
  const owners = arcs.map(() => new Set()); for (const [id, v] of Object.entries(shapes)) v.flat(2).forEach((a) => owners[a >= 0 ? a : ~a].add(id));
  return { polys, borders: lines.filter((_, i) => owners[i].size > 1), coast: lines.filter((_, i) => owners[i].size === 1) };
}
/** a line without the parts the map data adds along 180 degrees and the South Pole */
export const cut = (r) => {
  const out = []; let run = [];
  for (let i = 0; i < r.length; i++) {
    const seam = i && ((Math.abs(r[i][0]) > 179.9 && Math.abs(r[i - 1][0]) > 179.9) || (r[i][1] < -84.9 && r[i - 1][1] < -84.9));
    if (seam) { if (run.length > 1) out.push(run); run = []; } run.push(r[i]);
  }
  if (run.length > 1) out.push(run); return out;
};
export const outline = (polys) => polys.flat().flatMap(cut);

const KM = 111.2;
export class Locator {
  constructor(polys) {
    this.parts = Object.entries(polys).flatMap(([id, v]) => v.map((rings) => { let w = 999, s = 999, e = -999, n = -999; for (const [x, y] of rings[0]) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); } return { id, rings, w, s, e, n }; })).sort((a, b) => (a.e - a.w) * (a.n - a.s) - (b.e - b.w) * (b.n - b.s));      // smallest first, so Vatican City is found before Italy
  }
  inside(lat, lon) {
    for (const p of this.parts) {
      if (lon < p.w || lon > p.e || lat < p.s || lat > p.n) continue; let odd = false;
      for (const r of p.rings) for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [x, y] = r[i], [a, b] = r[j]; if (y > lat !== b > lat && lon < ((a - x) * (lat - y)) / (b - y) + x) odd = !odd; }
      if (odd) return p.id;
    }
    return null;
  }
  /** [[id, km to its nearest edge]] for countries with an edge within `km`, nearest first */
  near(lat, lon, km) {
    const kx = Math.max(0.05, Math.cos((lat * Math.PI) / 180)), dy = km / KM, dx = dy / kx, best = new Map();
    for (const p of this.parts) {
      if (lon < p.w - dx || lon > p.e + dx || lat < p.s - dy || lat > p.n + dy) continue;
      for (const r of p.rings) for (let i = 1; i < r.length; i++) {
        const ax = (r[i - 1][0] - lon) * kx, ay = r[i - 1][1] - lat, bx = (r[i][0] - lon) * kx - ax, by = r[i][1] - lat - ay, L = bx * bx + by * by, u = L ? Math.max(0, Math.min(1, -(ax * bx + ay * by) / L)) : 0, d = Math.hypot(ax + u * bx, ay + u * by) * KM;
        if (d <= km && d < (best.get(p.id) ?? 1e9)) best.set(p.id, d);
      }
    }
    return [...best].sort((a, b) => a[1] - b[1]);
  }
  /** the country at a point. A beach or a ferry deck counts for the nearest coast within `km`, further out in Antarctica, where the coast is drawn roughly. */
  at(lat, lon, km = lat < -60 ? 60 : 20) { return this.inside(lat, lon) ?? this.near(lat, lon, km)[0]?.[0] ?? null; }
}

/** points -> [{ id, t, how }], how: 'sure', 'border' (within 1.5 km of a neighbour, where the outlines cannot tell) or 'flown' */
export function visitsIn(points, locator) {
  const cells = new Map(), found = new Map(), rank = { sure: 0, border: 1, flown: 2 };
  for (const p of points) { const k = `${p.lat.toFixed(2)},${p.lon.toFixed(2)},${!!p.flown}`, c = cells.get(k); if (!c || (p.t && (!c.t || p.t < c.t))) cells.set(k, p); }        // a year of fixes is mostly the same few places
  const add = (id, t, how, other) => { const o = found.get(id); if (!o || rank[how] < rank[o.how] || (how === o.how && t && (!o.t || t < o.t))) found.set(id, { id, t, how, other }); };
  for (const p of cells.values()) {
    const id = locator.at(p.lat, p.lon); if (!id) continue;
    const other = p.flown ? null : locator.near(p.lat, p.lon, 1.5).find(([i]) => i !== id)?.[0];
    add(id, p.t, p.flown ? 'flown' : other ? 'border' : 'sure', other);
  }
  return [...found.values()].sort((a, b) => rank[a.how] - rank[b.how] || (a.t || '9').localeCompare(b.t || '9'));
}
