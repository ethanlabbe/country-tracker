import * as ml from '../vendor/maplibre-gl.mjs';
import { surfaceTile } from './terrain.js';
import { outline, cut } from './shapes.js';

const INK = {
  day: { water: '#c3d8e2', shore: '#4d7396', border: '#7f87a6', off: '#eceade', dots: '#ffffff', on: '#1d2440', halo: '#fffdf2' },
  night: { water: '#17205c', shore: '#5f74e6', border: '#544f9e', off: '#070518', dots: '#ffffff', on: '#ffffff', halo: '#0b0820' },
};
/** the stamp ink of each continent, as style.css has it for the theme that is on */
const CONTINENTS = ['Africa', 'Asia', 'Europe', 'North America', 'South America', 'Oceania', 'Antarctica'], slug = (c) => c.toLowerCase().replace(' ', '-');
const stampInks = () => { const s = getComputedStyle(document.documentElement); return CONTINENTS.flatMap((c) => [c, s.getPropertyValue(`--ink-${slug(c)}`).trim()]); };
ml.addProtocol('surface', async ({ url }) => {
  const [theme, z, x, y] = url.slice('surface://'.length).split('/');
  return { data: await surfaceTile(theme, +z, +x, +y) };
});

const style = (theme, globe) => {
  const c = INK[theme];
  return {
    version: 8, projection: { type: globe ? 'globe' : 'mercator' },
    sources: {
      surface: { type: 'raster', tiles: [`surface://${theme}/{z}/{x}/{y}`], tileSize: 256, maxzoom: 13, attribution: '<a href="https://registry.opendata.aws/terrain-tiles/">Terrain Tiles</a>' },
      omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
      land: { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, promoteId: 'id', tolerance: 0.2, attribution: '<a href="https://www.naturalearthdata.com/">Natural Earth</a>' },
      borders: { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, tolerance: 0.2 },
      picked: { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, tolerance: 0.1 },
    },
    layers: [
      { id: 'paper', type: 'background', paint: { 'background-color': c.water } },
      // the relief is clear at sea level and below: this keeps dry land down there, as around the Caspian, from looking flooded
      { id: 'lowland', type: 'fill', source: 'land', paint: { 'fill-antialias': false, 'fill-color': theme === 'day' ? '#dce6d5' : ['interpolate', ['linear'], ['zoom'], 3, '#0a081a', 7, '#141033'] } },
      { id: 'surface', type: 'raster', source: 'surface', paint: { 'raster-resampling': 'nearest', 'raster-fade-duration': 0, 'raster-brightness-max': theme === 'day' ? 1 : ['interpolate', ['linear'], ['zoom'], 3, 0.5, 7, 1] } },
      { id: 'off', type: 'fill', source: 'land', paint: { 'fill-color': c.off, 'fill-antialias': false, 'fill-opacity': ['case', ['boolean', ['feature-state', 'listed'], false], 0, theme === 'day' ? 0.72 : 0.85] } },
      { id: 'been', type: 'fill', source: 'land', paint: { 'fill-color': ['match', ['to-string', ['feature-state', 'land']], ...stampInks(), c.on], 'fill-antialias': false, 'fill-opacity': ['case', ['boolean', ['feature-state', 'done'], false], theme === 'day' ? 0.72 : 0.8, 0] } },
      { id: 'been-dots', type: 'fill', source: 'land', paint: { 'fill-pattern': 'dots', 'fill-antialias': false, 'fill-opacity': ['case', ['boolean', ['feature-state', 'done'], false], 0.4, 0] } },
      { id: 'border', type: 'line', source: 'borders', filter: ['==', ['get', 'kind'], 'border'], paint: { 'line-color': c.border, 'line-width': ['interpolate', ['linear'], ['zoom'], 0, 1.6, 4, 2.4, 8, 4] } },
      { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', paint: { 'fill-color': c.water, 'fill-antialias': false } },
      // from far away the coast comes from our own outlines: the tiles have a seam along 180 degrees
      { id: 'coast', type: 'line', source: 'borders', maxzoom: 6, filter: ['==', ['get', 'kind'], 'coast'], paint: { 'line-color': c.shore, 'line-width': ['interpolate', ['linear'], ['zoom'], 0, 1.4, 6, 2.4] } },
      { id: 'shore', type: 'line', source: 'omt', 'source-layer': 'water', minzoom: 6, filter: ['==', ['get', 'class'], 'ocean'], paint: { 'line-color': c.shore, 'line-width': 2.4 } },
      { id: 'picked-halo', type: 'line', source: 'picked', layout: { 'line-join': 'round' }, paint: { 'line-color': c.halo, 'line-width': 6 } },
      { id: 'picked', type: 'line', source: 'picked', layout: { 'line-join': 'round' }, paint: { 'line-color': c.on, 'line-width': 3 } },
      { id: 'place', type: 'circle', source: 'omt', 'source-layer': 'place', paint: { 'circle-radius': 0, 'circle-opacity': 0 } },
    ],
  };
};
/** the pixel texture on visited countries */
function dots(theme) {
  const n = parseInt(INK[theme].dots.slice(1), 16), d = new Uint8Array(8 * 8 * 4);
  for (const [x, y] of [[1, 1], [2, 1], [5, 5], [6, 5]]) d.set([n >> 16, (n >> 8) & 255, n & 255, 255], (y * 8 + x) * 4);
  return { width: 8, height: 8, data: d };
}

// a flag on a little mound: stands on countries too small to colour in
const PIN = '<svg viewBox="0 0 13 14" width="26" height="28" shape-rendering="crispEdges" aria-hidden="true">'
  + '<g class="pin-dot"><path class="pin-ink" d="M4 8h5v1h1v4H9v1H4v-1H3V9h1z"/><path class="pin-body" d="M4 9h5v4H4z"/></g>'
  + '<g class="pin-flag"><path class="pin-ink" d="M4 0h9v7H6v5h3v2H2v-2h2z"/><path class="pin-cloth" d="M6 1h6v5H6z"/><path class="pin-pole" d="M5 1h1v12H5zM3 12h5v1H3z"/></g></svg>';

/** [west, south, east, north] around these places through the shortest way round the globe. East can pass 180. */
export function frame(places) {
  const x = places.map((p) => (p.lon + 360) % 360).sort((a, b) => a - b); let gap = -1, start = 0;
  x.forEach((v, i) => { const g = i + 1 < x.length ? x[i + 1] - v : x[0] + 360 - v; if (g > gap) { gap = g; start = x[(i + 1) % x.length]; } });
  if (start > 180) start -= 360; const mid = start + (360 - gap) / 2;
  const europe = places.length > 1 && places.every((p) => p.continent === 'Europe');           // or Siberia would push the rest into a corner
  const b = places.map(({ id, box }) => { const [w, s, e, n] = europe && id === 'ru' ? [28, 43, 58, 69] : box; const t = Math.round((mid - (w + e) / 2) / 360) * 360; return [w + t, s, e + t, n]; });
  const out = [Math.min(...b.map((v) => v[0])), Math.max(-84, Math.min(...b.map((v) => v[1]))), Math.max(...b.map((v) => v[2])), Math.min(83, Math.max(...b.map((v) => v[3])))];
  if (out[2] - out[0] > 300) return [-170, Math.max(out[1], places.some((p) => p.box[1] < -80) ? -82 : -57), 190, Math.min(out[3], 78)];
  return out;
}
const EARTH = 40075;   // km around

export class CountryMap {
  constructor(el, { theme, globe, shapes, locator, onSelect, onFail }) {
    this.onSelect = onSelect; this.marks = new Map(); this.names = []; this.theme = theme; this.globe = globe; this.places = [];
    const small = matchMedia('(max-width: 820px), (max-height: 520px) and (pointer: coarse)').matches; this.small = small;
    this.setOutlines({ shapes, locator });
    el.classList.toggle('space', globe);
    this.map = new ml.Map({
      container: el, style: style(theme, globe), center: [11, 25], zoom: 1, maxPitch: 60, minZoom: -1, maxZoom: 13,
      // the usual limit fills the height of the window with the world, which on a phone cuts off most of it
      transformConstrain: (c, zoom) => ({ center: new ml.LngLat(c.lng, Math.max(-82, Math.min(82, c.lat))), zoom: Math.max(zoom, -0.7) }),
      pixelRatio: small ? 0.75 : 0.5, canvasContextAttributes: { antialias: false }, attributionControl: { compact: true }, fadeDuration: 0,
    });
    this.map.on('styleimagemissing', (e) => { if (e.id === 'dots' && !this.map.hasImage('dots')) this.map.addImage('dots', dots(this.theme)); });
    this.map.on('style.load', () => this.fill());
    this.map.addControl(new ml.NavigationControl({ visualizePitch: false }), 'top-right');
    this.map.once('load', () => el.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'));
    this.map.on('click', (e) => {
      const km = 12 * (EARTH * Math.cos((e.lngLat.lat * Math.PI) / 180)) / (512 * 2 ** this.map.getZoom()), p = e.lngLat.wrap();
      const id = this.locator.at(p.lat, p.lng, Math.min(km, 150)); if (id) this.onSelect(id);
    });
    this.map.on('moveend', () => this.declutter()); this.map.on('idle', () => { this.placeNames(); requestAnimationFrame(() => this.declutter()); });
    let t = 0; this.map.on('move', () => { const n = performance.now(); if (n - t > 160) { t = n; this.declutter(); } });
    this.map.on('error', (e) => { console.warn('map:', e.error?.message ?? e); });
    this.map.on('webglcontextlost', () => onFail?.());
    this.map.getCanvas().setAttribute('aria-label', 'Map of countries. Every country is also in the list.');
  }

  /** the countries as the world draws them, or cut up the way the territories list counts them */
  setOutlines({ shapes, locator }) {
    if (this.polys === shapes.polys) return; this.polys = shapes.polys; this.locator = locator;
    this.land = { type: 'FeatureCollection', features: Object.entries(shapes.polys).map(([id, c]) => ({ type: 'Feature', properties: { id }, geometry: { type: 'MultiPolygon', coordinates: c } })) };
    const lines = (kind, l) => ({ type: 'Feature', properties: { kind }, geometry: { type: 'MultiLineString', coordinates: l.flatMap(cut) } });
    this.borders = { type: 'FeatureCollection', features: [lines('border', shapes.borders), lines('coast', shapes.coast)] };
    if (this.map?.getSource('land')) this.fill();
  }
  /** a new style starts empty: put the countries and their state back */
  fill() {
    if (!this.map.hasImage('dots')) this.map.addImage('dots', dots(this.theme));
    this.map.getSource('land').setData(this.land); this.map.getSource('borders').setData(this.borders); this.paintState(); this.outlinePicked();
  }
  paintState() {
    if (!this.map.getSource('land')) return; this.map.removeFeatureState({ source: 'land' });
    for (const p of this.places) this.map.setFeatureState({ source: 'land', id: p.id }, { listed: true, done: !!p.done, land: p.continent });
  }
  outlinePicked() {
    const c = this.selected && this.polys[this.selected];
    this.map.getSource('picked')?.setData({ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: c ? outline(c) : [] } });
  }

  setTheme(theme) { if (theme === this.theme) return; this.theme = theme; this.map.setStyle(style(theme, this.globe), { diff: false }); }
  setGlobe(on) { this.globe = on; this.map.getContainer().classList.toggle('space', on); this.map.setProjection({ type: on ? 'globe' : 'mercator' }); }

  setPlaces(places, { fit = true } = {}) {
    for (const m of this.marks.values()) m.marker.remove(); this.marks.clear();
    for (const p of places) {
      const el = document.createElement('button'); el.type = 'button'; el.className = 'pin'; el.tabIndex = -1; el.dataset.ink = slug(p.continent);
      el.innerHTML = PIN; const tag = document.createElement('span'); tag.className = 'pin-name'; tag.textContent = p.name; el.append(tag);
      el.addEventListener('click', (e) => { e.stopPropagation(); this.onSelect(p.id); });
      const marker = new ml.Marker({ element: el, anchor: 'bottom', opacityWhenCovered: '0' }).setLngLat([p.lon, p.lat]).addTo(this.map);
      this.marks.set(p.id, { el, marker, place: p });
    }
    this.refresh(places); if (fit) this.fit(places, 0);
  }
  refresh(places) {
    this.places = places;
    for (const p of places) { const m = this.marks.get(p.id); if (m) { m.place = p; m.el.classList.toggle('done', !!p.done); m.el.title = `${p.name}: ${p.done ? 'visited' : 'to visit'}`; } }
    this.paintState(); this.declutter();
  }

  fit(places, duration = 900) {
    if (!places.length) return; const map = this.map, { clientWidth: W, clientHeight: H } = map.getContainer(); if (!W || !H) { this.unfitted = places; return; }   // hidden: do it when shown
    const [w, s, e, n] = frame(places), pad = this.small ? { top: 30, bottom: 30, left: 16, right: 16 } : { top: 100, bottom: 40, left: 40, right: 80 };
    let cam;
    if (this.globe && (e - w > 90 || n - s > 70)) {                // too wide for a window on a ball: show the whole ball, turned to the middle of the list
      const lat = Math.max(-55, Math.min(55, e - w > 300 ? 20 : (s + n) / 2)), r = Math.min(W, H) / 2 - 14, d = 1.5 * H;
      const R = (r * r + r * Math.hypot(r, d)) / d;                // how big the ball must be for its edge to be r from the middle, seen from d away
      cam = { center: [e - w > 300 ? 15 : (w + e) / 2, lat], zoom: Math.log2((2 * R * Math.PI * Math.cos((lat * Math.PI) / 180)) / 512) };
    } else cam = map.cameraForBounds([[w, s], [e, n]], { padding: pad, maxZoom: 9 });
    if (cam) map.easeTo({ center: cam.center, zoom: cam.zoom, pitch: 0, bearing: 0, duration: this.still() ? 0 : duration });
  }
  still() { return matchMedia('(prefers-reduced-motion: reduce)').matches; }

  /** the map was hidden and is on the page again */
  shown() { this.map.resize(); if (this.unfitted) { const p = this.unfitted; this.unfitted = null; if (!this.selected) this.fit(p, 0); } }

  select(id, fly = true) {
    this.selected = id; for (const [k, m] of this.marks) m.el.classList.toggle('on', k === id); this.outlinePicked();
    const m = this.marks.get(id), { clientWidth: W, clientHeight: H } = this.map.getContainer();
    if (m && fly && W && H) {
      const [w, s, e, n] = m.place.box, room = !this.small ? { top: 70, bottom: 70, left: Math.min(400, W * 0.45), right: 90 } : W > H ? { top: 30, bottom: 30, left: 20, right: W * 0.5 } : { top: 30, bottom: H * 0.62, left: 24, right: 24 };   // clear of the card
      const cam = this.map.cameraForBounds([[w, s], [e, Math.min(n, 83)]], { padding: room, maxZoom: 8.5 });
      if (cam) this.map.easeTo({ center: cam.center, zoom: Math.max(cam.zoom, -0.5), pitch: 0, bearing: 0, duration: this.still() ? 0 : 1300 });
    }
    this.declutter();
  }

  // cities come from the map data and are written as HTML, so they stay sharp on a low resolution map
  placeNames() {
    this.names.forEach((n) => n.marker.remove()); this.names = [];
    const z = this.map.getZoom(), b = this.map.getBounds(), seen = new Set(); if (z < 4.2 || !this.map.isStyleLoaded()) return;
    const want = z < 7 ? ['city'] : z < 10 ? ['city', 'town'] : ['city', 'town', 'village'];
    let found; try { found = this.map.querySourceFeatures('omt', { sourceLayer: 'place' }); } catch { return; }
    found.filter((f) => want.includes(f.properties.class) && b.contains(f.geometry.coordinates)).sort((p, c) => (p.properties.rank ?? 99) - (c.properties.rank ?? 99)).slice(0, 30).forEach((f) => {
      const name = f.properties['name:en'] || f.properties['name:latin'] || f.properties.name; if (!name || seen.has(name)) return;
      seen.add(name); const el = document.createElement('span'); el.className = 'place'; el.textContent = name;
      this.names.push({ el, marker: new ml.Marker({ element: el, opacityWhenCovered: '0' }).setLngLat(f.geometry.coordinates).addTo(this.map) });
    });
  }

  /** decides which names fit, and which countries are too small on screen to do without a pin */
  declutter() {
    const taken = [], box = this.map.getContainer().getBoundingClientRect(), z = this.map.getZoom(), few = this.marks.size <= 60;
    const hit = (r, t) => r.left < t.right && r.right > t.left && r.top < t.bottom && r.bottom > t.top;
    const order = [...this.marks.values()].sort((a, b) => (b.place.id === this.selected) - (a.place.id === this.selected) || b.place.area - a.place.area);
    const behind = (m) => this.globe && m.el.style.opacity === '0';      // the library works out what is on the far side
    const info = order.map((m) => {
      const px = (Math.sqrt(m.place.area) * 512 * 2 ** z) / (EARTH * Math.cos((m.place.lat * Math.PI) / 180)); m.tiny = px < 4.5; m.el.classList.toggle('tiny', m.tiny);
      const gone = behind(m); m.el.classList.toggle('behind', gone); return { px, gone };
    });
    const rects = order.map((m, i) => { const r = m.el.firstChild.getBoundingClientRect(); return { r, pin: m.tiny && !info[i].gone ? { left: r.left + 5, right: r.right - 5, top: r.top + (m.place.done ? 2 : 14), bottom: r.bottom } : null }; });
    const sizes = order.map((m) => [m.el.lastChild.offsetWidth, m.el.lastChild.offsetHeight]);
    const fits = (r, own) => r.right < box.right && r.left > box.left && r.bottom < box.bottom && r.top > box.top && !taken.some((t) => hit(r, t)) && !rects.some((q, i) => i !== own && q.pin && hit(r, q.pin));
    const keep = (r) => taken.push({ left: r.left - 3, right: r.right + 3, top: r.top - 1, bottom: r.bottom + 1 });
    order.forEach((m, i) => {
      const { r } = rects[i], [w, h] = sizes[i], cx = (r.left + r.right) / 2, at = (left, top) => ({ left, top, right: left + w, bottom: top + h }), on = m.place.id === this.selected;
      const spots = m.tiny ? { right: at(r.right, r.bottom - h), left: at(r.left - w, r.bottom - h), below: at(cx - w / 2, r.bottom) } : { mid: at(cx - w / 2, r.bottom - h / 2) };
      const worth = on || (m.tiny ? few || z > 2.6 : info[i].px * 2.4 > w);
      const side = !info[i].gone && worth && Object.keys(spots).find((k) => fits(spots[k], i)); if (side) keep(spots[side]);
      m.el.dataset.side = side || (m.tiny ? 'right' : 'mid'); m.el.lastChild.classList.toggle('hide', !side);
    });
    for (const n of this.names) { const r = n.el.getBoundingClientRect(), ok = fits(r); n.el.classList.toggle('hide', !ok); if (ok) keep(r); }
  }
}
