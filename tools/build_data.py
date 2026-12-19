# /// script
# dependencies = ["shapely", "topojson"]
# ///
"""Builds data/places.json, data/lists.json, data/shapes.json, data/club.json and data/club-shapes.json from open data.

usage: uv run tools/build_data.py <cache-dir>      (sources are downloaded into the cache once)
"""
import json, math, sys, time, urllib.parse, urllib.request
from collections import Counter
from pathlib import Path
import numpy as np, topojson
from shapely.geometry import LineString, Point, Polygon, box, mapping, shape
from shapely import transform, union_all
from shapely.ops import polylabel

R = Path(__file__).resolve().parent.parent
CACHE = Path(sys.argv[1]); CACHE.mkdir(parents=True, exist_ok=True)
NE = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/"
SOURCES = {
    "ne.geojson": NE + "ne_10m_admin_0_countries_iso.geojson",       # borders as the ISO / UN sees them
    "ne_default.geojson": NE + "ne_10m_admin_0_countries.geojson",   # only for Kosovo, which ISO does not list
    "admin1.geojson": NE + "ne_10m_admin_1_states_provinces.geojson",       # these three only to cut out the places on the club list
    "subunits.geojson": NE + "ne_10m_admin_0_map_subunits.geojson",
    "disputed.geojson": NE + "ne_10m_admin_0_disputed_areas.geojson",
    "countries.json": "https://raw.githubusercontent.com/mledoze/countries/master/countries.json",
    "population.json": "https://api.worldbank.org/v2/country/all/indicator/SP.POP.TOTL?format=json&mrnev=1&per_page=500",
}
def get(url):
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "country-ledger-build/1.0"}), timeout=120).read()
def source(name):
    f = CACHE / name
    if not f.exists(): f.write_bytes(get(SOURCES[name]))
    return json.loads(f.read_text("utf8"))

UNINHABITED = {"BV", "HM", "UM", "TF", "IO"}
EXTRA = {   # names people type that no dataset lists
    "GB": ["UK", "Great Britain", "Britain", "England", "Scotland", "Wales", "Northern Ireland"], "US": ["USA", "U.S.", "U.S.A.", "America", "United States of America", "The States"],
    "NL": ["Holland", "The Netherlands"], "CZ": ["Czech Republic"], "MM": ["Burma"], "SZ": ["Swaziland"], "MK": ["Macedonia"], "TR": ["Turkey", "Türkiye", "Turkiye"], "TL": ["East Timor"],
    "CI": ["Cote d'Ivoire"], "CV": ["Cabo Verde"], "CD": ["Congo-Kinshasa", "Democratic Republic of the Congo", "Democratic Republic of Congo", "DRC", "Zaire"], "CG": ["Congo-Brazzaville", "Congo", "Republic of Congo"],
    "KR": ["Korea", "S Korea", "Republic of Korea"], "KP": ["DPRK", "N Korea"], "VA": ["Vatican", "Holy See"], "RU": ["Russian Federation"], "AE": ["UAE", "Emirates", "Dubai", "Abu Dhabi"], "BA": ["Bosnia"], "LA": ["Lao PDR"],
    "SY": ["Syrian Arab Republic"], "FM": ["Federated States of Micronesia"], "MO": ["Macao"], "VN": ["Viet Nam"], "CY": ["Republic of Cyprus"], "PS": ["State of Palestine", "West Bank", "Gaza"], "IE": ["Republic of Ireland", "Eire"],
    "ES": ["Canary Islands"], "PT": ["Azores", "Madeira"], "EC": ["Galapagos"], "TZ": ["Zanzibar"], "BQ": ["Bonaire", "Saba", "Sint Eustatius"], "SH": ["Saint Helena", "Ascension Island", "Tristan da Cunha"], "SJ": ["Svalbard"], "FK": ["Falklands"],
    "VI": ["US Virgin Islands"], "BN": ["Brunei Darussalam"], "IR": ["Islamic Republic of Iran"], "MD": ["Republic of Moldova"], "BO": ["Plurinational State of Bolivia"], "VE": ["Bolivarian Republic of Venezuela"],
}
OFF_COAST = 0.25   # degrees: islands this near the main land belong in its picture

def main_box(g):
    """[west, south, east, north] of the part of a country worth looking at, without specks far out at sea. East can pass 180."""
    parts = list(g.geoms) if g.geom_type == "MultiPolygon" else [g]
    big = max(parts, key=lambda p: p.area); home = (big.bounds[0] + big.bounds[2]) / 2
    def frame(p):
        w, s, e, n = p.bounds; turn = 360 if (w + e) / 2 - home < -180 else -360 if (w + e) / 2 - home > 180 else 0
        return [w + turn, s, e + turn, n]
    out = frame(big); rest = sorted(((p.area, frame(p)) for p in parts if p is not big), key=lambda t: -t[0])
    grown = True
    while grown:
        grown = False
        pad = OFF_COAST * max(out[2] - out[0], out[3] - out[1])
        for t in list(rest):
            area, b = t; near = b[0] > out[0] - pad and b[1] > out[1] - pad and b[2] < out[2] + pad and b[3] < out[3] + pad
            if area > 0.08 * big.area or (near and area > 0.002 * big.area):
                out = [min(out[0], b[0]), min(out[1], b[1]), max(out[2], b[2]), max(out[3], b[3])]; rest.remove(t); grown = True
    w, s, e, n = g.bounds
    if sum(p.area for p in parts if p.bounds[0] >= out[0] and p.bounds[1] >= out[1] and p.bounds[2] <= out[2] and p.bounds[3] <= out[3]) < 0.5 * g.area and max(e - w, n - s) < 12: out = [w, s, e, n]   # a scatter of islands: show them all
    out[1] = max(out[1], -84); return [round(v, 3) for v in out]

def wikivoyage(names):
    """names -> page addresses, only for pages that exist"""
    f = CACHE / "wikivoyage.json"; have = json.loads(f.read_text("utf8")) if f.exists() else {}
    todo = [n for n in names if n not in have]
    for i in range(0, len(todo), 50):
        q = urllib.parse.urlencode({"action": "query", "format": "json", "formatversion": 2, "redirects": 1, "titles": "|".join(todo[i:i + 50])})
        d = json.loads(get("https://en.wikivoyage.org/w/api.php?" + q))["query"]
        step = {r["from"]: r["to"] for k in ("normalized", "redirects") for r in d.get(k, [])}; real = {p["title"] for p in d["pages"] if not p.get("missing")}
        for n in todo[i:i + 50]:
            t = n
            while t in step: t = step[t]
            have[n] = t if t in real else None
        time.sleep(1)
    f.write_text(json.dumps(have, ensure_ascii=False), "utf8"); return have

shapes = {f["properties"]["ISO_A2_EH"]: (shape(f["geometry"]).buffer(0), f["properties"]) for f in source("ne.geojson")["features"]}
xk = next(f for f in source("ne_default.geojson")["features"] if f["properties"]["ADM0_A3"] == "KOS")
kosovo = shape(xk["geometry"]).buffer(0); shapes["RS"] = (shapes["RS"][0].difference(kosovo.buffer(1e-6)).buffer(0), shapes["RS"][1]); shapes["XK"] = (kosovo, xk["properties"])
# land the ISO map leaves blank because it is disputed goes to whoever holds it in the default map
taken = union_all([g for g, _ in shapes.values()])
for f in source("ne_default.geojson")["features"]:
    code = f["properties"]["ISO_A2_EH"]
    if code not in shapes: continue
    gap = shape(f["geometry"]).buffer(0).difference(taken); gap = [p for p in getattr(gap, "geoms", [gap]) if p.area > 0.02]
    code = {"FR": "GF"}.get(code, code)                       # the default map draws French Guiana as part of France
    if code == "RU":                                          # the north edge of Crimea, the rest of which is already with Ukraine
        crimea = [p for p in gap if p.centroid.x < 40]; gap = [p for p in gap if p.centroid.x > 40]; shapes["UA"] = (union_all([shapes["UA"][0], *[p.buffer(1e-6) for p in crimea]]).buffer(0), shapes["UA"][1])
    if gap: print("disputed land added to", code, [[round(v, 1) for v in p.representative_point().coords[0]] for p in gap]); shapes[code] = (union_all([shapes[code][0], *[p.buffer(1e-6) for p in gap]]).buffer(0), shapes[code][1])
# the source draws Vatican City as a speck 100 m wide that misses St Peter's: a rough outline at its real size
shapes["VA"] = (Polygon([(12.4457, 41.9022), (12.4475, 41.9055), (12.4501, 41.9073), (12.4545, 41.9070), (12.4568, 41.9040), (12.4584, 41.9025), (12.4580, 41.9010), (12.4530, 41.9005), (12.4500, 41.9002), (12.4470, 41.9005)]), {**shapes["VA"][1], "LABEL_X": 12.452, "LABEL_Y": 41.9037})
shapes["IT"] = (shapes["IT"][0].union(Point(12.4535, 41.9035).buffer(0.003)).difference(shapes["VA"][0]).buffer(0), shapes["IT"][1])
south = box(-18, 20, -8, 27.6667)                              # the source splits Western Sahara along the berm, its border with Morocco is 27 40 N
shapes["EH"] = (union_all([shapes["EH"][0], shapes["MA"][0].intersection(south).buffer(1e-6)]).buffer(0), shapes["EH"][1]); shapes["MA"] = (shapes["MA"][0].difference(south).buffer(0), shapes["MA"][1])
people = {r["countryiso3code"]: (r["value"], r["date"]) for r in source("population.json")[1] if r["value"]}

places = []
for c in source("countries.json"):
    code = c["cca2"]; geo, ne = shapes[code]; name = c["name"]["common"]
    if code in UNINHABITED: continue
    kind = "country" if (c["unMember"] or code in ("PS", "VA", "XK", "TW")) else "territory"
    cont = {"Americas": "South America" if c["subregion"] == "South America" else "North America", "Antarctic": "Antarctica"}.get(c["region"], c["region"])
    big = max(geo.geoms, key=lambda p: p.area) if geo.geom_type == "MultiPolygon" else geo
    at = Point(ne["LABEL_X"], ne["LABEL_Y"])
    if geo.distance(at) > 0.3: at = polylabel(big, 0.05 if big.area > 1 else big.area ** .5 / 50)
    pop, year = people.get(c["cca3"]) or people.get({"XK": "XKX"}.get(code)) or (ne["POP_EST"], str(ne["POP_YEAR"]))
    names = [c["name"]["official"], *c["altSpellings"], c["cca3"], ne["ADMIN"], ne["NAME"], ne["NAME_LONG"], *EXTRA.get(code, [])] if ne["ADMIN"] not in ("France", "Netherlands", "Norway", "New Zealand", "Indian Ocean Territories") or kind == "country" else [c["name"]["official"], *c["altSpellings"], c["cca3"], *EXTRA.get(code, [])]
    places.append({"id": code.lower(), "name": name, "kind": kind, "continent": cont, "region": c["subregion"] or cont, "capital": ", ".join(c["capital"]),
        "area": round(c["area"], 1) if c["area"] < 100 else round(c["area"]), "pop": int(pop), "popYear": int(year), "languages": list(c["languages"].values())[:4],
        "money": ", ".join(v["name"] for v in list((c["currencies"] or {}).values())[:2]) if isinstance(c["currencies"], dict) else "",
        "lat": round(at.y, 3), "lon": round(at.x, 3), "box": main_box(geo), "landlocked": c["landlocked"],
        "aliases": [n for n in dict.fromkeys(names) if n and n != name]})
GUIDE = {"ge": "Georgia (country)"}   # the plain name is a page that only lists meanings
trip = wikivoyage([GUIDE.get(p["id"], p["name"]) for p in places])
for p in places:
    t = trip[GUIDE.get(p["id"], p["name"])]; p["url"] = "https://en.wikivoyage.org/wiki/" + urllib.parse.quote(t.replace(" ", "_")) if t else ""
order = {c: i for i, c in enumerate(["Africa", "Asia", "Europe", "North America", "South America", "Oceania", "Antarctica"])}
places.sort(key=lambda p: (order[p["continent"]], p["region"], p["name"]))
# a name must point at one place. The country wins over the territory, the plain name over the alias.
owner = {}
for p in sorted(places, key=lambda p: p["kind"] != "country"): owner.setdefault(p["name"].lower(), p["id"])
for p in sorted(places, key=lambda p: p["kind"] != "country"): p["aliases"] = [a for a in p["aliases"] if owner.setdefault(a.lower(), p["id"]) == p["id"]]

# ---- lists
countries = [p for p in places if p["kind"] == "country"]; known = {p["id"] for p in places}; lists = []
PICK = {"countries": countries, "largest": sorted(countries, key=lambda p: -p["area"])[:20], "smallest": sorted(countries, key=lambda p: p["area"])[:20],
    "landlocked": [p for p in countries if p["landlocked"]], "territories": [p for p in places if p["kind"] != "country"]}
for l in json.loads((R / "tools/lists.json").read_text("utf8")):
    pick = l.pop("pick"); n = l.pop("count", None)
    if pick.startswith("continent:"): ids = [p["id"] for p in countries if p["continent"] == pick[10:]]
    elif pick in PICK: ids = [p["id"] for p in PICK[pick]]
    else: want = {c.lower() for c in pick.split()}; ids = [p["id"] for p in places if p["id"] in want]; assert len(ids) == n == len(want), (l["id"], len(ids), want - known)
    lists.append({**l, "ids": ids})
assert len(countries) == 197, len(countries)
for p in places: del p["landlocked"]

# ---- shapes: one topology, so neighbours share the same border line however much it is simplified
Q = 5000
def thin(arc):
    line = LineString(arc); w, s, e, n = line.bounds
    out = [(round(x * Q), round(y * Q)) for x, y in line.simplify(min(0.012, max(e - w, n - s) / 40), preserve_topology=True).coords]
    out = [p for i, p in enumerate(out) if i == 0 or p != out[i - 1]]
    return out if len(out) > 1 else out * 2
parts_of = lambda g: [p for p in getattr(g, "geoms", [g]) if p.geom_type == "Polygon"]

def pack(shapes, file):
    """{id: geometry} -> data/<file>, every border once"""
    ids = list(shapes)
    topo = topojson.Topology([{"type": "Feature", "id": k, "properties": {}, "geometry": mapping(g)} for k, g in shapes.items()], prequantize=False, topology=True).to_dict()
    arcs = [thin(a) for a in topo["arcs"]]
    def rings(poly):
        """a polygon without the holes that shrank to nothing, or nothing when its outline did"""
        gone = [len({p for a in r for p in arcs[a if a >= 0 else ~a]}) < 3 for r in poly]
        return [] if gone[0] else [r for r, g in zip(poly, gone) if not g]
    out, used = {}, {}
    for code, g in zip(ids, topo["objects"]["data"]["geometries"], strict=True):     # the library renumbers the ids but keeps the order
        keep = [r for r in map(rings, g["arcs"]) if r]          # the library always nests these as polygons > rings > arcs
        if not keep: raise SystemExit("nothing left of " + code)
        out[code] = keep
        for p in keep:
            for r in p:
                for a in r: used[a if a >= 0 else ~a] = 0
    for i, a in enumerate(sorted(used)): used[a] = i
    flat = []
    for a in sorted(used):
        d, px, py = [], 0, 0
        for x, y in arcs[a]: d += [x - px, y - py]; px, py = x, y
        flat.append(d)
    out = {k: [[[used[a] if a >= 0 else ~used[~a] for a in r] for r in p] for p in v] for k, v in out.items()}
    def ring(r): return [p for a in r for p in (arcs[a] if a >= 0 else arcs[~a][::-1])]
    before = {v: k for k, v in used.items()}
    for k, v in out.items():      # nobody may lose land to the simplification
        now = sum(abs(Polygon([(x / Q, y / Q) for x, y in ring([before[a] if a >= 0 else ~before[~a] for a in p[0]])]).area) for p in v); was = sum(Polygon(p.exterior).area for p in parts_of(shapes[k]))
        if abs(now / was - 1) > 0.1: print(f"area of {k} changed: {was:.5f} -> {now:.5f}")
    f = R / "data" / file; f.write_text(json.dumps({"scale": Q, "arcs": flat, "shapes": out}, separators=(",", ":")), "utf8", newline="\n")
    print(file, len(out), "shapes,", len(flat), "arcs,", sum(len(a) for a in flat) // 2, "points,", f.stat().st_size // 1024, "KB")

def dump(name, rows): (R / "data" / name).write_text("[\n" + ",\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n]\n", "utf8", newline="\n")
land = {c.lower(): g for c, (g, _) in shapes.items()}; pack(land, "shapes.json"); dump("places.json", places); dump("lists.json", lists)

# ---- the Travelers' Century Club list: 330 places, many of them parts of a country. tools/club.json says how each is cut out.
CLUB = json.loads((R / "tools/club.json").read_text("utf8")); SPLIT = CLUB["split"].split(); by_id = {p["id"]: p for p in places}
NEF = {"a1": ("admin1.geojson", "iso_3166_2"), "sub": ("subunits.geojson", "SU_A3"), "def": ("ne_default.geojson", "ADMIN"), "odd": ("disputed.geojson", "BRK_NAME")}
raw = {}
def areas(how, want):
    """the outline a cut asks for, straight from Natural Earth"""
    if how == "edge": v = list(map(float, want)); return Polygon(list(zip(v[::2], v[1::2]))).buffer(0)
    if how not in raw: name, key = NEF.get(how, NEF["a1"]); raw[how] = [(f["properties"], f["properties"][key], f["geometry"]) for f in source(name)["features"] if f["geometry"]]
    if how in ("def", "odd"): want = [" ".join(want)]
    hit = [shape(g).buffer(0) for p, k, g in raw[how] if (p["iso_a2"] == want[0] and (p["region"] or "").replace(" ", "%") in want[1:] if how == "reg" else k in want)]
    assert hit, (how, want); return union_all(hit)
def speck(p): return p.buffer(-0.0015).is_empty
def cut(whole, how, want):
    """-> (what is cut out, what stays). Islands go as a whole, so no slivers of coast stay behind."""
    out, stay = [], []
    if how == "box":
        w, s, e, n = map(float, want)
        for p in parts_of(whole): a, b, c, d = p.bounds; (out if w <= (a + c) / 2 <= e and s <= (b + d) / 2 <= n and c - a <= e - w and d - b <= n - s else stay).append(p)
        return out, stay
    area = areas(how, want)
    for p in parts_of(whole):
        bit = p.intersection(area); share = bit.area / p.area
        if share > 0.97: out.append(p)
        elif share and (big := [q for q in parts_of(bit) if not speck(q)]):
            rest = parts_of(p.difference(union_all(big))); out += big + [q for q in rest if speck(q)]; stay += [q for q in rest if not speck(q)]
        else: stay.append(p)
    return out, stay
def km2(g):
    """area on the globe: in this projection equal areas stay equal"""
    r = 6371.0088; return transform(g.segmentize(0.2), lambda v: np.column_stack([r * np.radians(v[:, 0]), r * np.sin(np.radians(v[:, 1]))])).area
def rough(v): return round(v, 1) if v < 100 else int(float(f"{v:.3g}"))

def wikidata(titles):
    """Wikipedia page -> people, year and flag of the place, from Wikidata (CC0)"""
    f = CACHE / "wikidata.json"; have = json.loads(f.read_text("utf8")) if f.exists() else {}; todo = [t for t in titles if t not in have]
    for i in range(0, len(todo), 40):
        q = urllib.parse.urlencode({"action": "query", "format": "json", "formatversion": 2, "redirects": 1, "prop": "pageprops", "ppprop": "wikibase_item", "titles": "|".join(todo[i:i + 40])})
        d = json.loads(get("https://en.wikipedia.org/w/api.php?" + q))["query"]; step = {r["from"]: r["to"] for k in ("normalized", "redirects") for r in d.get(k, [])}; item = {p["title"]: p.get("pageprops", {}).get("wikibase_item") for p in d["pages"]}
        for t in todo[i:i + 40]:
            u = t
            while u in step: u = step[u]
            have[t] = {"item": item.get(u)}
        ids = [have[t]["item"] for t in todo[i:i + 40] if have[t]["item"]]
        e = json.loads(get("https://www.wikidata.org/w/api.php?" + urllib.parse.urlencode({"action": "wbgetentities", "format": "json", "props": "claims|labels", "languages": "en", "ids": "|".join(ids)})))["entities"]
        for t in todo[i:i + 40]:
            c = e.get(have[t]["item"], {}).get("claims", {}); year = lambda s: int((s.get("qualifiers", {}).get("P585") or [{}])[0].get("datavalue", {}).get("value", {}).get("time", "+0000")[1:5])
            n = [s for s in c.get("P1082", []) if s["rank"] != "deprecated" and "datavalue" in s["mainsnak"] and year(s)]; n = max(n, key=year, default=None)
            fl = [s for s in c.get("P41", []) if s["rank"] != "deprecated" and "datavalue" in s["mainsnak"] and "P582" not in s.get("qualifiers", {})]; fl.sort(key=lambda s: s["rank"] != "preferred")
            have[t].update(label=e.get(have[t]["item"], {}).get("labels", {}).get("en", {}).get("value"), pop=int(float(n["mainsnak"]["datavalue"]["value"]["amount"])) if n else None, year=year(n) if n else None, flag=fl[0]["mainsnak"]["datavalue"]["value"] if fl else None)
        time.sleep(1)
    f.write_text(json.dumps(have, ensure_ascii=False, indent=1), "utf8"); return have

REGION = {p["region"]: p["continent"] for p in places} | {"Northern Asia": "Asia"}
MONEY = {"yb": "Euro", "yn": "Turkish lira", "tq": "Transnistrian ruble", "xs": "Somaliland shilling", "ah": "Russian ruble", "xo": "Russian ruble", "mi": "United States dollar", "wk": "United States dollar", "io": "United States dollar"}
TALK = {"yn": ["Turkish"], "yb": ["English", "Greek"], "ah": ["Abkhaz", "Russian"], "xo": ["Ossetian", "Russian"], "tq": ["Russian", "Romanian", "Ukrainian"], "xs": ["Somali", "Arabic"], "mi": ["English"], "wk": ["English"], "io": ["English"]}
APART = {"md", "ge"}      # the World Bank leaves Transnistria, Abkhazia and South Ossetia out of these
left = {k: g for k, g in land.items() if k in by_id}; mine = {}
for id, code, name, of, region, town, how, page, also in CLUB["places"]:
    if how == "rest": continue
    got = []
    for step in how.split(";"):
        do, *want = step.split(); do, _, src = do.partition("@"); src = src or of
        if do == "all": got += parts_of(land[want[0].lower()]); continue
        if src not in left:                     # an island the list of countries leaves out, such as Wake or Kerguelen
            got += cut(land[src], do, want)[0] if src else parts_of(areas(do, want)); continue
        out, stay = cut(left[src], do, want)
        if not out: print(name, "is missing from its country, taken from the province map"); out = parts_of(areas(do, want))
        got += out; left[src] = union_all(stay)
    assert got, name; mine[id] = union_all(got).buffer(0)
for id, _, name, of, *_, how, page, also in CLUB["places"]:
    if how == "rest": mine[id] = left.pop(of)
for k in SPLIT:
    if k in left: g = left.pop(k); print("not on the list, part of", k, round(km2(g)), "km2", [round(v, 1) for v in g.bounds] if not g.is_empty else "")
data = wikidata([t for r in CLUB["places"] for t in r[7].split("|")] + list(CLUB["people"].values())); taken_from = {}; extra = []
guide = wikivoyage([t for r in CLUB["places"] for t in (CLUB["guide"].get(r[0], r[2]), r[7].split("|")[0])])
CLAIM = {"qg": (-74, -25), "qb": (-80, -20), "qc": (-90, -53)}       # these three claim the same land: the map shares it out, the size is that of the whole claim
for id, code, name, of, region, town, how, page, also in CLUB["places"]:
    g = mine[id]; par = by_id.get(of); d = [data[t] for t in page.split("|")]; d = {"pop": sum(x["pop"] for x in d), "year": min(x["year"] for x in d)} if all(x["pop"] for x in d) else {"pop": None}; big = max(parts_of(g), key=lambda p: p.area); at = polylabel(big, big.area ** .5 / 50)
    size = km2(land["aq"].intersection(box(CLAIM[id][0], -90.1, CLAIM[id][1], -60))) if id in CLAIM else km2(g); trip = guide[CLUB["guide"].get(id, name)] or guide[page.split("|")[0]]
    r = {"id": id, "code": code, "name": name, "kind": "part", "of": of, "continent": REGION[region], "region": region, "capital": town, "area": rough(size), "pop": d["pop"], "popYear": d.get("year"),
        "languages": TALK.get(id, par["languages"] if par else []), "money": MONEY.get(id, par["money"] if par else ""), "lat": round(at.y, 3), "lon": round(at.x, 3), "box": main_box(g), "aliases": also,
        "url": "https://en.wikivoyage.org/wiki/" + urllib.parse.quote(trip.replace(" ", "_")) if trip else par["url"] if par else ""}
    if page == (par and par["name"]): r["pop"], r["popYear"] = int(float(f"{par['pop'] - sum(q.get('pop', 0) for q in extra if q['of'] == of):.3g}")), par["popYear"]       # Egypt without Sinai
    elif not d["pop"]: del r["pop"], r["popYear"]
    extra.append(r)
    if of and of not in SPLIT: taken_from.setdefault(of, []).append(r)
for k, out in taken_from.items():               # what is left of a country once its parts stand on their own
    p = by_id[k]; g = left[k]; at = Point(p["lon"], p["lat"]); away = sum(r.get("pop", 0) for r in out) if k not in APART else 0
    if g.distance(at) > 0.3: big = max(parts_of(g), key=lambda q: q.area); at = polylabel(big, big.area ** .5 / 50)
    r = {**p, "name": CLUB["rename"].get(k, p["name"]), "area": rough(p["area"] - sum(km2(mine[r["id"]]) for r in out)), "pop": int(float(f"{p['pop'] - away:.3g}")) if away else p["pop"],
        "lat": round(at.y, 3), "lon": round(at.x, 3), "box": main_box(g), "apart": [q["id"] for q in out], "aliases": [p["name"]] * (k in CLUB["rename"]) + p["aliases"]}
    if k in CLUB["people"]: r["pop"], r["popYear"] = data[CLUB["people"][k]]["pop"], data[CLUB["people"][k]]["year"]
    elif any("pop" not in q for q in out): r["pop"] = p["pop"]; r["popAll"] = True         # nobody counts those people apart: this is the whole country
    if max(abs(a - b) for a, b in zip(r["box"], p["box"])) > 0.05 * max(p["box"][2] - p["box"][0], p["box"][3] - p["box"][1]): r["art"] = k + "-club"      # its picture changes too
    extra.append(r)
now = {p["id"]: p for p in places if p["id"] not in SPLIT} | {r["id"]: r for r in extra}; assert len(now) == CLUB["count"], len(now)
rows = sorted(now.values(), key=lambda p: (order[p["continent"]], p["region"], p["name"])); names = Counter(p["name"] for p in rows); assert max(names.values()) == 1
pack({p["id"]: mine.get(p["id"], left.get(p["id"])) for p in rows}, "club-shapes.json")
(R / "data/club.json").write_text(json.dumps({"source": CLUB["source"], "asOf": CLUB["asOf"], "split": SPLIT, "ids": [p["id"] for p in rows]}, separators=(",", ":"))[:-1] + ',"places":[\n' + ",\n".join(json.dumps(r, ensure_ascii=False) for r in extra) + "\n]}\n", "utf8", newline="\n")
for r in extra: print(r["id"], "|", r["name"], "|", r["area"], "km2 |", r.get("pop"), r.get("popYear"), "|", r["url"][30:], "|", r.get("popAll", ""), "|", r["box"], r.get("art", ""))

print(len(places), "places", Counter(p["continent"] for p in countries), {l["id"]: len(l["ids"]) for l in lists}); print(sorted(Counter((p["continent"], p["region"]) for p in countries).items()))
print("no travel guide:", [p["name"] for p in places if not p["url"]]); print("population not from this decade:", [(p["name"], p["popYear"]) for p in places if p["popYear"] < 2020])
print([(p["name"], p["box"]) for p in places if p["box"][2] - p["box"][0] > 45 or p["id"] in ("fj", "ki", "va", "no", "fr")])
