# /// script
# dependencies = ["shapely", "topojson"]
# ///
"""Builds data/places.json, data/lists.json and data/shapes.json from open data.

usage: uv run tools/build_data.py <cache-dir>      (sources are downloaded into the cache once)
"""
import json, sys, time, urllib.parse, urllib.request
from collections import Counter
from pathlib import Path
import topojson
from shapely.geometry import LineString, Point, Polygon, box, mapping, shape
from shapely import union_all
from shapely.ops import polylabel

R = Path(__file__).resolve().parent.parent
CACHE = Path(sys.argv[1]); CACHE.mkdir(parents=True, exist_ok=True)
NE = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/"
SOURCES = {
    "ne.geojson": NE + "ne_10m_admin_0_countries_iso.geojson",       # borders as the ISO / UN sees them
    "ne_default.geojson": NE + "ne_10m_admin_0_countries.geojson",   # only for Kosovo, which ISO does not list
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
ids = [c.lower() for c in shapes]
topo = topojson.Topology([{"type": "Feature", "id": c.lower(), "properties": {}, "geometry": mapping(g)} for c, (g, _) in shapes.items()], prequantize=False, topology=True).to_dict()
Q = 5000
def thin(arc):
    line = LineString(arc); w, s, e, n = line.bounds
    out = [(round(x * Q), round(y * Q)) for x, y in line.simplify(min(0.012, max(e - w, n - s) / 40), preserve_topology=True).coords]
    out = [p for i, p in enumerate(out) if i == 0 or p != out[i - 1]]
    return out if len(out) > 1 else out * 2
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
    now = sum(abs(Polygon([(x / Q, y / Q) for x, y in ring([before[a] if a >= 0 else ~before[~a] for a in p[0]])]).area) for p in v); was = sum(Polygon(p.exterior).area for p in (shapes[k.upper()][0].geoms if shapes[k.upper()][0].geom_type == "MultiPolygon" else [shapes[k.upper()][0]]))
    if abs(now / was - 1) > 0.1: print(f"area of {k} changed: {was:.5f} -> {now:.5f}")

def dump(name, rows): (R / "data" / name).write_text("[\n" + ",\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n]\n", "utf8", newline="\n")
dump("places.json", places); dump("lists.json", lists)
(R / "data/shapes.json").write_text(json.dumps({"scale": Q, "arcs": flat, "shapes": out}, separators=(",", ":")), "utf8", newline="\n")
print(len(places), "places,", len(flat), "arcs,", sum(len(a) for a in flat) // 2, "points,", (R / "data/shapes.json").stat().st_size // 1024, "KB of shapes")
print(Counter(p["continent"] for p in countries), {l["id"]: len(l["ids"]) for l in lists}); print(sorted(Counter((p["continent"], p["region"]) for p in countries).items()))
print("no travel guide:", [p["name"] for p in places if not p["url"]]); print("population not from this decade:", [(p["name"], p["popYear"]) for p in places if p["popYear"] < 2020])
print([(p["name"], p["box"]) for p in places if p["box"][2] - p["box"][0] > 45 or p["id"] in ("fj", "ki", "va", "no", "fr")])
