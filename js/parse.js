// Reading things people upload: country lists (CSV, text, JSON), tracks (GPX, TCX, KML), Google Timeline exports and photos.
// Nothing in this file touches the network or the page, so it can be tested on its own.

export const norm = (s) => String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  .replace(/['’`ʻ.]/g, '').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();

// "The Republic of Kenya" and "Kenya", "St. Lucia" and "Saint Lucia" should land on the same country.
export const loose = (s) => norm(String(s).replace(/\(.*?\)/g, ' ')).replace(/\bst\b/g, 'saint')
  .replace(/\b(the|republic|kingdom|state|of|and|island|islands)\b/g, ' ').replace(/\s+/g, ' ').trim();

export const slug = (s) => norm(s).replace(/ /g, '-') || 'countries';

const YES = /^(x|y|yes|true|1|done|visited|been|been there|went|lived|lived there|complete|completed|✓|✔|✔️|☑|☑️|✅)$/i;
const NO = /^(|n|no|false|0|todo|to do|to visit|to go|not visited|not yet|planned|planning|plan|pending|wishlist|bucket list|want to go|-|☐|❌)$/i;
export const isDone = (v) => YES.test(String(v ?? '').trim());
const isStatus = (v) => YES.test(v) || (v !== '' && NO.test(v));

/** A day, a month or only a year: "2019-07-14", "2019-07" or "2019". Anything else gives ''. */
export function cleanDate(v) {
  const s = String(v ?? '').trim(), two = (n) => String(n).padStart(2, '0');
  const m = s.match(/^(\d{4})(?:[-/.](\d{1,2})(?:[-/.](\d{1,2})(?!\d).*)?)?$/);
  if (m) {
    if (+m[1] < 1900 || +m[1] > 2100) return '';
    if (!m[2]) return m[1];
    if (+m[2] < 1 || +m[2] > 12) return '';
    if (!m[3]) return `${m[1]}-${two(m[2])}`;
    const iso = `${m[1]}-${two(m[2])}-${two(m[3])}`, d = new Date(iso + 'T00:00:00Z');
    return !isNaN(d) && d.toISOString().startsWith(iso) ? iso : '';
  }
  if (/[a-z]{3}/i.test(s) && /\b(19|20)\d{2}\b/.test(s)) {
    const d = new Date(s); if (isNaN(d)) return '';
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}` + (/\b\d{1,2}(st|nd|rd|th)?\b/.test(s) ? `-${two(d.getDate())}` : '');
  }
  return '';
}

export function csvRows(text) {
  const first = text.split(/\r?\n/, 1)[0];
  const sep = ['\t', ';', ','].find((c) => first.includes(c)) ?? ',';
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
    else if (c === '"' && cell.trim() === '') { q = true; cell = ''; }
    else if (c === sep) { row.push(cell.trim()); cell = ''; }
    else if (c === '\n') { row.push(cell.trim()); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  row.push(cell.trim()); rows.push(row);
  return rows.filter((r) => r.some(Boolean));
}

/** Bytes of a text file -> text. Excel's plain "CSV" is Windows-1252 and its "Unicode text" is UTF-16, not UTF-8. */
export function decode(buffer) {
  const [a, b] = new Uint8Array(buffer);
  if (a === 0xff && b === 0xfe) return new TextDecoder('utf-16le').decode(buffer);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buffer); } catch { return new TextDecoder('windows-1252').decode(buffer); }
}

const HEAD = {
  name: /^(name|country|countries|place|places|destination|territory)$/,
  status: /^(status|done|visited|been|complete|completed)$/,
  date: /^(date|date visited|visited on|first visit|first visited|year|when)$/,
  note: /^(note|notes|comment|comments)$/,
};

function entry(o) {
  const date = cleanDate(o.date), given = o.status !== undefined && String(o.status).trim() !== '', asDate = given && !YES.test(String(o.status).trim()) ? cleanDate(o.status) : '';   // a "visited" column that holds the date
  return { name: String(o.name ?? '').trim().slice(0, 120), status: given ? (isDone(o.status) || !!asDate) : date ? true : null, date: date || asDate, note: String(o.note ?? '').slice(0, 500) };
}

function textLine(raw) {
  let s = raw.trim().replace(/^[-*•]\s+(?=\S)/, '').replace(/^\d{1,3}[.)]\s+/, ''), status, date = '';
  let m = s.match(/^\[( |x|X|✓|✔)?\]\s*(.*)$/);
  if (m) { status = m[1] && m[1] !== ' ' ? 'done' : 'todo'; s = m[2]; }
  m = s.match(/^(✓|✔️?|☑️?|✅|☐|❌)\s*(.*)$/);
  if (m) { status = isDone(m[1]) ? 'done' : 'todo'; s = m[2]; }
  m = s.match(/[,(:\s–—-]+\(?((?:19|20)\d{2}(?:-\d{1,2}(?:-\d{1,2})?)?)\)?\s*$/);
  if (m) { date = m[1]; s = s.slice(0, m.index).trim(); }
  m = s.match(/^(.*?)(?:\s*[,:|\t]\s*|\s+[-–—]\s+|\s+\()([^,:|()]+)\)?$/);
  if (m && isStatus(m[2].trim())) { status ??= m[2].trim(); s = m[1]; }
  return entry({ name: s.replace(/[,;:\s–—-]+$/, ''), status, date });
}

/** Text of an uploaded or pasted list -> [{name, status: true|false|null, date, note}] */
export function parseList(text) {
  text = text.replace(/^\uFEFF/, '').trim();
  if (!text) return [];
  let out;
  if (/^[[{]/.test(text) && !/^\[[ xX✓✔]?\]/.test(text)) {
    const j = JSON.parse(text), arr = Array.isArray(j) ? j : j.countries ?? j.list ?? [];
    out = arr.map((p) => (typeof p === 'string' ? entry({ name: p }) : entry({ ...p, name: p.name ?? p.country, status: p.status ?? p.visited ?? p.done })));
  } else {
    const rows = csvRows(text), head = rows[0].map((h) => norm(h)), col = Object.fromEntries(Object.entries(HEAD).map(([k, re]) => [k, head.findIndex((h) => re.test(h))]));
    const known = head.filter((h) => Object.values(HEAD).some((re) => re.test(h))).length, lines = text.split(/\r?\n/).filter((l) => l.trim() && !/^#/.test(l.trim()));
    if (col.name >= 0 && (known > 1 || rows[0].length === 1)) out = rows.slice(1).map((r) => entry(Object.fromEntries(Object.entries(col).filter(([, i]) => i >= 0).map(([k, i]) => [k, r[i]]))));
    else if (lines.length === 1 && lines[0].split(',').length > 2 && !lines[0].split(',').some((w) => isStatus(w.trim()) || cleanDate(w))) out = lines[0].split(',').map(textLine);       // "France, Spain, Italy" on one line
    else out = lines.map(textLine);
  }
  const seen = new Set();
  return out.filter((e) => e.name && !seen.has(norm(e.name)) && seen.add(norm(e.name))).slice(0, 1000);
}

export function toCsv(rows) {
  const q = (v) => { let s = String(v ?? ''); if (/^[=+@]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return ['name,code,status,date,continent,region,note', ...rows.map((p) => [p.name, p.id.toUpperCase(), p.done ? 'visited' : 'to visit', p.date, p.continent, p.region, p.note].map(q).join(','))].join('\n') + '\n';
}

/** letters to change to turn one word into the other */
function distance(a, b) {
  let row = [...Array(b.length + 1).keys()];
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1] + 1, row[j] + 1, row[j - 1] + (a[i - 1] !== b[j - 1])); row = next; }
  return row[b.length];
}
/** Finds the place an uploaded name refers to: { place, guess }. guess is true when the spelling was off. */
export function matcher(places) {
  const exact = new Map(), fuzzy = new Map();
  for (const c of [...places].sort((a, b) => (a.kind === 'country' ? 0 : 1) - (b.kind === 'country' ? 0 : 1))) for (const n of [c.name, ...c.aliases]) {
    if (norm(n) && !exact.has(norm(n))) exact.set(norm(n), c);
    const l = loose(n); if (l.length < 3) continue;
    if (!fuzzy.has(l)) fuzzy.set(l, new Set()); fuzzy.get(l).add(c);
  }
  return (name) => {
    const e = exact.get(norm(name)); if (e) return { place: e, guess: false };
    const l = loose(name), f = fuzzy.get(l); if (f?.size === 1) return { place: [...f][0], guess: false };
    if (l.length < 5) return null;
    let best = l.length < 6 ? 2 : 3, hits = new Set();
    for (const [n, set] of fuzzy) { if (Math.abs(n.length - l.length) >= best + 1 || n.length < 4) continue; const d = distance(l, n); if (d < best) { best = d; hits = new Set(set); } else if (d === best && hits.size) set.forEach((x) => hits.add(x)); }
    return hits.size === 1 ? { place: [...hits][0], guess: true } : null;
  };
}

// ---- where have you been: files in, points out. A point is { lat, lon, t: ISO time or '', flown? } ------------------

/** GPX / TCX / KML text -> { name, points, recorded } */
export function parseTrack(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new Error('not a readable track file');
  const all = (n, root = doc) => [...root.getElementsByTagNameNS('*', n)], val = (root, n) => all(n, root)[0]?.textContent.trim() ?? '';
  const attr = (n) => all(n).map((p) => ({ lat: +p.getAttribute('lat'), lon: +p.getAttribute('lon'), t: val(p, 'time') }));
  let points = attr('trkpt');
  if (!points.length) points = [...attr('rtept'), ...attr('wpt')];
  if (!points.length) points = all('Trackpoint').map((p) => ({ lat: parseFloat(val(p, 'LatitudeDegrees')), lon: parseFloat(val(p, 'LongitudeDegrees')), t: val(p, 'Time') }));
  if (!points.length) { const when = all('when').map((w) => w.textContent.trim()); points = all('coord').map((c, i) => { const [lon, lat] = c.textContent.trim().split(/\s+/).map(Number); return { lat, lon, t: when[i] ?? '' }; }); }
  if (!points.length) points = all('coordinates').flatMap((c) => c.textContent.trim().split(/\s+/).map((w) => { const [lon, lat] = w.split(',').map(Number); return { lat, lon, t: '' }; }));
  const name = [...(all('trk')[0]?.children ?? [])].find((c) => c.localName === 'name')?.textContent.trim() || val(doc, 'name');
  points = flights(points.filter(real));
  return { name, points, recorded: points.some((p) => p.t) };
}
const real = (p) => Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 && (p.lat || p.lon);

/** marks points passed faster than any train: a country seen from a plane is not a visit */
function flights(points) {
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], h = (Date.parse(b.t) - Date.parse(a.t)) / 36e5; if (!(h > 0) || h > 0.5) continue;
    const km = 111.2 * Math.hypot(b.lat - a.lat, (b.lon - a.lon) * Math.cos((a.lat * Math.PI) / 180)); if (km > 1 && km / h > 350) a.flown = b.flown = true;
  }
  return points;
}

/** Google Timeline exports: the phone's Timeline.json (Android and iPhone differ), and the older Takeout files */
export function parseTimeline(text) {
  const j = JSON.parse(text), out = [];
  const at = (v, t) => { const s = typeof v === 'string' ? v : v?.latLng ?? ''; const m = String(s).match(/(-?\d+(?:\.\d+)?)\D{1,4}?(-?\d+(?:\.\d+)?)/); if (m) out.push({ lat: +m[1], lon: +m[2], t: t ?? '' }); };
  const e7 = (o, t) => { const la = o?.latitudeE7 ?? o?.centerLatE7, lo = o?.longitudeE7 ?? o?.centerLngE7; if (la != null && lo != null) out.push({ lat: la / 1e7, lon: lo / 1e7, t: t ?? '' }); };
  for (const s of j.semanticSegments ?? (Array.isArray(j) ? j : [])) if (s.visit) at(s.visit.topCandidate?.placeLocation, s.startTime);       // visits only: the paths between them cross countries by plane
  for (const o of j.timelineObjects ?? []) if (o.placeVisit) e7(o.placeVisit.location, o.placeVisit.duration?.startTimestamp);
  if (j.locations) { for (const l of j.locations) e7(l, l.timestamp ?? (l.timestampMs && new Date(+l.timestampMs).toISOString())); flights(out); }
  const points = out.filter(real); if (!points.length) throw new Error('no places in this file');
  return { name: 'Google Timeline', points, recorded: true };
}

/** Where and when a photo was taken, from its EXIF block. Works on JPEG and HEIC, null when there is no position. */
export function parsePhoto(buffer) {
  const u = new Uint8Array(buffer); let at = -1;
  for (let i = 0; i < u.length - 14; i++) if (u[i] === 0x45 && u[i + 1] === 0x78 && u[i + 2] === 0x69 && u[i + 3] === 0x66 && !u[i + 4] && !u[i + 5] && ((u[i + 6] === 0x49 && u[i + 7] === 0x49) || (u[i + 6] === 0x4d && u[i + 7] === 0x4d))) { at = i + 6; break; }
  if (at < 0) return null;
  const v = new DataView(buffer, at), le = v.getUint16(0) === 0x4949, u16 = (o) => v.getUint16(o, le), u32 = (o) => v.getUint32(o, le);
  const tags = (o) => { const m = new Map(); for (let i = 0, n = u16(o); i < n; i++) m.set(u16(o + 2 + i * 12), o + 2 + i * 12); return m; };
  const text = (e) => { const n = u32(e + 4), o = n > 4 ? u32(e + 8) : e + 8; let s = ''; for (let i = 0; i < n; i++) { const c = v.getUint8(o + i); if (!c) break; s += String.fromCharCode(c); } return s; };
  const angle = (e) => { const o = u32(e + 8), r = (i) => u32(o + i * 8) / (u32(o + i * 8 + 4) || 1); return r(0) + r(1) / 60 + r(2) / 3600; };
  try {
    const ifd = tags(u32(4)); if (!ifd.has(0x8825)) return null;
    const gps = tags(u32(ifd.get(0x8825) + 8)); if (!gps.has(2) || !gps.has(4)) return null;
    const p = { lat: angle(gps.get(2)) * (text(gps.get(1)) === 'S' ? -1 : 1), lon: angle(gps.get(4)) * (text(gps.get(3)) === 'W' ? -1 : 1), t: '' };
    const when = ifd.has(0x8769) ? tags(u32(ifd.get(0x8769) + 8)).get(0x9003) : ifd.get(0x132), m = when && text(when).match(/^(\d{4}):(\d\d):(\d\d) (\d\d:\d\d:\d\d)/);
    if (m && +m[1] > 1900) p.t = `${m[1]}-${m[2]}-${m[3]}T${m[4]}`;                                                                    // the camera's own clock, so already local
    return real(p) ? p : null;
  } catch { return null; }
}

/** The day something happened. Track times are UTC, so use this browser's day for them. */
export function localDay(iso) {
  const d = new Date(iso); if (!iso || isNaN(d)) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
