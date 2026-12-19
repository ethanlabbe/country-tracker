// Everything a visitor saves stays in their own browser. The owner's progress is also published in data/progress.json.
// The names differ from Summit Ledger's on purpose: both sites live on the same origin and share its storage.
const KEY = 'country-ledger.v1';
/** visits: country id -> { date, note }. One record for every list. lists: [{ id, name, ids }], the lists a person made. */
const blank = () => ({ visits: {}, notes: {}, lists: [], active: 'world', theme: null, globe: null, territories: false, asked: [], folds: [] });

export const store = {
  data: blank(),
  load() {
    try { this.data = { ...blank(), ...JSON.parse(localStorage.getItem(KEY) ?? '{}') }; } catch { this.data = blank(); }
    return this.data;
  },
  /** returns false when the browser refuses (private mode, full disk quota) */
  save() { try { localStorage.setItem(KEY, JSON.stringify(this.data)); return true; } catch { return false; } },
};

// small IndexedDB key-value store, for the linked folder handle
let db;
const open = () => (db ??= new Promise((ok, no) => {
  const r = indexedDB.open('country-ledger', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('kv');
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
}));
const tx = async (mode, fn) => {
  const d = await open();
  return new Promise((ok, no) => { const r = fn(d.transaction('kv', mode).objectStore('kv')); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
};
export const kv = {
  get: (k) => tx('readonly', (s) => s.get(k)).catch(() => undefined),
  set: (k, v) => tx('readwrite', (s) => s.put(v, k)).catch(() => undefined),
  del: (k) => tx('readwrite', (s) => s.delete(k)).catch(() => undefined),
};

// share links: the whole list, deflated, in the part of the URL after '#', which browsers never send to a server
const b64 = (u8) => btoa(Array.from(u8, (b) => String.fromCharCode(b)).join('')).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
const pipe = async (u8, stream) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(stream)).arrayBuffer());

/** ids: the countries on the list. visits: id -> date or ''. A default list is sent by name, so the link stays short. */
export async function packList({ name, from, ids, visits }) {
  const done = ids.filter((i) => i in visits).map((i) => (visits[i] ? `${i}${visits[i]}` : i)).join(' ');
  return b64(await pipe(new TextEncoder().encode(JSON.stringify([name, from || ids.join(' '), done])), new CompressionStream('deflate-raw')));
}
export async function unpackList(s) {
  const [name, list, done] = JSON.parse(new TextDecoder().decode(await pipe(unb64(s), new DecompressionStream('deflate-raw'))));
  const visits = Object.fromEntries(String(done).split(' ').filter(Boolean).map((w) => [w.slice(0, 2), w.slice(2)]));
  return { name: String(name), list: String(list), visits };
}
