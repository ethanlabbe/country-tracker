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

// ---- lists and visits ------------------------------------------------------
// You have been to a country or you have not, so a visit is stored once and shows on every list.
const AUTO = { been: 'Countries visited', todo: 'Countries to visit' };
const visits = () => cur.visits ?? store.data.visits;
/** someone else's ticks: a shared link, or the ones the site owner published */
const foreign = () => !!cur.visits;
const isOwn = () => cur.kind === 'own';

function listOf(id) {
  if (AUTO[id]) return { id, kind: 'auto', name: AUTO[id], get ids() { const v = store.data.visits; return id === 'been' ? places.filter((p) => p.id in v).map((p) => p.id) : lists[0].ids.filter((i) => !(i in v)); } };
  if (id === 'owner' && Object.keys(published.done).length) return { id, kind: 'owner', name: "Site owner's countries", visits: published.done, ids: [...new Set([...lists[0].ids, ...Object.keys(published.done)])] };
  const own = store.data.lists.find((l) => l.id === id); if (own) return { ...own, kind: 'own', raw: own };
  return { ...(lists.find((l) => l.id === id) ?? lists[0]), kind: 'preset' };
}
/** the open list, as rows to draw */
const rows = () => { const v = visits(); return cur.ids.map((id) => ({ ...byId.get(id), done: id in v, date: v[id] || '', note: foreign() ? '' : store.data.notes[id] ?? '' })); };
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
  const was = snapshot(), p = byId.get(id), v = store.data.visits; if (done) v[id] ??= ''; else delete v[id];
  persist(); fresh = done ? id : null; refresh(); fresh = null;      // a new stamp comes down with a thump, once
  if (!done) toast(`${p.name} is no longer ticked.`, 'Undo', () => restore(was));
  else if (cur.id === 'todo') toast(`${p.name} moved to "${AUTO.been}".`, 'Undo', () => restore(was));
  else toast(`${p.name} visited. ${rows().filter((x) => x.done).length} of ${cur.ids.length}.`);
});
/** adds visits without ever replacing a date that is already there. Answers the ids that changed. */
function addVisits(found) {
  const v = store.data.visits; return found.filter(({ id, date }) => { if (id in v && (v[id] || !date)) return false; v[id] = date || ''; return true; }).map((f) => f.id);
}

// ---- drawing the page ------------------------------------------------------------
const artSrc = (id) => `assets/art/${id}${theme() === 'night' ? '-night' : ''}.png`;
const artTag = (p) => `<img class="art${p.done ? '' : ' sketch'}" data-art="${p.id}" alt="" width="176" height="112" loading="lazy" src="${artSrc(p.id)}">`;
/** picks the ink: every continent stamps in its own colour (the --ink-... colours in style.css) */
const ink = (continent) => ` data-ink="${slug(continent)}"`;
/** the stamp on a visited country. Shape and tilt come from its code, so a country always has the same one. */
let fresh = null;
const code3 = (p) => p.aliases.findLast((a) => /^[A-Z]{3}$/.test(a)) ?? p.id.toUpperCase();
const stampTag = (p) => { const k = p.id.charCodeAt(0) * 7 + p.id.charCodeAt(1); return p.done ? `<span class="stamp s${k % 4}${p.id === fresh ? ' fresh' : ''}" style="--tilt:${(k % 19) - 9}deg"><i>${code3(p)}</i><b>Visited</b><i>${esc(niceDate(p.date) || '* * *')}</i></span>` : ''; };
/** the two lines of machine-readable text at the foot of a passport page */
const mrz = (p) => { const t = (s) => norm(s).toUpperCase().replace(/ /g, '<'), line = (s) => esc(s.padEnd(36, '<').slice(0, 36)); return `<p class="mrz" aria-hidden="true">${line(`P<${code3(p)}${t(p.name)}<<${t(p.capital)}`)}<br>${line(`${p.id.toUpperCase()}${String(Math.round(p.area)).padStart(8, '0')}<${p.done ? `VISITED<${p.date.replace(/-/g, '')}` : ''}`)}</p>`; };
const facts = (p) => [p.capital, p.done && p.date && niceDate(p.date)].filter(Boolean).join(' · ') || p.region;
const people = (p) => (p.pop >= 1e9 ? `${(p.pop / 1e9).toFixed(2)} billion` : p.pop >= 1e6 ? `${(p.pop / 1e6).toFixed(p.pop < 1e7 ? 1 : 0)} million` : num(p.pop));

// A list on several continents is grouped by continent, then region. Any other list is grouped by region.
const worldwide = () => new Set(cur.ids.map((i) => byId.get(i).continent)).size > 1;
// The +/- on a header folds its countries away, the name zooms the map to them. Folds are remembered per list in this browser.
const foldsOf = (p, world = worldwide()) => (world ? [p.continent, `${p.continent}|${p.region}`] : [p.region]).map((k) => `${cur.id}/${k}`);
const setFolds = (f) => { store.data.folds = [...f]; store.save(); };

function shown() {
  const q = norm($('q').value), f = $('show').value, s = $('sort').value;
  const out = rows().filter((p) => (f === 'all' || (f === 'done') === p.done) && (!q || [p.name, p.region, p.continent, p.capital, ...p.aliases].some((t) => ` ${norm(t)}`.includes(q.length < 3 ? ` ${q}` : q))));
  const by = { area: (a, b) => placeOrder.get(a.id) - placeOrder.get(b.id), size: (a, b) => b.area - a.area, pop: (a, b) => b.pop - a.pop, name: (a, b) => a.name.localeCompare(b.name), date: (a, b) => (b.date || '').localeCompare(a.date || '') || b.done - a.done };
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
    const extra = { size: `${num(p.area)} km²`, pop: `${people(p)} people` }[sort];
    html += `<div class="row${p.id === sel ? ' on' : ''}" data-id="${p.id}"${ink(p.continent)}><button type="button" class="open" data-open>${artTag(p)}<span><b>${esc(p.name)}</b><small>${esc(extra ?? facts(p))}</small></span></button>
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
    const h = 8 + 56 * Math.max(0, Math.min(1, (Math.log10(Math.max(p.pop, 1)) - lo) / (hi - lo))), x = i * w, b = Math.min(Math.max(w * 0.86, 1.4), 40), y = 72 - h, k = p.id.charCodeAt(0) + p.id.charCodeAt(1), wide = b > 8;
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
  $('wall').innerHTML = `<img class="hero" alt="Pixel art map for the list ${esc(cur.name)}" src="assets/art/hero-${hero}-${theme()}.png">` + shown().map((p) => `<button type="button" class="print" data-id="${p.id}"${ink(p.continent)}>${artTag(p)}${stampTag(p)}<b>${esc(p.name)}</b><span>${esc(facts(p))}</span></button>`).join('');
}

function renderCard() {
  const p = sel && row(sel), el = $('card'); if (!p) { el.hidden = true; return; }
  const list = [['Capital', p.capital], ['People', `${people(p)} (${p.popYear})`], ['Area', `${num(p.area)} km²`], ['Region', p.region], ['Languages', p.languages.join(', ')], ['Money', p.money]].filter(([, v]) => v);
  el.hidden = false; el.dataset.ink = slug(p.continent);
  el.innerHTML = `${artTag(p)}${stampTag(p)}<button type="button" class="x" data-x aria-label="Close">X</button><div class="card-in"><h2>${esc(p.name)}</h2>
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
  }
}

function renderLists() {
  const opt = (l) => `<option value="${esc(l.id)}">${esc(l.name)}</option>`, group = (name, ls) => `<optgroup label="${esc(name)}">${ls.map(opt).join('')}</optgroup>`;
  $('lists').innerHTML = (cur.kind === 'shared' ? `<option value="shared">${esc(cur.name)} (shared)</option>` : '')
    + group('Yours', [...Object.entries(AUTO).map(([id, name]) => ({ id, name })), ...store.data.lists, { id: '+', name: 'Make a new list...' }]) + (Object.keys(published.done).length ? group('Public', [{ id: 'owner', name: "Site owner's countries" }]) : '')
    + [...new Set(lists.map((l) => l.group))].map((g) => group(g, lists.filter((l) => l.group === g))).join('');
  $('lists').value = cur.id;
  const link = (u, t) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(t)}</a>`;
  const about = { preset: `${cur.about}${cur.checked ? ` Checked ${niceDate(cur.checked)}.` : ''}`, auto: cur.id === 'been' ? 'Every country and territory you ticked, on any list.' : 'Every country you have not ticked yet.', owner: `Published ${niceDate(published.updated.slice(0, 10))}.`, shared: 'From a share link.', own: 'Your own list.' }[cur.kind];
  $('foot').innerHTML = `${esc(about)} ${foreign() ? '' : 'Ticks count on every list and are saved only in this browser.'} <a href="#" data-f="csv">Download as CSV</a>${isOwn() ? ' · <a href="#" data-f="rename">Rename</a> · <a href="#" data-f="delete">Remove list</a>' : ''}<br>
    Check ${link('https://travel.gc.ca/travelling/advisories', 'travel advice')} before you go. Outlines: ${link('https://www.naturalearthdata.com/', 'Natural Earth')}, a simplified view that takes no side in any dispute. Facts: ${link('https://github.com/mledoze/countries', 'mledoze/countries')}, ${link('https://data.worldbank.org/indicator/SP.POP.TOTL', 'World Bank')}. Relief: ${link('https://registry.opendata.aws/terrain-tiles/', 'Terrain Tiles')}. Mountains: ${link('https://ethanlabbe.github.io/mountain-tracker/', 'Summit Ledger')}.`;
}

function refresh() {
  // the two automatic lists change as you tick
  if (cur.kind === 'auto' && map && cur.ids.join() !== map.places.map((p) => p.id).join()) { if (sel && !cur.ids.includes(sel)) { sel = null; map.select(null); } map.setPlaces(rows(), { fit: false }); }
  renderTally(); renderRows(); renderWall(); renderCard(); renderBanner(); map?.refresh(rows());
}
function renderAll(fit) { map?.setPlaces(rows(), { fit }); map?.select(sel, false); renderLists(); refresh(); }

function select(id, fly = true) {
  // on a phone the map covers the list: closing the card goes back to where you tapped the country
  const back = !id && phone.matches && view === 'map' ? cameFrom : null; if (id && view !== 'map') { const was = view; setView('map'); cameFrom = was; }
  sel = id; let on;
  if (id) { const folds = new Set(store.data.folds), n = folds.size; foldsOf(byId.get(id)).forEach((k) => folds.delete(k)); if (folds.size < n) { setFolds(folds); renderRows(); } }   // picked on the map: open its group
  document.querySelectorAll('.row').forEach((r) => { r.classList.toggle('on', r.dataset.id === id); if (r.dataset.id === id) on = r; });
  if (on && !phone.matches) on.scrollIntoView({ block: 'nearest' });
  renderCard(); map?.select(id, fly && !!id); if (back) setView(back);
}
/** a country picked on the map, which may not be on the open list */
function pick(id) {
  if (cur.ids.includes(id)) return select(id);
  const p = byId.get(id); if (!p) return;
  toast(`${p.name} is not on this list.`, 'Show it', () => { openList(p.kind === 'country' ? 'world' : 'territories', { fit: false }); select(id); });
}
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
let toastT; function toast(msg, act, fn) { const t = $('toast'); t.textContent = msg; if (act) { const b = document.createElement('button'); b.type = 'button'; b.textContent = act; b.onclick = () => { t.classList.remove('show'); fn?.(); }; t.append(b); } t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), act ? 12000 : 4200); }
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
    <label class="field">Type or paste one country per line<textarea id="txt" spellcheck="false" placeholder="Canada&#10;Japan, 2019&#10;Iceland, visited, 2023-06-12&#10;Peru, to visit"></textarea></label>
    <label class="field">Lines with no status are<select id="assume"><option value="done">visited</option><option value="todo">to visit</option></select></label>
    <label class="field">Put them on<select id="into"><option value="none">no list, just tick the visited ones</option><option value="new">a new list</option>${isOwn() ? `<option value="cur">${esc(cur.name)}</option>` : ''}</select></label>
    <div class="acts"><button type="button" class="hot" data-a="go">Find these countries</button></div>
    <div class="box" id="drop"><h3>Or add files</h3><p>Drop them here. Photos (JPEG, HEIC), tracks (GPX, TCX, KML) and a Google Timeline export (JSON) are ticked off by where and when you were. A list can be CSV, TXT or JSON. Files are read in this browser and never uploaded.</p><div class="acts"><button type="button" data-a="files">Choose files</button><button type="button" data-a="sample">Get a sample CSV</button></div></div>
    <div class="box" id="folder" hidden></div>
    <details><summary>Good to know</summary><ul><li>In Excel or Google Sheets, save your list as CSV first.</li><li>Google Timeline now lives on your phone. Export it from the phone's location settings.</li><li>Photos sent through chat apps usually lose their location. Use the originals.</li><li>An airport stop counts if a photo was taken there. Untick any you do not count.</li></ul></details>`, {
    files: () => askFiles('.jpg,.jpeg,.heic,.heif,.gpx,.tcx,.kml,.json,.csv,.txt,.tsv,.md', true, takeFiles), ...folderActs,
    sample: () => download('countries-sample.csv', 'name,status,date,note\nJapan,visited,2019-07,Kyoto and Hokkaido\nIceland,visited,2023,\nPeru,to visit,,\n'),
    go: () => {
      let got; try { got = parseList($('txt').value); } catch { return toast('That JSON could not be read. Check it, or use CSV.'); }
      if (!got.length) return toast('Type or upload at least one country first.');
      const find = matcher(places); reviewImport(got.map((r) => ({ ...r, hit: find(r.name) })), $('assume').value === 'done', $('into').value, $('txt').dataset.name);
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

function reviewImport(found, assume, into, name = 'My countries') {
  const miss = found.filter((f) => !f.hit).length, guess = found.some((f) => f.hit?.guess), options = [...places].sort((a, b) => a.name.localeCompare(b.name)).map((p) => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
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
  }, (d) => { d.onchange = (e) => { const i = e.target.dataset.fix; if (i === undefined) return; const p = byId.get(e.target.value); found[i].hit = p ? { place: p, guess: false } : null; d.querySelector(`[data-i="${i}"]`).checked = !!p; }; });
}

// ---- photo sync: photos, tracks and Google Timeline in, visited countries out ---------------------------------
const TRACK = /\.(gpx|tcx|kml)$/i, PHOTO = /\.(jpe?g|heic|heif)$/i;
/** null when a photo carries no position */
async function pointsOf(f) {
  if (PHOTO.test(f.name)) { const p = parsePhoto(await f.slice(0, /\.hei/i.test(f.name) ? 4e6 : 262144).arrayBuffer()); return p && { points: [p], recorded: true }; }   // the position sits near the start of the file
  return TRACK.test(f.name) ? parseTrack(await f.text()) : parseTimeline(await f.text());
}
let linked = null;      // the linked folder, as last read from storage
/** the folder part of "Add countries". Browsers that cannot link a folder (phones, Firefox, Safari) do not get it. */
async function folderBox() {
  if (!('showDirectoryPicker' in window)) return;
  linked = await kv.get('folder'); const el = $('folder'), dir = linked; if (!el) return;
  el.hidden = false; el.innerHTML = `<h3>Or link a photo folder</h3><p>${dir ? `Linked to <b>${esc(dir.name)}</b>. New photos are picked up whenever you open this page.` : 'Link it once. New photos in it are picked up whenever you open this page.'}</p><div class="acts"><button type="button" data-a="link">${dir ? 'Link a different folder' : 'Link a folder'}</button>${dir ? '<button type="button" data-a="scan">Check now</button><button type="button" data-a="unlink">Unlink</button>' : ''}</div>`;
}
const folderActs = {
  link: async () => {
    let h; try { h = await showDirectoryPicker({ id: 'photos', mode: 'read' }); } catch (e) { if (e.name !== 'AbortError') toast('That folder could not be opened. Try a folder inside Pictures.'); return; }
    await kv.set('folder', h); await kv.del('seen'); scanFolder(h, true);
  },
  scan: async () => { if ((await linked.requestPermission({ mode: 'read' })) === 'granted') scanFolder(linked, true); else toast('The browser needs permission to read that folder.'); },
  unlink: async () => { await kv.del('folder'); await kv.del('seen'); folderBox(); },
};

async function readFiles(files) {
  const points = [], bad = []; let blank = 0, read = 0;
  for (const [i, f] of files.entries()) {
    if (files.length > 20 && i % 20 === 0) { toast(`Reading ${i + 1} of ${files.length}...`); await new Promise((r) => setTimeout(r)); }
    try { const t = await pointsOf(f); if (!t) { blank++; continue; } if (!t.points.length) throw new Error('empty'); read++; for (const p of t.points) points.push({ ...p, plan: !t.recorded }); } catch { bad.push(f.name); }
  }
  reviewVisits(points, { read, blank, bad });
}
function reviewVisits(points, { read, blank, bad }) {
  const been = visitsIn(points.filter((p) => !p.plan), locator), ids = new Set(been.map((v) => v.id)), plans = visitsIn(points.filter((p) => p.plan), locator).filter((v) => !ids.has(v.id)).map((v) => ({ ...v, how: 'plan' }));
  const list = [...been, ...plans].filter((v) => byId.has(v.id));
  const skip = `${bad.length ? `<p class="warn">Could not read: ${esc(bad.slice(0, 5).join(', '))}${bad.length > 5 ? ` and ${bad.length - 5} more` : ''}.</p>` : ''}${blank ? `<p class="warn">${many(blank, 'photo has', 'photos have')} no location saved.</p>` : ''}`;
  if (!list.length) return dialog(`<h2>No countries found</h2><p>${many(read, 'file', 'files')} with a location read.</p>${skip}<div class="acts"><button type="button" data-a="x">Close</button></div>`);
  const why = (v) => ({ sure: '', border: `right at the border with ${byId.get(v.other)?.name ?? 'a neighbour'}`, flown: 'only flown over', plan: 'from a file with no times, maybe only a plan' }[v.how]), fresh = list.filter((v) => !(v.id in store.data.visits)).length;
  dialog(`<h2>${many(list.length, 'country', 'countries')} found</h2><p>${fresh ? `${fresh} new.` : 'You already ticked all of them.'}${list.some((v) => v.how !== 'sure') ? ' Doubtful ones are listed last and start unticked.' : ''}</p>${skip}
    <div class="found">${list.map((v, i) => `<div><input type="checkbox" data-i="${i}" id="v${i}"${v.how === 'sure' ? ' checked' : ''}><label for="v${i}">${esc(byId.get(v.id).name)}${why(v) ? `<br><small class="bad">${esc(why(v))}</small>` : ''}</label><small>${v.id in store.data.visits ? 'already ticked' : esc(niceDate(localDay(v.t)) || 'no date')}</small></div>`).join('')}</div>
    <div class="acts"><button type="button" class="hot" data-a="ok">Tick these off</button></div>`, {
    ok: () => {
      const was = snapshot(), n = addVisits([...$('dlg').querySelectorAll('[data-i]:checked')].map((c) => list[+c.dataset.i]).map((v) => ({ id: v.id, date: localDay(v.t) }))).length; closeDialog(); persist(); if (foreign()) openList('been'); else refresh();
      if (n) toast(`${many(n, 'country', 'countries')} updated.`, 'Undo', () => restore(was)); else toast('Nothing new to tick.');
    },
  });
}

async function scanFolder(dir, loud) {
  const seen = new Set((await kv.get('seen')) ?? []), points = []; let bad = 0, blank = 0, read = 0;
  const walk = async (d, depth, at) => { for await (const [n, h] of d.entries()) { if (h.kind === 'directory') { if (depth < 4) await walk(h, depth + 1, at + n + '/'); } else if (TRACK.test(n) || PHOTO.test(n)) {
    const key = at + n; if (seen.has(key)) continue;
    try { const t = await pointsOf(await h.getFile()); if (!t) blank++; else if (t.recorded) { read++; points.push(...t.points); } } catch { bad++; } seen.add(key);
    if (loud && (read + blank) % 50 === 0) toast(`Reading photos, ${num(read + blank)} so far...`); } } };
  try { await walk(dir, 0, ''); } catch { return loud && toast('That folder could not be read. Link it again.'); }
  await kv.set('seen', [...seen]);
  if (loud) { if (points.length) return reviewVisits(points, { read, blank, bad: [] }); closeDialog(); return toast(`Nothing new in that folder.${blank ? ` ${many(blank, 'photo has', 'photos have')} no location saved.` : ''}${bad ? ` ${bad} unreadable.` : ''}`); }   // you are watching: you get the last word
  const was = snapshot(), got = addVisits(visitsIn(points, locator).filter((v) => v.how === 'sure' && byId.has(v.id) && !(v.id in store.data.visits)).map((v) => ({ id: v.id, date: localDay(v.t) }))).map((i) => byId.get(i).name);
  if (got.length) { persist(); refresh(); toast(`Photo sync: ${got.slice(0, 3).join(', ')}${got.length > 3 ? ` and ${got.length - 3} more` : ''} ticked off.`, 'Undo', () => restore(was)); }
}

// ---- share and publish --------------------------------------------------------------------------
async function shareDialog() {
  const base = location.origin + location.pathname, from = cur.kind === 'preset' ? cur.id : cur.from, url = `${base}#s=${await packList({ name: cur.name, from, ids: cur.ids, visits: visits() })}`, plain = `${base}#list=${cur.id}`;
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
    if (e.target.closest('.tick')) setDone(id, !(id in visits())); else if (e.target.closest('[data-open]')) select(id);
  };
  $('skyline').onclick = (e) => { const id = e.target.closest('g')?.dataset.id; if (id) select(id); };
  $('wall').onclick = (e) => { const id = e.target.closest('.print')?.dataset.id; if (id) select(id); };
  $('card').onclick = (e) => {
    if (!sel) return;
    if (e.target.closest('[data-x]')) select(null); else if (e.target.closest('[data-done]')) setDone(sel, !(sel in store.data.visits));
    else if (e.target.closest('[data-del]')) { const ids = cur.raw.ids, i = ids.indexOf(sel), id = sel; ids.splice(i, 1); persist(); sel = null; renderAll(false); toast(`${byId.get(id).name} removed from this list.`, 'Undo', () => { ids.splice(i, 0, id); persist(); renderAll(false); }); }
  };
  $('card').onchange = (e) => {
    if (!sel) return;
    if (e.target.matches('[data-date]')) { const v = cleanDate(e.target.value); if (e.target.value.trim() && !v) { e.target.value = store.data.visits[sel] ?? ''; return toast('Write the date as 2019, 2019-07 or 2019-07-14.'); } store.data.visits[sel] = v; persist(); refresh(); }
    if (e.target.matches('[data-note]')) { const t = e.target.value.slice(0, 2000); if (t) store.data.notes[sel] = t; else delete store.data.notes[sel]; persist(); }
  };
  $('banner').onclick = (e) => {
    const b = e.target.closest('[data-b]')?.dataset.b;
    if (b === 'hush') { cur.hush = true; renderBanner(); $('lists').focus(); }   // until the link is opened again
    if (b === 'save') newList(cur.name, [...cur.ids]);
    if (b === 'merge') { const was = snapshot(), n = addVisits(Object.entries(cur.visits).map(([id, date]) => ({ id, date }))).length; persist(); openList(cur.from ?? 'been'); toast(`${many(n, 'visit', 'visits')} added to yours.`, 'Undo', () => restore(was)); }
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
  window.addEventListener('storage', (e) => { if (e.key !== 'country-ledger.v1') return; store.load(); if (!foreign()) { cur = listOf(cur.id); if (sel && !cur.ids.includes(sel)) sel = null; renderAll(false); } });   // ticked in another tab
}

async function openShared() {
  const direct = location.hash.match(/^#list=([a-z-]+)$/)?.[1]; if (direct && lists.some((l) => l.id === direct)) { openList(direct); return true; }
  if (!location.hash.startsWith('#s=')) return false;
  try {
    const s = await unpackList(location.hash.slice(3)), from = lists.find((l) => l.id === s.list), ids = from ? from.ids : [...new Set(s.list.split(' ').filter((i) => byId.has(i)))];
    cur = { id: 'shared', kind: 'shared', name: s.name.slice(0, 60), from: from?.id, ids, visits: Object.fromEntries(Object.entries(s.visits).filter(([i]) => byId.has(i)).map(([i, d]) => [i, cleanDate(d)])) };
    store.data.folds = store.data.folds.filter((k) => !k.startsWith('shared/'));
    sel = null; $('card').hidden = true; renderAll(true); return true;
  } catch { toast('That share link is damaged. Ask for a new one.'); return false; }
}

async function start() {
  store.load();
  try { let raw; [cfg, places, lists, published, raw] = await Promise.all(['config.json', 'data/places.json', 'data/lists.json', 'data/progress.json', 'data/shapes.json'].map(getJson)); shapes = unpack(raw); }
  catch (e) { console.error(e); $('rows').innerHTML = '<div class="empty"><p>The country list could not be loaded. Check your connection and reload.</p></div>'; return; }
  places.forEach((p, i) => { byId.set(p.id, p); placeOrder.set(p.id, i); }); locator = new Locator(shapes.polys);
  for (const l of store.data.lists) l.ids = l.ids.filter((i) => byId.has(i));
  wire(); setView('map'); cur = listOf(store.data.active);
  if (!(await openShared())) renderAll(false);
  const globe = store.data.globe ?? phone.matches; $('globe').setAttribute('aria-pressed', globe);      // a phone is too narrow for the flat world
  try {
    const { CountryMap } = await import('./map.js');
    map = new CountryMap($('map'), { theme: theme(), globe, shapes, locator, onSelect: pick, onFail: () => { $('map-fail').hidden = false; } }); window.__map = map; map.setPlaces(rows());
  } catch (e) { console.error(e); map = null; $('map-fail').hidden = false; }
  const dir = 'showDirectoryPicker' in window ? await kv.get('folder') : null;
  if (dir) { if ((await dir.queryPermission({ mode: 'read' })) === 'granted') scanFolder(dir, false); else toast('Check your photo folder for new countries?', 'Check', async () => { if ((await dir.requestPermission({ mode: 'read' })) === 'granted') scanFolder(dir, true); }); }
}
start();
