import { store, kv, packList, unpackList } from './store.js';
import { decode, parseList, parseTrack, parseTimeline, parsePhoto, matcher, toCsv, slug, cleanDate, localDay, norm } from './parse.js';
import { unpack, Locator, visitsIn } from './shapes.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const CHECK = '<svg viewBox="0 0 9 8" width="22" height="20" shape-rendering="crispEdges" aria-hidden="true"><path fill="currentColor" d="M7 0h2v2H8v1H7v1H6v1H5v1H4v1H2V6H1V5H0V3h2v1h1v1h1V4h1V3h1V2h1z"/></svg>';
const theme = () => document.documentElement.dataset.theme;
const getJson = async (u) => { const r = await fetch(u, { cache: 'no-cache' }); if (!r.ok) throw new Error(`${u}: ${r.status}`); return r.json(); };
const num = (n) => n.toLocaleString('en-CA');
const many = (n, one, more) => `${num(n)} ${n === 1 ? one : more}`;
/** "2019", "Jul 2019" or "Jul 14, 2019", as much as is known */
const niceDate = (d) => { if (!d) return ''; const [y, m, day] = d.split('-'); return !m ? y : new Date(`${y}-${m}-${day ?? '15'}T12:00:00`).toLocaleDateString('en-CA', { year: 'numeric', month: 'short', ...(day && { day: 'numeric' }) }); };

const phone = matchMedia('(max-width: 820px), (max-height: 520px) and (pointer: coarse)');   // same test as in style.css
// the repository owner opens the page with #edit to publish the countries ticked in this browser
const editing = location.hash === '#edit';

let cfg, places, lists, published, shapes, locator, cur, map, sel = null, view = 'map', cameFrom = null;
const byId = new Map(), placeOrder = new Map();

// ---- the Travelers' Century Club list ------------------------------------------
// With "Territories" on, the big lists are the club's 330 places. 237 of them are places the site has anyway. The other 93 are parts:
// Hawaii, Sicily, each of the emirates. A country with parts is then only what is left of it, and eight of them are nothing but parts.
let club, clubMap, clubLoad;
const clubById = new Map(), clubOrder = new Map(), partsOf = new Map();
const isPart = (id) => byId.get(id)?.kind === 'part', clubOf = (id) => clubById.get(id) ?? byId.get(id);
/** a place as the open list sees it */
const look = (id) => (cur?.fine ? clubOf(id) : byId.get(id)), rank = (id) => (cur.fine ? clubOrder : placeOrder).get(id);
function readClub(c) {
  club = c; for (const p of c.places) { clubById.set(p.id, p); if (p.kind === 'part') { byId.set(p.id, p); if (p.of) partsOf.set(p.of, [...(partsOf.get(p.of) ?? []), p.id]); } }
  c.ids.forEach((id, i) => clubOrder.set(id, i)); for (const id of c.split) clubOrder.set(id, Math.min(...partsOf.get(id).map((i) => clubOrder.get(i))) - 0.5);
}
/** the club's outlines are a file of their own, fetched the first time they are needed */
const loadClubMap = () => (clubLoad ??= getJson('data/club-shapes.json').then((raw) => { const s = unpack(raw); return (clubMap = { shapes: s, locator: new Locator(s.polys) }); }).catch((e) => { clubLoad = null; toast('The outlines of the territories could not be loaded. Check your connection.'); throw e; }));
/** The date of a visit, '' when it has none, undefined when you have not been. Where a country counts as one, a visit to any part of it is a visit to the country. */
function dateOf(v, id, apart) {
  if (apart || v[id]) return v[id]; const got = (partsOf.get(id) ?? []).filter((i) => i in v).map((i) => v[i]);
  return got.length ? got.filter(Boolean).sort()[0] ?? '' : v[id];
}

// ---- lists and visits ------------------------------------------------------
// You have been to a place or you have not, so a visit is stored once and shows on every list.
const AUTO = { been: 'Countries visited', todo: 'Countries to visit' };
const visits = () => cur.visits ?? store.data.visits;
/** someone else's ticks: a shared link, or the ones the site owner published */
const foreign = () => !!cur.visits;
const isOwn = () => cur.kind === 'own';

/** Only "Every Country", the territories and the continents follow the club: country groups, size lists and your own lists are exact. */
const takesMore = (l) => l.id === 'world' || l.id === 'territories' || l.group === 'By continent';
const clubIds = (l) => club.ids.filter((i) => l.id === 'world' || (l.id === 'territories' ? clubOf(i).kind !== 'country' : clubOf(i).continent === l.name));
const idsOf = (l) => (store.data.territories && takesMore(l) ? clubIds(l) : l.ids);

/** fine: whether the parts of countries stand on their own here */
function listOf(id) {
  const on = !!store.data.territories, been = (v, i) => dateOf(v, i, on) !== undefined;
  if (AUTO[id]) return { id, kind: 'auto', name: AUTO[id], fine: on, get ids() { const v = store.data.visits; return id === 'been' ? (on ? club.ids : places.map((p) => p.id)).filter((i) => been(v, i)) : idsOf(lists[0]).filter((i) => !been(v, i)); } };
  if (id === 'owner' && Object.keys(published.done).length) return { id, kind: 'owner', name: "Site owner's countries", visits: published.done, fine: on, ids: on ? club.ids : places.filter((p) => p.kind === 'country' || been(published.done, p.id)).map((p) => p.id) };
  const own = store.data.lists.find((l) => l.id === id); if (own) return { ...own, kind: 'own', raw: own, fine: own.ids.some(isPart) };
  const l = lists.find((x) => x.id === id) ?? lists[0]; return { ...l, kind: 'preset', ids: idsOf(l), fine: on && takesMore(l) };
}
/** the open list, as rows to draw */
const rows = () => { const v = visits(); return cur.ids.map((id) => { const d = dateOf(v, id, cur.fine); return { ...look(id), done: d !== undefined, date: d || '', note: foreign() ? '' : store.data.notes[id] ?? '' }; }); };
const row = (id) => rows().find((p) => p.id === id);

function openList(id, { fit = true } = {}) {
  cur = listOf(id); sel = cameFrom = null; $('card').hidden = true;
  store.data.active = cur.id; store.save(); if (/^#(s|list)=/.test(location.hash)) history.replaceState(null, '', location.pathname);
  renderAll(fit); $('ledger').scrollTop = $('rows').scrollTop = $('wall').scrollTop = 0;
}
function persist() { if (!store.save()) toast('Your browser would not save that. Private mode or full storage is the usual cause.'); }
function newList(name, ids) { const l = { id: 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), name: name.trim() || 'My countries', ids }; store.data.lists.push(l); openList(l.id); persist(); }
const snapshot = () => JSON.stringify([store.data.visits, store.data.notes]);
const restore = (was) => { [store.data.visits, store.data.notes] = JSON.parse(was); persist(); refresh(); };

/** ticks on someone else's map are not yours to change */
function canEdit(then) {
  if (!foreign()) return then();
  dialog(`<h2>These are not your ticks</h2><p>You are looking at ${cur.kind === 'owner' ? "the site owner's countries" : 'a list someone shared'}. Open your own to change it.</p><div class="acts"><button type="button" class="hot" data-a="go">Open my countries</button></div>`, { go: () => { closeDialog(); openList('world'); } });
}
const setDone = (id, done) => canEdit(() => {
  const was = snapshot(), p = look(id), v = store.data.visits; if (done) v[id] ??= ''; else for (const i of [id, ...(cur.fine ? [] : partsOf.get(id) ?? [])]) delete v[i];
  persist(); fresh = done ? id : null; refresh(); fresh = null;      // a new stamp comes down with a thump, once
  if (!done) toast(`${p.name} is no longer ticked.`, 'Undo', () => restore(was));
  else if (cur.id === 'todo') toast(`${p.name} moved to "${AUTO.been}".`, 'Undo', () => restore(was));
  else toast(`${p.name} visited. ${rows().filter((x) => x.done).length} of ${cur.ids.length}.`);
});
/** adds visits without ever replacing a date that is already there. Answers the ids that changed. */
function addVisits(found, apart = store.data.territories) {
  const v = store.data.visits; return found.filter(({ id, date }) => { const had = dateOf(v, id, apart); if (had !== undefined && (had || !date)) return false; v[id] = date || ''; return true; }).map((f) => f.id);
}

// ---- drawing the page ------------------------------------------------------------
const artSrc = (id) => `assets/art/${id}${theme() === 'night' ? '-night' : ''}.png`;
const artTag = (p) => `<img class="art${p.done ? '' : ' sketch'}" data-art="${p.art ?? p.id}" alt="" width="176" height="112" loading="lazy" src="${artSrc(p.art ?? p.id)}">`;
/** picks the ink: every continent stamps in its own colour (the --ink-... colours in style.css) */
const ink = (continent) => ` data-ink="${slug(continent)}"`;
/** The stamp on a visited country: a ticket, a round one, an oval or a hexagon. Shape and tilt come from its code, so a country always has the same one. Drawn around 0,0 in pixels of the picture, at most 92 x 74. */
const PLANE = (x, y) => `<path transform="translate(${x} ${y})" d="M3 0h2v1h1v1h1v1h1v1h3v1H8v1H7v1H6v1H5v1H3V8h1V7h1V5H2v1H1v1H0V2h1v1h1v1h3V2H4V1H3z"/>`;
const CUT = [
  { edge: 'M-42-21l6-6h72l6 6v42l-6 6h-72l-6-6z', art: (p, t) => `<path d="M-39-12h78" class="line"/><path d="M-39-20l4-4h70l4 4v7h-78z"/>${t(p.code, -20, -14.5, 12, 'out')}<g class="out">${PLANE(17, -23.5)}</g>${t('Visited', 0, 7, 23)}${t(p.when, 0, 20, 13)}` },
  { edge: 'M-37 0a37 37 0 1 0 74 0a37 37 0 1 0-74 0z', art: (p, t) => `<path d="M-33 0a33 33 0 1 1 66 0" class="line"/><path id="arc-${p.id}" d="M-24.500 -4a24.500 24.500 0 0 1 49 0" fill="none"/><text font-size="11"><textPath href="#arc-${p.id}" startOffset="50%">${esc(p.continent)}</textPath></text>${PLANE(-5.5, -19)}<path d="M-37-8h74v18h-74z"/>${t('Visited', 0, 7.500, 23, 'out')}${t(p.when, 0, 21, 12)}${t(p.code, 0, 31, 11)}` },
  { edge: 'M-45 0a45 29 0 1 0 90 0a45 29 0 1 0-90 0z', art: (p, t) => `<path d="M-41 0a41 25 0 1 0 82 0a41 25 0 1 0-82 0z" class="line dots"/>${t(p.code, -8, -12, 13)}${PLANE(3, -20.5)}<path d="M-31-9.500h62M-31 10h62" class="line"/>${t('Visited', 0, 7, 24)}${t(p.when, 0, 20, 12)}` },
  { edge: 'M-46 0l16-28h60l16 28l-16 28h-60z', art: (p, t) => `<path d="M-41.500 0l14-24.500h55l14 24.500l-14 24.500h-55z" class="line"/>${t(p.code, -8, -12, 13)}${PLANE(3, -20.5)}<path d="M-41.500 0l5-9h73l5 9l-5 9h-73z"/>${t('Visited', 0, 6.500, 22, 'out')}${t(p.when, 0, 20, 12)}` },
];
let fresh = null, spots = {};
const code3 = (p) => p.code ?? p.aliases.findLast((a) => /^[A-Z]{3}$/.test(a)) ?? p.id.toUpperCase();
function stampTag(p, right) {
  if (!p.done) return ''; const k = p.id.charCodeAt(0) * 7 + p.id.charCodeAt(1), { edge, art } = CUT[k % 4], t = (s, x, y, size, cls = '') => `<text x="${x}" y="${y}" font-size="${size}" class="${cls}">${esc(s)}</text>`;
  return `<span class="stamp${right ? ' right' : ''}${p.id === fresh ? ' fresh' : ''}" style="--tilt:${(k % 19) - 9}deg"><span class="sr">Visited</span><svg viewBox="-48 -40 96 80" aria-hidden="true"><path class="edge" d="${edge}"/>${art({ id: p.id, continent: p.continent, code: code3(p), when: niceDate(p.date) || '* * *' }, t)}</svg></span>`;
}
/** the picture with its stamp, which goes on the side where the flag is not (data/flags.json knows) */
const picTag = (p, more = '') => { const [x, y] = spots[p.art ?? p.id] ?? [0, 99]; return `<span class="pic${y < 56 ? ' high' : ''}${y < 56 && x > 88 ? ' corner' : ''}">${artTag(p)}${stampTag(p, x < 88)}${more}</span>`; };
/** the two lines of machine-readable text at the foot of a passport page */
const mrz = (p) => { const t = (s) => norm(s).toUpperCase().replace(/ /g, '<'), line = (s) => esc(s.padEnd(36, '<').slice(0, 36)); return `<p class="mrz" aria-hidden="true">${line(`P<${code3(p)}${t(p.name)}<<${t(p.capital)}`)}<br>${line(`${p.id.toUpperCase()}${String(Math.round(p.area)).padStart(8, '0')}<${p.done ? `VISITED<${p.date.replace(/-/g, '')}` : ''}`)}</p>`; };
const facts = (p) => [p.capital, p.done && p.date && niceDate(p.date)].filter(Boolean).join(' · ') || p.region;
const people = (p) => (p.pop === undefined ? 'an unknown number of' : p.pop >= 1e9 ? `${(p.pop / 1e9).toFixed(2)} billion` : p.pop >= 1e6 ? `${(p.pop / 1e6).toFixed(p.pop < 1e7 ? 1 : 0)} million` : num(p.pop));
/** what a country is being sorted by, when that is a number */
const extra = (p, sort) => ({ size: `${num(p.area)} km²`, pop: p.pop === undefined ? 'people not counted' : `${people(p)} people` }[sort]);

// A list on several continents is grouped by continent, then region. Any other list is grouped by region.
const worldwide = () => new Set(cur.ids.map((i) => look(i).continent)).size > 1;
// The +/- on a header folds its countries away, the name zooms the map to them. Folds are remembered per list in this browser.
const foldsOf = (p, world = worldwide()) => (world ? [p.continent, `${p.continent}|${p.region}`] : [p.region]).map((k) => `${cur.id}/${k}`);
const setFolds = (f) => { store.data.folds = [...f]; store.save(); };

function shown() {
  const q = norm($('q').value), f = $('show').value, s = $('sort').value;
  const out = rows().filter((p) => (f === 'all' || (f === 'done') === p.done) && (!q || [p.name, p.region, p.continent, p.capital, ...p.aliases, p.of && byId.get(p.of).name].some((t) => ` ${norm(t)}`.includes(q.length < 3 ? ` ${q}` : q))));
  const by = { area: (a, b) => rank(a.id) - rank(b.id), size: (a, b) => b.area - a.area, pop: (a, b) => (b.pop ?? -1) - (a.pop ?? -1), name: (a, b) => a.name.localeCompare(b.name), date: (a, b) => (b.date || '').localeCompare(a.date || '') || b.done - a.done };
  return out.sort(by[s]);
}

function renderRows() {
  const list = shown(), all = rows(), world = worldwide(), sort = $('sort').value, folds = new Set(store.data.folds), finding = !!norm($('q').value); let html = '', was = {};   // a search looks inside folded groups too
  const head = (key, name, inIt, cls = '') => `<div class="area${cls}"${ink(inIt[0].continent)}><button type="button" class="fold" data-fold="${esc(key)}" aria-expanded="${!folds.has(key)}" aria-label="Countries in ${esc(name)}"${finding ? ' hidden' : ''}></button>
    <button type="button" class="go" data-zoom="${esc(key)}" title="Zoom to ${esc(name)}"><span>${esc(name)}</span><span>${inIt.filter((x) => x.done).length}/${inIt.length}</span></button></div>`;
  for (const p of list) {
    const [outer, inner] = foldsOf(p, world);
    if (sort === 'area') {
      const newLand = p.continent !== was.continent, here = all.filter((x) => x.continent === p.continent), part = here.filter((x) => x.region === p.region);
      if (world && newLand) html += head(outer, p.continent, here);
      if (newLand || p.region !== was.region) {
        if (!world) html += head(outer, p.region, part);
        else if (part.length < here.length && (finding || !folds.has(outer))) html += head(inner, p.region, part, ' range');     // one region holding the whole continent needs no second header
      }
      was = p; if (!finding && (folds.has(outer) || folds.has(inner))) continue;
    }
    html += `<div class="row${p.id === sel ? ' on' : ''}" data-id="${p.id}"${ink(p.continent)}><button type="button" class="open" data-open>${artTag(p)}<span><b>${esc(p.name)}</b><small>${esc(extra(p, sort) ?? facts(p))}</small></span></button>
      <button type="button" class="tick" role="checkbox" aria-checked="${p.done}" aria-label="${esc(p.name)} visited">${CHECK}</button></div>`;
  }
  if (!list.length) html = all.length ? `<div class="empty"><p>No countries match.</p><button type="button" data-clear>Clear search and filters</button></div>` : `<div class="empty"><p>${cur.id === 'been' ? 'Nothing here yet. Tick a country on any list and it shows up here.' : cur.id === 'todo' ? 'You have been to every country. Nothing left to visit.' : 'This list is empty.'}</p>${cur.id === 'todo' ? '' : '<button type="button" class="hot" data-add>Add countries</button>'}</div>`;
  const top = $('rows').scrollTop; $('rows').innerHTML = html; $('rows').scrollTop = top;
}

function renderTally() {
  const all = rows(), done = all.filter((p) => p.done), n = all.length, pct = n ? (100 * done.length) / n : 0, conts = new Set(done.map((p) => p.continent)).size;
  $('n-done').textContent = done.length; $('n-all').textContent = n; $('tab-count').textContent = `${done.length}/${n}`;
  $('n-sub').textContent = done.length ? `${pct < 10 ? pct.toFixed(1) : Math.floor(pct)}%${worldwide() ? `, ${many(conts, 'continent', 'continents')}` : ''}` : n ? 'Tick your first one off' : '';
  // every country is a building, as tall as the number of people in it (each step up is ten times more)
  const w = 380 / (n || 1), lo = 3, hi = Math.log10(1.5e9);
  $('skyline').innerHTML = `<svg viewBox="0 0 380 72" preserveAspectRatio="none" shape-rendering="crispEdges">${all.map((p, i) => {
    const h = 8 + 56 * Math.max(0, Math.min(1, (Math.log10(Math.max(p.pop ?? 1, 1)) - lo) / (hi - lo))), x = i * w, b = Math.min(Math.max(w * 0.86, 1.4), 40), y = 72 - h, k = p.id.charCodeAt(0) + p.id.charCodeAt(1), wide = b > 8;
    const roof = !wide ? `V${y}h${b}` : [`V${y}h${b / 3}v-4h${b / 3}v4h${b / 3}`, `V${y}h${b}`, `V${y + 5}h${b / 4}v-5h${b / 2}v5h${b / 4}`][k % 3]; let lights = '';
    if (wide) for (let r = y + 10, q = 0; r < 66; r += 9, q++) for (const c of [0.2, 0.6]) if ((k + q * 7 + c * 10) % 3 > 0.9) lights += `M${(x + b * c).toFixed(1)} ${r.toFixed(1)}h${(b * 0.2).toFixed(1)}v4h-${(b * 0.2).toFixed(1)}z`;
    return `<g data-id="${p.id}"${ink(p.continent)} class="${p.done ? 'done' : ''}"><title>${esc(p.name)}, ${people(p)} people</title><path d="M${x.toFixed(1)} 72${roof}V72z"/>${lights && `<path class="light" d="${lights}"/>`}</g>`;
  }).join('')}</svg>`;
  $('skyline').setAttribute('aria-label', `${done.length} of ${n} countries visited. Each is drawn as a building, taller with more people.`);
  const land = all.reduce((s, p) => s + p.area, 0), seen = done.reduce((s, p) => s + p.area, 0), share = (100 * seen) / land;
  $('cart-title').textContent = cur.name; $('cart-sub').textContent = !n ? '' : done.length && cur.id !== 'been' ? `${share < 1 ? 'Under 1' : Math.floor(share)}% of the land visited` : `${many(n, 'place', 'places')}, ${num(Math.round(land))} km²`;
}

function renderWall() {
  if (view !== 'wall') return;
  const hero = cur.kind === 'preset' ? cur.id : cur.from ?? 'world';
  // always grouped, by continent or by region like the list, and sorted inside each group. Folds are the gallery's own, so closing one here leaves the list alone.
  const sort = $('sort').value, world = worldwide(), all = rows(), folds = new Set(store.data.folds), finding = !!norm($('q').value), groups = new Map(), keyOf = (p) => `wall:${foldsOf(p, world)[0]}`;
  for (const p of shown()) { const k = keyOf(p); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(p); }
  const first = (k) => Math.min(...groups.get(k).map((p) => rank(p.id))), keys = [...groups.keys()].sort((a, b) => first(a) - first(b)), open = (k) => finding || !folds.has(k);
  $('wall-sort').value = sort; $('wall-fold').textContent = keys.some(open) ? 'Close all' : 'Open all'; $('wall-fold').hidden = finding || !keys.length;
  const html = keys.map((k) => {
    const list = groups.get(k), here = all.filter((p) => keyOf(p) === k), name = world ? list[0].continent : list[0].region;
    return `<section class="land"${ink(list[0].continent)}><h2 class="area"><button type="button" class="fold" data-fold="${esc(k)}" aria-expanded="${open(k)}"${finding ? ' disabled' : ''}><span>${esc(name)}</span><span>${here.filter((p) => p.done).length}/${here.length}</span></button></h2>${open(k) ? `<div class="prints">${list.map((p) => `<button type="button" class="print" data-id="${p.id}"${ink(p.continent)}>${picTag(p)}<b>${esc(p.name)}</b><span>${esc(extra(p, sort) ?? facts(p))}</span></button>`).join('')}</div>` : ''}</section>`;
  }).join('');
  const top = $('wall').scrollTop; $('prints').innerHTML = `<img class="hero" alt="Pixel art map for the list ${esc(cur.name)}" src="assets/art/hero-${hero}-${theme()}.png">${html || '<p>No countries match.</p>'}`; $('wall').scrollTop = top;
}

function renderCard() {
  const p = sel && row(sel), el = $('card'); if (!p) { el.hidden = true; return; }
  const list = [['Capital', p.capital], ['People', p.pop !== undefined && `${people(p)} (${p.popAll ? 'whole country, ' : ''}${p.popYear})`], ['Area', `${num(p.area)} km²`], ['Region', p.region], ['Languages', p.languages.join(', ')], ['Money', p.money], ['Without territories', p.of && `counts as ${byId.get(p.of).name}`], ['Listed on their own', p.apart?.map((i) => byId.get(i).name).join(', ')]].filter(([, v]) => v);
  el.hidden = false; el.dataset.ink = slug(p.continent);
  el.innerHTML = `${picTag(p, '<button type="button" class="x" data-x aria-label="Close">X</button>')}<div class="card-in"><h2>${esc(p.name)}</h2>
    <dl class="facts">${list.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
    <div class="row2">${foreign() ? '' : `<button type="button" class="${p.done ? '' : 'hot'}" data-done>${p.done ? 'Mark as not visited' : 'Mark as visited'}</button>`}${p.url ? `<a class="btn" href="${esc(p.url)}" target="_blank" rel="noopener">Travel guide</a>` : ''}</div>
    ${foreign() ? (p.date ? `<p>First visited ${esc(niceDate(p.date))}</p>` : '') : `${p.done ? `<label>First visited<input type="text" data-date autocomplete="off" placeholder="2019, 2019-07 or 2019-07-14" value="${esc(p.date)}"></label>` : ''}
    <label>Notes (only in this browser)<textarea data-note>${esc(p.note)}</textarea></label>`}
    ${isOwn() ? '<button type="button" data-del>Remove from this list</button>' : ''}</div>${mrz(p)}`;
}

const sameVisits = (a, b) => { const k = Object.keys(a); return k.length === Object.keys(b).length && k.every((i) => i in b && a[i] === b[i]); };
function renderBanner() {
  const b = $('banner'); b.hidden = true; b.classList.toggle('slim', foreign());
  if (cur.kind === 'shared') {
    b.hidden = !!cur.hush; const fresh = Object.keys(cur.visits).some((i) => !(i in store.data.visits));
    b.innerHTML = `<p>Shared list. The ticks are the sender's.</p>${cur.from ? '' : '<button type="button" class="hot" data-b="save">Keep the list</button>'}${fresh ? '<button type="button" data-b="merge">These are my visits</button>' : ''}<button type="button" data-b="home">Back to mine</button><button type="button" class="x" data-b="hush" aria-label="Close this message">X</button>`;
  } else if (editing && !foreign() && !sameVisits(store.data.visits, published.done)) {
    const sent = store.data.sent === JSON.stringify(store.data.visits);
    b.hidden = false; b.innerHTML = `<p>${sent ? 'Sent to GitHub. The public page updates about a minute after you submit the issue.' : 'Your ticks differ from the ones on the public page. Dates are published too, notes are not.'}</p><button type="button" class="${sent ? '' : 'hot'}" data-b="publish">${sent ? 'Send again' : 'Publish to the public page'}</button>${Object.keys(published.done).length ? '<button type="button" data-b="pull">Copy the public ticks here</button>' : ''}`;
  } else if (!foreign() && cur.fine && !isOwn()) {          // ticked as one country, but this list only has its parts, and which ones is not for the site to guess
    const v = store.data.visits, open = club.split.filter((i) => i in v && !partsOf.get(i).some((j) => j in v) && partsOf.get(i).some((j) => cur.ids.includes(j)) && !store.data.asked.includes(i)); if (!open.length) return;
    b.hidden = false; b.innerHTML = `<p>This list splits up ${open.length === 1 ? 'a country' : 'some countries'} you ticked. Pick the parts you visited.</p>${open.map((i) => `<button type="button" data-b="split" data-id="${i}">${esc(byId.get(i).name)}</button>`).join('')}<button type="button" class="x" data-b="asked" aria-label="Close this message">X</button>`;
  }
}

function renderLists() {
  const opt = (l) => `<option value="${esc(l.id)}">${esc(l.name)}</option>`, group = (name, ls) => `<optgroup label="${esc(name)}">${ls.map(opt).join('')}</optgroup>`;
  $('lists').innerHTML = (cur.kind === 'shared' ? `<option value="shared">${esc(cur.name)} (shared)</option>` : '')
    + group('Yours', [...Object.entries(AUTO).map(([id, name]) => ({ id, name })), ...store.data.lists, { id: '+', name: 'Make a new list...' }]) + (Object.keys(published.done).length ? group('Public', [{ id: 'owner', name: "Site owner's countries" }]) : '')
    + [...new Set(lists.map((l) => l.group))].map((g) => group(g, lists.filter((l) => l.group === g))).join('');
  $('lists').value = cur.id;
  const link = (u, t) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)}</a>`;
  const about = { preset: cur.fine ? `${cur.id === 'world' ? `The ${cur.ids.length} countries and territories` : cur.id === 'territories' ? 'The territories' : `The countries and territories in ${cur.name}`} on the list of the Travelers' Century Club, as of ${niceDate(club.asOf)}.` : `${cur.about}${cur.checked ? ` Checked ${niceDate(cur.checked)}.` : ''}`, auto: cur.id === 'been' ? 'Every country and territory you ticked, on any list.' : `Every country${store.data.territories ? ' and territory' : ''} you have not ticked yet.`, owner: `Published ${niceDate(published.updated.slice(0, 10))}.`, shared: 'From a share link.', own: 'Your own list.' }[cur.kind];
  $('foot').innerHTML = `${esc(about)} ${foreign() ? '' : 'Ticks count on every list and are saved only in this browser.'} <a href="#" data-f="csv">Download as CSV</a>${isOwn() ? ' · <a href="#" data-f="rename">Rename</a> · <a href="#" data-f="delete">Remove list</a>' : ''}<br>
    Check ${link('https://travel.gc.ca/travelling/advisories', 'travel advice')} before you go. Outlines: ${link('https://www.naturalearthdata.com/', 'Natural Earth')}, a simplified view that takes no side in any dispute. Facts: ${link('https://github.com/mledoze/countries', 'mledoze/countries')}, ${link('https://data.worldbank.org/indicator/SP.POP.TOTL', 'World Bank')}${cur.fine ? `, ${link('https://www.wikidata.org/', 'Wikidata')}. Territories: ${link(club.source, "Travelers' Century Club")}, which has no part in this site` : ''}. Relief: ${link('https://registry.opendata.aws/terrain-tiles/', 'Terrain Tiles')}. Mountains: ${link('https://ethanlabbe.github.io/mountain-tracker/', 'Summit Ledger')}.`;
}

function refresh() {
  // the two automatic lists change as you tick
  if (cur.kind === 'auto' && map && cur.ids.join() !== map.places.map((p) => p.id).join()) { if (sel && !cur.ids.includes(sel)) { sel = null; map.select(null); } map.setPlaces(rows(), { fit: false }); }
  renderTally(); renderRows(); renderWall(); renderCard(); renderBanner(); map?.refresh(rows());
}
/** the outlines that go with the open list */
function setOutlines() {
  if (!map) return; if (!cur.fine) return map.setOutlines({ shapes, locator }); if (clubMap) return map.setOutlines(clubMap);
  loadClubMap().then(() => { if (cur.fine) map.setOutlines(clubMap); }, () => {});
}
function renderAll(fit) { setOutlines(); map?.setPlaces(rows(), { fit }); map?.select(sel, false); renderLists(); refresh(); }

function select(id, fly = true) {
  // on a phone the map covers the list: closing the card goes back to where you tapped the country
  const back = !id && phone.matches && view === 'map' ? cameFrom : null; if (id && view !== 'map') { const was = view; setView('map'); cameFrom = was; }
  sel = id; let on;
  if (id) { const folds = new Set(store.data.folds), n = folds.size; foldsOf(look(id)).forEach((k) => folds.delete(k)); if (folds.size < n) { setFolds(folds); renderRows(); } }   // picked on the map: open its group
  document.querySelectorAll('.row').forEach((r) => { r.classList.toggle('on', r.dataset.id === id); if (r.dataset.id === id) on = r; });
  if (on && !phone.matches) on.scrollIntoView({ block: 'nearest' });
  renderCard(); map?.select(id, fly && !!id); if (back) setView(back);
}
/** a country picked on the map, which may not be on the open list */
function pick(id) {
  if (cur.ids.includes(id)) return select(id);
  const p = look(id); if (!p) return;
  toast(`${p.name} is not on this list.`, 'Show it', () => {
    openList(p.kind === 'territory' && !store.data.territories ? 'territories' : 'world', { fit: false });
    if (cur.ids.includes(id)) select(id); else if (cur.ids.includes(p.of)) select(p.of); else showParts(id);
  });
}
/** a country this list only has in parts: look them up in the list */
function showParts(id) { $('q').value = byId.get(id).name; $('show').value = 'all'; renderRows(); renderWall(); if (phone.matches && view === 'map') setView('list'); map?.fit(rows().filter((p) => p.of === id), 1300); }
/** map, list or wall. The list tab only exists on phones: on a wide screen the list is always beside the map or the gallery. */
function setView(v) {
  view = v; cameFrom = null; document.querySelector('.sheet').dataset.view = v; $('wall').hidden = v !== 'wall';
  for (const k of ['map', 'list', 'wall']) $('view-' + k).setAttribute('aria-pressed', v === k);
  renderWall(); if (v === 'map') map?.shown();
}
const menu = (open) => { $('tools').classList.toggle('open', open); $('menu').setAttribute('aria-expanded', open); };

// ---- dialogs and messages ----------------------------------------------------------
function dialog(html, acts = {}, ready) {
  const d = $('dlg'); d.innerHTML = `<div class="dlg"><button type="button" class="x" data-a="x" aria-label="Close">X</button>${html}</div>`;
  d.querySelector('h2').id = 'dlg-title'; d.onchange = null;
  d.onclick = (e) => { const a = e.target.closest('[data-a]')?.dataset.a; if (a === 'x' || e.target === d) closeDialog(); else if (a) acts[a]?.(e); };
  if (!d.open) d.showModal(); ready?.(d);
}
const closeDialog = () => { if ($('dlg').open) $('dlg').close(); };
let toastT; function toast(msg, act, fn) { const t = $('toast'); t.textContent = msg; if (act) { const b = document.createElement('button'); b.type = 'button'; b.textContent = act; b.onclick = () => { t.classList.remove('show'); fn?.(); }; t.append(b); } if (t.showPopover) { t.popover = 'manual'; t.hidePopover(); t.showPopover(); } /* above an open window */ t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), act ? 12000 : 4200); }
const askFiles = (accept, multiple, then) => { const f = $('file'); f.accept = accept; f.multiple = multiple; f.value = ''; f.onchange = () => f.files.length && then([...f.files]); f.click(); };
function download(name, text) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff', text], { type: 'text/csv' }));   // the mark tells Excel it is UTF-8, or it garbles accents
  a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); }
function dropzone(el, then) {
  el.ondragover = (e) => { e.preventDefault(); el.classList.add('over'); }; el.ondragleave = () => el.classList.remove('over');
  el.ondrop = (e) => { e.preventDefault(); el.classList.remove('over'); if (e.dataTransfer.files.length) then([...e.dataTransfer.files]); };
}

// ---- adding countries: by name, from files, or from a linked photo folder ---------------------------------
function importDialog(into = isOwn() ? 'cur' : 'none') {
  dialog(`<h2>Add countries</h2>
    ${IOS ? `<div class="box"><h3>From your photos</h3><p>An iPhone lets a website read only the photos you pick, so pick as many as you can:</p><ol><li>Tap Choose photos, then Photo Library.</li><li>Tap Options and make sure Location is on.</li><li>Drag across the photos to select many at once. A few from each trip are enough.</li></ol><div class="acts"><button type="button" class="hot" data-a="photos">Choose photos</button></div><p>They are read on this phone and never uploaded.</p></div>` : ANDROID ? '<div class="box" id="folder" hidden></div>' : ''}
    <label class="field">Type or paste one country per line<textarea id="txt" spellcheck="false" placeholder="Canada&#10;Japan, 2019&#10;Iceland, visited, 2023-06-12&#10;Peru, to visit"></textarea></label>
    <label class="field">Lines with no status are<select id="assume"><option value="done">visited</option><option value="todo">to visit</option></select></label>
    <label class="field">Put them on<select id="into"><option value="none">no list, just tick the visited ones</option><option value="new">a new list</option>${isOwn() ? `<option value="cur">${esc(cur.name)}</option>` : ''}</select></label>
    <div class="acts"><button type="button" class="hot" data-a="go">Find these countries</button></div>
    <div class="box" id="drop"><h3>Or add files</h3><p>Drop them here. Photos (JPEG, HEIC), tracks (GPX, TCX, KML) and a Google Timeline export (JSON) are ticked off by where and when you were. A list can be CSV, TXT or JSON. Files are read in this browser and never uploaded.</p><div class="acts"><button type="button" data-a="files">Choose files</button><button type="button" data-a="sample">Get a sample CSV</button></div></div>
    ${IOS || ANDROID ? '' : '<div class="box" id="folder" hidden></div>'}
    <details><summary>Good to know</summary><ul><li>In Excel or Google Sheets, save your list as CSV first.</li><li>Google Timeline now lives on your phone. Export it from the phone's location settings.</li><li>Photos sent through chat apps usually lose their location. Use the originals.</li><li>An airport stop counts if a photo was taken there. Untick any you do not count.</li></ul></details>`, {
    files: async () => {
      if (ANDROID && 'showOpenFilePicker' in window) {            // the Files app hands over originals, Android's photo picker blanks the location
        try { return takeFiles(await Promise.all((await showOpenFilePicker({ multiple: true })).map((h) => h.getFile()))); } catch (e) { if (e.name !== 'AbortError') toast('Those files could not be opened. Try linking the folder instead.'); return; }
      }
      askFiles('.jpg,.jpeg,.heic,.heif,.gpx,.tcx,.kml,.json,.csv,.txt,.tsv,.md', true, takeFiles);
    },
    photos: () => askFiles('image/jpeg,image/heic,image/heif', true, takeFiles), ...folderActs,      // naming HEIC keeps iPhone from converting, which drops the location
    sample: () => download('countries-sample.csv', 'name,status,date,note\nJapan,visited,2019-07,Kyoto and Hokkaido\nIceland,visited,2023,\nPeru,to visit,,\n'),
    go: () => {
      let got; try { got = parseList($('txt').value); } catch { return toast('That JSON could not be read. Check it, or use CSV.'); }
      if (!got.length) return toast('Type or upload at least one country first.');
      const find = matcher(named()); reviewImport(got.map((r) => ({ ...r, hit: find(r.name) })), $('assume').value === 'done', $('into').value, $('txt').dataset.name);
    },
  }, () => { dropzone($('drop'), takeFiles); $('into').value = into; folderBox(); });
}
/** a list of names goes into the text box to check, anything with positions in it goes to photo sync */
async function takeFiles(files) {
  if (files.some((f) => /\.(xlsx?|numbers)$/i.test(f.name))) return toast('That is a spreadsheet file. Save it as CSV and add the CSV.');
  const names = [], located = [];
  for (const f of files) {
    const timeline = /\.json$/i.test(f.name) && /semanticSegments|timelineObjects|latitudeE7|topCandidate/.test(decode(await f.slice(0, 2e5).arrayBuffer()));
    (/\.(csv|txt|tsv|md|json)$/i.test(f.name) && !timeline ? names : located).push(f);
  }
  if (located.length) { await readFiles(located); if (names.length) toast(`Left out: ${names.map((f) => f.name).join(', ')}. Add a list of names on its own.`); return; }
  const [f] = names; if (names.length > 1) return toast('Add one list of names at a time.');
  if (f.size > 2e6) return toast('That file is over 2 MB, too big for a list of countries.');
  const text = decode(await f.arrayBuffer()), box = $('txt'); if (!box) return;       // closed while reading
  box.value = text; box.dataset.name = f.name.replace(/\.\w+$/, ''); box.focus(); toast(`${f.name} loaded. Check it, then find the countries.`);
}

/** The places a typed name can mean. "Sicily" is Italy, or a place of its own with the territories on. */
function named() {
  const names = (i) => { const p = byId.get(i); return [p.name, ...p.aliases]; };
  if (!store.data.territories) return places.map((p) => (partsOf.has(p.id) ? { ...p, aliases: [...p.aliases, ...partsOf.get(p.id).flatMap(names)] } : p));
  const taken = new Set([...byId.keys()].filter(isPart).flatMap(names).map(norm));
  return [...club.ids, ...club.split].map(clubOf).map((p) => (p.kind === 'part' ? p : { ...p, aliases: p.aliases.filter((a) => !taken.has(norm(a))) }));
}
function reviewImport(found, assume, into, name = 'My countries') {
  const miss = found.filter((f) => !f.hit).length, guess = found.some((f) => f.hit?.guess), options = named().sort((a, b) => a.name.localeCompare(b.name)).map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
  dialog(`<h2>${many(found.length, 'line', 'lines')} read</h2><p>${miss ? `${many(miss, 'name was', 'names were')} not recognised. Pick the country, or leave it out.` : 'All of them were recognised.'}${guess ? ' Check the guesses: the spelling was off.' : ''}</p>
    ${into === 'new' ? `<label class="field">List name<input type="text" id="lname" maxlength="60" value="${esc(name)}"></label>` : ''}
    <div class="found">${found.map((f, i) => `<div><input type="checkbox"${f.hit ? ' checked' : ''} data-i="${i}" aria-label="Add ${esc(f.name)}"><span>${f.hit ? esc(f.hit.place.name) : `<select data-fix="${i}" aria-label="Which country is ${esc(f.name)}?"><option value="">Which one?</option>${options}</select>`}${!f.hit || norm(f.name) !== norm(f.hit.place.name) ? `<br><small class="${f.hit && !f.hit.guess ? '' : 'bad'}">${f.hit?.guess ? 'guessed from' : 'you wrote'} "${esc(f.name)}"</small>` : ''}</span><small>${f.status ?? assume ? `visited${f.date ? ` ${esc(niceDate(f.date))}` : ''}` : 'to visit'}</small></div>`).join('')}</div>
    <div class="acts"><button type="button" class="hot" data-a="add">${into === 'none' ? 'Tick these off' : into === 'new' ? 'Make the list' : 'Add to this list'}</button><button type="button" data-a="back">Back</button></div>`, {
    back: () => importDialog(into),
    add: () => {
      const keep = [...$('dlg').querySelectorAll('[data-i]:checked')].map((c) => found[+c.dataset.i]).filter((f) => f.hit); if (!keep.length) return toast('Pick at least one country first.');
      const was = snapshot(), label = $('lname')?.value, ids = [...new Set(keep.map((f) => f.hit.place.id))], ticks = keep.filter((f) => f.status ?? assume).map((f) => ({ id: f.hit.place.id, date: f.date })), n = addVisits(ticks).length;
      for (const f of keep) if (f.note) store.data.notes[f.hit.place.id] ??= f.note;
      closeDialog();
      if (into === 'new') newList(label, ids);
      else if (into === 'cur') { const l = cur.raw; l.ids.push(...ids.filter((i) => !l.ids.includes(i))); persist(); openList(l.id); }
      else { persist(); if (foreign()) openList('been'); else refresh(); }
      const idle = into === 'none' && keep.length > ticks.length ? ` ${keep.length - ticks.length} to visit left as ${keep.length - ticks.length === 1 ? 'it is' : 'they are'}.` : '';
      if (n) toast(`${many(n, 'visit', 'visits')} added.${idle}`, 'Undo', () => restore(was)); else toast(into === 'none' ? `Nothing new to tick.${idle}` : `${many(ids.length, 'country', 'countries')} added to the list.`);
    },
  }, (d) => { d.onchange = (e) => { const i = e.target.dataset.fix; if (i === undefined) return; const p = (store.data.territories ? clubOf : (x) => byId.get(x))(e.target.value); found[i].hit = p ? { place: p, guess: false } : null; d.querySelector(`[data-i="${i}"]`).checked = !!p; }; });
}

// ---- photo sync: photos, tracks and Google Timeline in, visited countries out ---------------------------------
const TRACK = /\.(gpx|tcx|kml)$/i, PHOTO = /\.(jpe?g|heic|heif)$/i;
const ANDROID = /Android/.test(navigator.userAgent), IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);      // an iPad calls itself a Mac
/** null when a photo carries no position */
async function pointsOf(f) {
  if (PHOTO.test(f.name) || /^image\//.test(f.type)) {          // the position usually sits near the start of the file, in some HEIC files further on
    const p = parsePhoto(await f.slice(0, 262144).arrayBuffer()) ?? (/\.hei/i.test(f.name) && f.size > 262144 ? parsePhoto(await f.slice(0, 4e6).arrayBuffer()) : null);
    return p && { points: [p], recorded: true };
  }
  return TRACK.test(f.name) ? parseTrack(await f.text()) : parseTimeline(await f.text());
}
let linked = null;      // the linked folder, as last read from storage
/** the folder part of "Add countries": Chrome and its relatives, on computers and Android. Safari and Firefox cannot link a folder. */
async function folderBox() {
  const el = $('folder'); if (!el) return;
  if (!('showDirectoryPicker' in window)) { if (ANDROID) { el.hidden = false; el.innerHTML = '<h3>From all your photos</h3><p>This browser cannot open your camera folder. Open this page in Chrome to read all your photos at once.</p>'; } return; }
  linked = await kv.get('folder'); const dir = linked; if (!el.isConnected) return;
  const how = ANDROID ? '<p>Read every photo your camera took, in one go:</p><ol><li>Tap the button. Your phone\'s file window opens.</li><li>Open the folder DCIM. If you do not see it, open the menu and tap your phone\'s name first.</li><li>Tap Use this folder, then Allow.</li></ol><p>Photos are read on this phone and never uploaded.</p>' : '<p>Link it once. New photos in it are picked up whenever you open this page.</p>';
  el.hidden = false; el.innerHTML = `<h3>${ANDROID ? 'From all your photos' : 'Or link a photo folder'}</h3>${dir ? `<p>Linked to <b>${esc(dir.name)}</b>. ${ANDROID ? 'Tap Check now after a trip to read the new photos.' : 'New photos are picked up whenever you open this page.'}</p>` : how}<div class="acts"><button type="button"${ANDROID && !dir ? ' class="hot"' : ''} data-a="link">${dir ? 'Link a different folder' : ANDROID ? 'Open my camera folder' : 'Link a folder'}</button>${dir ? '<button type="button" data-a="scan">Check now</button><button type="button" data-a="unlink">Unlink</button>' : ''}</div>`;
}
const folderActs = {
  link: async () => {
    let h; try { h = await showDirectoryPicker({ id: 'photos', mode: 'read' }); } catch (e) { if (e.name !== 'AbortError') toast(`That folder could not be opened. Try ${ANDROID ? 'DCIM, or Camera inside it' : 'a folder inside Pictures'}.`); return; }
    scans++; await kv.set('folder', h); await kv.del('seen'); await kv.del('found'); scanFolder(h, true);
  },
  scan: async () => { if ((await linked.requestPermission({ mode: 'read' })) === 'granted') scanFolder(linked, true); else toast('The browser needs permission to read that folder.'); },
  unlink: async () => { scans++; await kv.del('folder'); await kv.del('seen'); await kv.del('found'); folderBox(); },
};
/** Keeps count in a window of its own while many photos are read, and keeps a phone from going to sleep. Closing it stops the reading. */
function progress(stopped) {
  let lock; navigator.wakeLock?.request('screen').then((l) => { lock = l; if (over) l.release(); }).catch(() => {}); let over = false;
  dialog(`<h2>Reading your photos</h2><p id="count" role="status">Starting...</p><p>Keep this page open. With thousands of photos this can take a few minutes.</p><div class="acts"><button type="button" data-a="x">Stop</button></div>`);
  const line = $('count'); return { stopped: () => !line.isConnected || !$('dlg').open, say: (s) => { line.textContent = s; }, end: () => { over = true; lock?.release(); } };
}
const noPlace = (n, folder) => `${many(n, 'photo has', 'photos have')} no location saved.${folder ? ' If that is most of them, turn on location in your camera app for the next trip.' : ANDROID ? ' If your camera does save it, open the camera folder instead: Android removes the location from photos picked one by one.' : IOS ? ' In the photo picker, tap Options and turn Location on, then pick them again.' : ''}`;

async function readFiles(files) {
  const points = [], bad = [], p = files.length > 20 ? progress() : null; let blank = 0, read = 0;
  for (const [i, f] of files.entries()) {
    if (p && i % 20 === 0) { p.say(`${num(i)} of ${num(files.length)} read`); await new Promise((r) => setTimeout(r)); if (p.stopped()) return p.end(); }
    try { const t = await pointsOf(f); if (!t) { blank++; continue; } if (!t.points.length) throw new Error('empty'); read++; for (const p of t.points) points.push({ ...p, plan: !t.recorded }); } catch { bad.push(f.name); }
  }
  p?.end(); reviewVisits(points, { read, blank, bad });
}
// Argentina, Britain and Chile claim the same part of Antarctica, so a position there cannot tell which of the three it was
const CLAIMS = ['qg', 'qb', 'qc'];
/** Which places these points are in, on the club's map when the territories are on. Null when that map did not load. */
async function placesAt(...sets) {
  let l = locator; if (store.data.territories) try { l = (await loadClubMap()).locator; } catch { return null; }
  return sets.map((points) => { const got = visitsIn(points, l), claim = got.find((v) => CLAIMS.includes(v.id)); return [...got.filter((v) => !CLAIMS.includes(v.id)), ...(claim ? CLAIMS.map((id) => ({ ...claim, id, how: 'claim' })) : [])]; });
}
async function reviewVisits(points, { read, blank, bad, folder }) {
  const at = await placesAt(points.filter((p) => !p.plan), points.filter((p) => p.plan)); if (!at) return closeDialog();
  const been = at[0], ids = new Set(been.map((v) => v.id)), known = (id) => dateOf(store.data.visits, id, store.data.territories) !== undefined, plans = at[1].filter((v) => !ids.has(v.id)).map((v) => ({ ...v, how: 'plan' }));
  const list = [...been, ...plans].filter((v) => byId.has(v.id));
  const skip = `${bad.length ? `<p class="warn">Could not read: ${esc(bad.slice(0, 5).join(', '))}${bad.length > 5 ? ` and ${bad.length - 5} more` : ''}.</p>` : ''}${blank ? `<p class="warn">${noPlace(blank, folder)}</p>` : ''}`;
  if (!list.length) return dialog(`<h2>No countries found</h2><p>${many(read, 'file', 'files')} with a location read.</p>${skip}<div class="acts"><button type="button" data-a="x">Close</button></div>`);
  const why = (v) => ({ sure: '', border: `right at the border with ${byId.get(v.other)?.name ?? 'a neighbour'}`, flown: 'only flown over', plan: 'from a file with no times, maybe only a plan', claim: 'three countries claim this land: pick the one whose base you visited' }[v.how]), fresh = list.filter((v) => !known(v.id)).length;
  dialog(`<h2>${many(list.length, 'country', 'countries')} found</h2><p>${fresh ? `${fresh} new.` : 'You already ticked all of them.'}${list.some((v) => v.how !== 'sure') ? ' Doubtful ones are listed last and start unticked.' : ''}</p>${skip}
    <div class="found">${list.map((v, i) => `<div><input type="checkbox" data-i="${i}" id="v${i}"${v.how === 'sure' ? ' checked' : ''}><label for="v${i}">${esc(byId.get(v.id).name)}${why(v) ? `<br><small class="bad">${esc(why(v))}</small>` : ''}</label><small>${known(v.id) ? 'already ticked' : esc(niceDate(localDay(v.t)) || 'no date')}</small></div>`).join('')}</div>
    <div class="acts"><button type="button" class="hot" data-a="ok">Tick these off</button></div>`, {
    ok: () => {
      const was = snapshot(), n = addVisits([...$('dlg').querySelectorAll('[data-i]:checked')].map((c) => list[+c.dataset.i]).map((v) => ({ id: v.id, date: localDay(v.t) }))).length; closeDialog(); persist(); if (foreign()) openList('been'); else refresh();
      if (n) toast(`${many(n, 'country', 'countries')} updated.`, 'Undo', () => restore(was)); else toast('Nothing new to tick.');
    },
  });
}

let scans = 0;          // only the latest scan goes on
async function scanFolder(dir, loud) {
  const me = ++scans, p = loud ? progress() : null, off = () => me !== scans || !!p?.stopped(), seen = new Set((await kv.get('seen')) ?? []), points = (await kv.get('found')) ?? [];      // found: what a scan that was cut short had read
  let bad = 0, blank = 0, read = 0, group = [], kept = 0;
  const keep = async () => { if (me !== scans) return; await kv.set('found', points); await kv.set('seen', [...seen]); };
  const flush = async () => {          // eight files at a time: a phone holds thousands
    const now = group; group = [];
    await Promise.all(now.map(async ([key, h]) => { try { const t = await pointsOf(await h.getFile()); if (!t) blank++; else if (t.recorded) { read++; for (const q of t.points) points.push(q); } } catch { bad++; } seen.add(key); }));
    const n = read + blank + bad; p?.say(`${num(n)} read so far`); if (n - kept >= 400) { kept = n; await keep(); }
  };
  const walk = async (d, depth, at) => { for await (const [n, h] of d.entries()) {
    if (off()) return; if (n.startsWith('.')) continue;          // thumbnails and the bin
    if (h.kind === 'directory') { if (depth < 4) await walk(h, depth + 1, at + n + '/'); } else if ((TRACK.test(n) || PHOTO.test(n)) && !seen.has(at + n)) { group.push([at + n, h]); if (group.length >= 8) await flush(); }
  } };
  try { await walk(dir, 0, ''); if (!off()) await flush(); } catch { await keep(); p?.end(); if (me === scans && loud) { closeDialog(); toast('That folder could not be read. Link it again.'); } return; }
  p?.end(); if (off()) { await keep(); return; }
  if (store.data.territories && points.length) try { await loadClubMap(); } catch { await keep(); return loud && closeDialog(); }       // without the map they would count as read and be lost
  await kv.set('seen', [...seen]); await kv.del('found');
  if (loud) { if (points.length || blank) return reviewVisits(points, { read, blank, bad: [], folder: true }); closeDialog(); return toast(`Nothing new in that folder.${bad ? ` ${bad} unreadable.` : ''}`); }   // you are watching: you get the last word
  const at = points.length ? await placesAt(points) : null; if (!at) return;
  const was = snapshot(), got = addVisits(at[0].filter((v) => v.how === 'sure' && byId.has(v.id) && dateOf(store.data.visits, v.id, store.data.territories) === undefined).map((v) => ({ id: v.id, date: localDay(v.t) }))).map((i) => byId.get(i).name);
  if (got.length) { persist(); refresh(); toast(`Photo sync: ${got.slice(0, 3).join(', ')}${got.length > 3 ? ` and ${got.length - 3} more` : ''} ticked off.`, 'Undo', () => restore(was)); }
}

// ---- share and publish --------------------------------------------------------------------------
async function shareDialog() {
  const base = location.origin + location.pathname, from = cur.kind === 'preset' ? cur.id : cur.from, url = `${base}#s=${await packList({ name: cur.name, from: from && cur.fine ? `${from}+` : from, ids: cur.ids, visits: Object.fromEntries(rows().filter((p) => p.done).map((p) => [p.id, p.date])) })}`, plain = `${base}#list=${cur.id}`;
  dialog(`<h2>Share "${esc(cur.name)}"</h2><p>The link holds a snapshot: which countries are ticked, and when. Notes are left out. Send a new link after your next trip.</p>
    <label class="field">Link<input type="text" id="url" readonly value="${esc(url)}"></label>${cur.kind === 'preset' ? `<label class="field">Or the list without your ticks<input type="text" id="plain" readonly value="${esc(plain)}"></label>` : ''}<div class="acts"><button type="button" class="hot" data-a="copy">Copy link</button><button type="button" data-a="csv">Download as CSV</button></div>`, {
    copy: async () => { try { await navigator.clipboard.writeText(url); toast('Link copied.'); } catch { $('url').select(); toast('Press Ctrl+C to copy.'); } }, csv: saveCsv,
  }, () => $('url').select());
}
const saveCsv = () => download(`${slug(cur.name)}.csv`, toCsv(rows()));

function publish() {
  const v = store.data.visits, lines = Object.keys(v).sort().map((id) => (v[id] ? `${id} ${v[id]}` : id));
  const body = `Submit this issue to update the public page. Only the repository owner's issues are used.\n\n\`\`\`\n${lines.join('\n') || 'none'}\n\`\`\`\n`;
  window.open(`https://github.com/${cfg.repo}/issues/new?title=${encodeURIComponent(`[progress] ${lines.length} visited`)}&body=${encodeURIComponent(body)}`, '_blank', 'noopener');
  store.data.sent = JSON.stringify(v); store.save(); renderBanner();
}

// ---- events ----------------------------------------------------------------------------------------
const moreLabel = () => { const b = $('territories'); b.textContent = `Territories: ${store.data.territories ? 'on' : 'off'}`; b.setAttribute('aria-pressed', !!store.data.territories); };
function wire() {
  $('lists').onchange = (e) => { const v = e.target.value; if (v === '+') { e.target.value = cur.id; importDialog('new'); } else if (v !== 'shared') openList(v); };
  $('open-import').onclick = () => importDialog(); $('open-share').onclick = shareDialog;
  $('view-map').onclick = () => setView('map'); $('view-list').onclick = () => setView('list'); $('view-wall').onclick = () => setView('wall');
  $('menu').onclick = () => menu(!$('tools').classList.contains('open'));
  document.addEventListener('click', (e) => { if (!e.target.closest('#menu')) menu(false); });
  document.querySelector('.skip').onclick = () => phone.matches && setView('list');
  phone.addEventListener('change', () => { if (!phone.matches && view === 'list') setView('map'); else map?.map.resize(); });
  $('fit').onclick = () => map?.fit(rows());
  $('globe').onclick = (e) => { const on = e.currentTarget.getAttribute('aria-pressed') !== 'true'; e.currentTarget.setAttribute('aria-pressed', on); store.data.globe = on; store.save(); map?.setGlobe(on); if (!sel) map?.fit(rows()); };
  const label = () => { $('theme').textContent = theme() === 'day' ? 'Night' : 'Day'; }; label();
  $('theme').onclick = () => { const t = theme() === 'day' ? 'night' : 'day'; document.documentElement.dataset.theme = t; store.data.theme = t; store.save(); label(); map?.setTheme(t); renderWall(); for (const i of document.querySelectorAll('[data-art]')) i.src = artSrc(i.dataset.art); };
  moreLabel();
  $('territories').onclick = () => {
    const on = store.data.territories = !store.data.territories; persist(); moreLabel(); if (cur.kind === 'shared') return toast(`Territories are ${on ? 'on' : 'off'} for your own lists.`);
    const was = cur.ids.join(); cur = listOf(cur.id); if (sel && !cur.ids.includes(sel)) sel = null; renderAll(!sel);
    toast(cur.ids.join() === was ? `Territories are ${on ? 'on' : 'off'}. This list stays the same, see Every Country or a continent.` : on ? `Now on the Travelers' Century Club list: ${many(cur.ids.length, 'place', 'places')} here.` : `Back to countries: ${cur.ids.length} here. Your ticks are kept.`);
  };
  for (const id of ['q', 'show', 'sort']) $(id).oninput = () => { renderRows(); renderWall(); };
  $('rows').onclick = (e) => {
    if (e.target.closest('[data-clear]')) { $('q').value = ''; $('show').value = 'all'; renderRows(); return renderWall(); }
    if (e.target.closest('[data-add]')) return importDialog();
    const key = e.target.closest('[data-fold]')?.dataset.fold;
    if (key) {
      const folds = new Set(store.data.folds); if (!folds.delete(key)) folds.add(key); setFolds(folds); renderRows();
      const h = [...$('rows').querySelectorAll('[data-fold]')].find((x) => x.dataset.fold === key); h.focus({ preventScroll: true }); return h.parentNode.scrollIntoView({ block: 'nearest' });
    }
    const zoom = e.target.closest('[data-zoom]')?.dataset.zoom;
    if (zoom) { const world = worldwide(), there = rows().filter((p) => foldsOf(p, world).includes(zoom)); if (sel) select(null); if (view !== 'map') setView('map'); return map?.fit(there, 1300); }
    const id = e.target.closest('.row')?.dataset.id; if (!id) return;
    if (e.target.closest('.tick')) setDone(id, !row(id).done); else if (e.target.closest('[data-open]')) select(id);
  };
  $('skyline').onclick = (e) => { const id = e.target.closest('g')?.dataset.id; if (id) select(id); };
  $('wall-sort').innerHTML = $('sort').innerHTML; $('wall-sort').oninput = (e) => { $('sort').value = e.target.value; renderRows(); renderWall(); };
  const wallKeys = () => [...$('prints').querySelectorAll('[data-fold]')];
  $('wall-fold').onclick = () => { const folds = new Set(store.data.folds), b = wallKeys(), close = b.some((x) => x.ariaExpanded === 'true'); for (const x of b) if (close) folds.add(x.dataset.fold); else folds.delete(x.dataset.fold); setFolds(folds); renderWall(); };
  $('wall').onclick = (e) => {
    const key = e.target.closest('[data-fold]')?.dataset.fold;
    if (key) { const folds = new Set(store.data.folds); if (!folds.delete(key)) folds.add(key); setFolds(folds); renderWall(); const h = wallKeys().find((x) => x.dataset.fold === key); h.focus({ preventScroll: true }); return h.closest('.land').scrollIntoView({ block: 'nearest' }); }
    const id = e.target.closest('.print')?.dataset.id; if (id) select(id);
  };
  $('card').onclick = (e) => {
    if (!sel) return;
    if (e.target.closest('[data-x]')) select(null); else if (e.target.closest('[data-done]')) setDone(sel, !row(sel).done);
    else if (e.target.closest('[data-del]')) { const ids = cur.raw.ids, i = ids.indexOf(sel), id = sel; ids.splice(i, 1); persist(); sel = null; renderAll(false); toast(`${look(id).name} removed from this list.`, 'Undo', () => { ids.splice(i, 0, id); persist(); renderAll(false); }); }
  };
  $('card').onchange = (e) => {
    if (!sel) return;
    if (e.target.matches('[data-date]')) { const v = cleanDate(e.target.value); if (e.target.value.trim() && !v) { e.target.value = row(sel).date; return toast('Write the date as 2019, 2019-07 or 2019-07-14.'); } store.data.visits[sel] = v; persist(); refresh(); }
    if (e.target.matches('[data-note]')) { const t = e.target.value.slice(0, 2000); if (t) store.data.notes[sel] = t; else delete store.data.notes[sel]; persist(); }
  };
  $('banner').onclick = (e) => {
    const b = e.target.closest('[data-b]')?.dataset.b;
    if (b === 'hush') { cur.hush = true; renderBanner(); $('lists').focus(); }   // until the link is opened again
    if (b === 'save') newList(cur.name, [...cur.ids]);
    if (b === 'merge') { const was = snapshot(), n = addVisits(Object.entries(cur.visits).map(([id, date]) => ({ id, date })), true).length; persist(); openList(cur.from ?? 'been'); toast(`${many(n, 'visit', 'visits')} added to yours.`, 'Undo', () => restore(was)); }
    if (b === 'split') showParts(e.target.closest('[data-b]').dataset.id);
    if (b === 'asked') { store.data.asked = club.split.filter((i) => i in store.data.visits); persist(); renderBanner(); }
    if (b === 'home') openList('world'); if (b === 'publish') publish();
    if (b === 'pull') { const was = snapshot(); store.data.visits = { ...published.done }; persist(); refresh(); toast('Your ticks now match the public page.', 'Undo', () => restore(was)); }
  };
  $('foot').onclick = (e) => {
    const f = e.target.closest('[data-f]')?.dataset.f; if (!f) return; e.preventDefault(); if (f === 'csv') saveCsv();
    if (f === 'rename') dialog(`<h2>Rename list</h2><label class="field">Name<input type="text" id="lname" maxlength="60" value="${esc(cur.name)}"></label><div class="acts"><button type="button" class="hot" data-a="ok">Rename</button></div>`, { ok: () => { cur.raw.name = $('lname').value.trim() || cur.name; closeDialog(); persist(); openList(cur.id, { fit: false }); } });
    if (f === 'delete') { const l = cur.raw, i = store.data.lists.indexOf(l); store.data.lists.splice(i, 1); persist(); openList('world'); toast(`"${l.name}" removed. Your ticks are kept.`, 'Undo', () => { store.data.lists.splice(i, 0, l); persist(); openList(l.id); }); }
  };
  document.addEventListener('keydown', (e) => { if (e.key !== 'Escape' || $('dlg').open) return; if ($('tools').classList.contains('open')) { menu(false); $('menu').focus(); } else if (sel) select(null); });
  window.addEventListener('hashchange', openShared);
  window.addEventListener('storage', (e) => { if (e.key !== 'country-ledger.v1') return; store.load(); moreLabel(); if (!foreign()) { cur = listOf(cur.id); if (sel && !cur.ids.includes(sel)) sel = null; renderAll(false); } });   // ticked in another tab
}

async function openShared() {
  const direct = location.hash.match(/^#list=([a-z-]+)$/)?.[1]; if (direct && lists.some((l) => l.id === direct)) { openList(direct); return true; }
  if (!location.hash.startsWith('#s=')) return false;
  try {
    const s = await unpackList(location.hash.slice(3)), from = lists.find((l) => l.id === s.list.replace(/\+$/, '')), more = !!from && s.list.endsWith('+') && takesMore(from);          // "world+" is sent with its territories, whatever the reader has set
    const ids = from ? (more ? clubIds(from) : from.ids) : [...new Set(s.list.split(' ').filter((i) => byId.has(i)))];
    cur = { id: 'shared', kind: 'shared', name: s.name.slice(0, 60), from: from?.id, ids, fine: more || ids.some(isPart), visits: Object.fromEntries(Object.entries(s.visits).filter(([i]) => byId.has(i)).map(([i, d]) => [i, cleanDate(d)])) };
    store.data.folds = store.data.folds.filter((k) => !k.startsWith('shared/'));
    sel = null; $('card').hidden = true; renderAll(true); return true;
  } catch { toast('That share link is damaged. Ask for a new one.'); return false; }
}

async function start() {
  store.load();
  let raw, extraPlaces;
  try { [cfg, places, lists, published, raw, spots, extraPlaces] = await Promise.all(['config.json', 'data/places.json', 'data/lists.json', 'data/progress.json', 'data/shapes.json', 'data/flags.json', 'data/club.json'].map(getJson)); shapes = unpack(raw); }
  catch (e) { console.error(e); $('rows').innerHTML = '<div class="empty"><p>The country list could not be loaded. Check your connection and reload.</p></div>'; return; }
  places.forEach((p, i) => { byId.set(p.id, p); placeOrder.set(p.id, i); }); readClub(extraPlaces); locator = new Locator(shapes.polys);
  for (const l of store.data.lists) l.ids = l.ids.filter((i) => byId.has(i));
  wire(); setView('map'); cur = listOf(store.data.active);
  if (!(await openShared())) renderAll(false);
  const globe = store.data.globe ?? phone.matches; $('globe').setAttribute('aria-pressed', globe);      // a phone is too narrow for the flat world
  try {
    const { CountryMap } = await import('./map.js');
    map = new CountryMap($('map'), { theme: theme(), globe, shapes, locator, onSelect: pick, onFail: () => { $('map-fail').hidden = false; } }); window.__map = map; setOutlines(); map.setPlaces(rows());
  } catch (e) { console.error(e); map = null; $('map-fail').hidden = false; }
  const dir = 'showDirectoryPicker' in window ? await kv.get('folder') : null;
  if (dir) { if ((await dir.queryPermission({ mode: 'read' })) === 'granted') scanFolder(dir, false); else toast('Check your photo folder for new countries?', 'Check', async () => { if ((await dir.requestPermission({ mode: 'read' })) === 'granted') scanFolder(dir, true); }); }
}
start();
