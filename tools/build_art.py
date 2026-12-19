# /// script
# dependencies = ["numpy", "pillow", "scipy", "resvg-py", "fonttools[woff]"]
# ///
"""Pixel-art relief maps of every place, with its flag, plus a banner per list and the social card.

usage: uv run tools/build_art.py <cache-dir> [place-id | hero | paper | social | all ...]
Without names it draws only what is missing. Run build_data.py before it.
"""
import io, json, math, re, sys, time, urllib.error, urllib.parse, urllib.request, zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import numpy as np, resvg_py
from PIL import Image, ImageDraw, ImageFont
from scipy.ndimage import binary_dilation, binary_erosion, distance_transform_edt, map_coordinates

R = Path(__file__).resolve().parent.parent; OUT = R / "assets/art"; OUT.mkdir(parents=True, exist_ok=True)
CACHE = Path(sys.argv[1]); (CACHE / "dem").mkdir(parents=True, exist_ok=True); ONLY = set(sys.argv[2:])
FLAGS = "https://codeload.github.com/hampusborgos/country-flags/zip/refs/heads/main"
DEM = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/"
places = json.loads((R / "data/places.json").read_text("utf8")); lists = json.loads((R / "data/lists.json").read_text("utf8"))
club = json.loads((R / "data/club.json").read_text("utf8"))["places"]; CLUB = json.loads((R / "tools/club.json").read_text("utf8"))        # the places only the Travelers' Century Club counts, and countries that look different without them
def outlines(file):
    S = json.loads((R / "data" / file).read_text("utf8")); arcs = [np.cumsum(np.array(a).reshape(-1, 2), axis=0) / S["scale"] for a in S["arcs"]]
    return {k: [[np.concatenate([arcs[a] if a >= 0 else arcs[~a][::-1] for a in r]) for r in p] for p in v] for k, v in S["shapes"].items()}
SHAPES = outlines("shapes.json")

def fetch(url, tries=6):
    try: return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "country-ledger-build/1.0"}), timeout=60).read()
    except urllib.error.HTTPError as e:
        if e.code != 429 or not tries: raise
        time.sleep(int(e.headers.get("Retry-After") or 20) + 1); return fetch(url, tries - 1)        # asked to slow down
tiles = {}
def tile(z, x, y):
    n = 2 ** z; x %= n
    if not 0 <= y < n: return np.zeros((256, 256), np.float32)
    k = (z, x, y)
    if k not in tiles:
        f = CACHE / "dem" / f"{z}-{x}-{y}.png"
        if not f.exists(): f.write_bytes(fetch(f"{DEM}{z}/{x}/{y}.png"))
        a = np.asarray(Image.open(f).convert("RGB"), np.float32); tiles[k] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    return tiles[k]
def merc(lat): return (1 - np.arcsinh(np.tan(np.radians(np.clip(lat, -85, 85)))) / math.pi) / 2
def heights(lon, lat, z):
    """elevation at every pixel: lon per column, lat per row"""
    N = 256 * 2 ** z; X = (lon + 180) / 360 * N - .5; Y = merc(lat) * N - .5
    x0, y0 = int(X.min() // 256), int(Y.min() // 256); w, h = int(X.max() // 256) - x0 + 2, int(Y.max() // 256) - y0 + 2
    need = [((x0 + t % w) % 2 ** z, y0 + t // w) for t in range(w * h)]
    with ThreadPoolExecutor(8) as ex: list(ex.map(lambda t: tile(z, *t), set(need)))       # each tile once: a view of the whole world asks for some twice
    got = [tile(z, *t) for t in need]
    big = np.concatenate([np.concatenate(got[r * w:(r + 1) * w], 1) for r in range(h)])
    YY, XX = np.meshgrid(Y - y0 * 256, X - x0 * 256, indexing="ij"); return map_coordinates(big, [YY, XX], order=1, mode="nearest")

hexes = lambda s: np.array([[int(c[i:i + 2], 16) for i in (0, 2, 4)] for c in s.split()], np.float32)
BAYER = np.array([0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5]).reshape(4, 4) / 16 - .47
# Pictures are printed like banknotes: two inks per continent, lowland and highland. Night is the same print under a UV lamp.
NAME = {"day": "{}.png", "night": "{}-night.png"}
PAPER = {"day": ("eef1e6", "1d2440", "dcdfd4"), "night": ("0f0c2a", "050414", "1f1a4e")}     # paper, darkest ink, neighbours
SEA = {"day": "2f5f8f", "night": "5f74e6"}
GUILLOCHE = {"day": ((60, 130, 140, 36), (176, 70, 110, 30)), "night": ((125, 115, 255, 40), (60, 235, 205, 24))}
INKS = {
    "day": {"Africa": ("1a7048", "c98a1e"), "Asia": ("bd3026", "d9962e"), "Europe": ("2456a8", "b0568c"), "North America": ("81389a", "dd7a4a"), "South America": ("a64a0c", "4f8a3c"), "Oceania": ("0a6c7c", "dc6f62"), "Antarctica": ("4a5a70", "8fa9c8")},
    "night": {"Africa": ("4dff9a", "f4ff5c"), "Asia": ("ff6b8e", "ffc14d"), "Europe": ("62bcff", "c98bff"), "North America": ("d893ff", "ff7fb0"), "South America": ("ffa552", "b6ff5c"), "Oceania": ("38f0e2", "8f9bff"), "Antarctica": ("cfdaff", "8fe8ff")},
}
ICE = {'aq', 'gl', 'sj', 'qg', 'qu', 'qb', 'qc', 'qz', 'qn'}
LAND = {p["id"]: list(INKS["day"]).index(p["continent"]) for p in places + club}
mix = lambda a, b, t: a + (b - a) * t
def bands(theme, first, second):
    """five heights, each from shadow to light, printed in two inks like a banknote"""
    paper, dark, _ = (hexes(c)[0] for c in PAPER[theme]); first, second = hexes(first)[0], hexes(second)[0]; white = np.full(3, 255, np.float32); out = []
    for level, t in enumerate((0, .3, .7, 1, 1)):
        h = mix(first, second, t); r = [mix(h, dark, .42), h, mix(h, paper, .4), mix(h, paper, .74)] if theme == "day" else [mix(dark, h, .3), mix(dark, h, .58), h, mix(h, white, .45)]
        out.append([mix(c, paper if theme == "day" else white, .5 if level == 4 else 0) for c in r])
    return np.array(out)

def paint(ids, W, H, project, lon, lat, z, theme, relief=1.0):
    """relief where `ids` are, flat paper for everyone else. project: lon/lat arrays -> pixel columns, rows"""
    paper, ink, other = (hexes(c)[0] for c in PAPER[theme]); seas = sorted({LAND[k] for k in ids}); skins = np.stack([bands(theme, *v) for v in INKS[theme].values()])
    tint = hexes(list(INKS[theme].values())[seas[0]][0])[0] if len(seas) == 1 else hexes(SEA[theme])[0]
    K = 4; whose = Image.new("L", (W, H), seas[0]); mine = Image.new("L", (W * K, H * K)); land = Image.new("L", (W * K, H * K)); edge = Image.new("L", (W * K, H * K))
    ids = set(ids)
    for k, polys in SHAPES.items():
        for im in ([land, mine] if k in ids else [land]):
            d = ImageDraw.Draw(im)
            for turn in (-360, 0, 360):
                for p in polys:
                    if p[0][:, 0].max() + turn < lon[0] or p[0][:, 0].min() + turn > lon[-1] or p[0][:, 1].max() < lat[-1] or p[0][:, 1].min() > lat[0]: continue
                    for i, r in enumerate(p):
                        x, y = project(r[:, 0] + turn, r[:, 1]); pts = list(zip((x * K).tolist(), (y * K).tolist()))
                        if len(pts) > 2: d.polygon(pts, fill=255 if i == 0 else 0)
                        if im is mine and i == 0 and len(pts) > 2 and len(seas) > 1: ImageDraw.Draw(whose).polygon([(a / K, b / K) for a, b in pts], fill=LAND[k], outline=LAND[k])
                        if im is land and i == 0 and len(ids) < 60: ImageDraw.Draw(edge).line(pts, fill=255, width=2)
    small = lambda im: np.asarray(im.resize((W, H), Image.BOX), np.float32) / 255
    land, edge, part = small(land) > .45, small(edge) > .2, small(mine); mine = part > .45
    if mine.sum() < 90: mine |= part > .04          # specks of island still get a pixel
    if len(ids) > 1:                                # and on a banner a tiny country gets a dot
        for q in places:
            if q["id"] not in ids: continue
            for turn in (-360, 0, 360):
                bx, by = project(np.array([q["box"][0], q["box"][2]], float) + turn, np.array([q["box"][1], q["box"][3]], float)); x, y = project(np.array([q["lon"] + turn], float), np.array([q["lat"]], float)); x, y = int(x[0]), int(y[0])
                if abs(bx[1] - bx[0]) < 5 and abs(by[1] - by[0]) < 5 and 1 < x < W - 2 and 1 < y < H - 2: mine[y - 1:y + 2, x - 1:x + 2] = True; whose.paste(LAND[q["id"]], (x - 1, y - 1, x + 2, y + 2))
    if not mine.any(): raise SystemExit(f"nothing to draw for {ids}")
    h = heights(lon, lat, z); b = np.tile(BAYER, (H // 4 + 1, W // 4 + 1))[:H, :W]
    # the sea is engraved: lines that follow the coast, further apart and fainter the further out
    away = distance_transform_edt(~land); img = np.broadcast_to(mix(paper, tint, .13 if theme == "day" else .16), (H, W, 3)).copy()
    for i, d in enumerate((4, 8, 13, 19, 26, 34, 43, 53, 64, 76, 89, 103)): img[(away >= d) & (away < d + 1)] = mix(paper, tint, max(.6 - i * .05, .2))
    img[land] = other; img[land & edge] = other * .72 + (ink if theme == "day" else tint) * .28
    inside = h[mine]; lo, hi = np.percentile(inside, 2), max(np.percentile(inside, 99.5), np.percentile(inside, 2) + 60)
    # colour follows real height, stretched a little so a flat country still shows its hills
    real = np.interp(h, [0, 350, 900, 1800, 3200, 5200], [0, .8, 1.6, 2.6, 3.6, 4.4]); own = np.clip((h - lo) / (hi - lo), 0, 1) * 2.4
    level = np.clip(np.maximum(real, own * .75) + b * .7, 0, 4).round().astype(int)
    if ids <= ICE: level[:] = 4
    gy, gx = np.gradient(h); s = max(np.percentile(np.hypot(gx, gy)[mine], 92), 6) / relief
    lit = np.clip(np.round(1.9 - (-(gx + gy * .9)) / s * 1.25 * -1 + b * .9), 0, 3).astype(int)
    img[mine] = skins[np.asarray(whose), level, lit][mine]
    shadow = np.roll(np.roll(mine, 2, 0), 2, 1); shadow[:2] = False; shadow[:, :2] = False
    img[shadow & ~mine] = img[shadow & ~mine] * .45 + ink * .55
    rim = binary_dilation(mine) & ~mine; img[rim] = ink
    return np.clip(img, 0, 255).astype(np.uint8), mine

zf = CACHE / "flags.zip"
if not zf.exists(): zf.write_bytes(fetch(FLAGS))
flagzip = zipfile.ZipFile(zf)
COMMONS = CACHE / "commons"; COMMONS.mkdir(exist_ok=True)
def flags_from_commons(names):
    """flags from Wikimedia Commons, only those in the public domain. The others become empty files."""
    names = [n for n in names if not (COMMONS / n).exists()]
    if not names: return
    q = urllib.parse.urlencode({"action": "query", "format": "json", "formatversion": 2, "prop": "imageinfo", "iiprop": "url|extmetadata", "titles": "|".join("File:" + n for n in names)})
    for page in json.loads(fetch("https://commons.wikimedia.org/w/api.php?" + q))["query"]["pages"]:
        i = page.get("imageinfo"); terms = i and i[0]["extmetadata"].get("LicenseShortName", {}).get("value", "?"); free = terms and (terms.startswith("Public domain") or terms == "CC0")
        (COMMONS / page["title"][5:]).write_bytes(fetch(i[0]["url"]) if free else b""); print(page["title"], "|", terms, flush=True); time.sleep(5 * bool(free))
flags_from_commons(sorted({f for f in CLUB["flags"].values() if f.endswith(".svg")}))
def flag(code, h):
    svg = code.endswith(".svg") and (COMMONS / code).read_text("utf8")
    if svg == "": code = next(q["of"] for q in club if CLUB["flags"].get(q["id"]) == code)      # not free to use: the flag of its country
    svg = svg or flagzip.read(f"country-flags-main/svg/{code}.svg").decode("utf8"); root = re.search(r"<svg\b[^>]*>", svg)[0]
    if "viewBox" in root: svg = svg.replace(root, re.sub(r'\s(width|height)="[^"]*"', "", root), 1)       # sizes in millimetres trip the renderer
    im = Image.open(io.BytesIO(bytes(resvg_py.svg_to_bytes(svg_string=svg, width=640)))).convert("RGBA")
    return im.resize((max(8, round(h * im.width / im.height)), h), Image.BOX)

def save(a, name, colours): Image.fromarray(a).quantize(colours, method=Image.MEDIANCUT, dither=Image.Dither.NONE).save(OUT / name, optimize=True)

def portrait(p, theme):
    W, H = 176, 112; w, s, e, n = p["box"]; my = lambda v: float(merc(np.array(v, float)))
    cx, cy = (w + e) / 2, (my(s) + my(n)) / 2; k = max((e - w) / 360 / (W - 26), (my(s) - my(n)) / (H - 22))      # world widths per pixel
    k = max(k, 1 / (256 * 2 ** 17))
    if s == -84: cy = my(-84.5) - H / 2 * k
    lon = (cx + (np.arange(W) + .5 - W / 2) * k * 360); Y = cy + (np.arange(H) + .5 - H / 2) * k; lat = np.degrees(np.arctan(np.sinh(math.pi * (1 - 2 * Y))))
    proj = lambda x, y: ((x - cx) / 360 / k + W / 2, (merc(y) - cy) / k + H / 2)
    z = int(np.clip(math.ceil(math.log2(1 / (256 * k))), 0, 14)); a, mine = paint([p["id"]], W, H, proj, lon, lat, z, theme)
    f = flag(CLUB["flags"].get(p["id"]) or p.get("of") or p["id"], 24); name = p.get("art", p["id"]); fw, fh = f.size; ink = hexes(PAPER[theme][1])[0].astype(np.uint8); best = None
    for x, y in ((6, H - fh - 7), (W - fw - 7, H - fh - 7), (W - fw - 7, 6), (6, 6)):                                # the corner that hides least
        c = mine[y - 2:y + fh + 2, x - 2:x + fw + 2].sum()
        if best is None or c < best[0]: best = (c, x, y)
    _, x, y = best; im = Image.fromarray(a); d = ImageDraw.Draw(im); solid = np.asarray(f)[..., 3].min() > 200
    if solid: d.rectangle((x - 1, y - 1, x + fw + 1, y + fh + 1), fill=tuple(int(v) for v in ink)); d.rectangle((x - 1, y - 1, x + fw, y + fh), outline=tuple(int(v) for v in ink))
    im.paste(f, (x, y), f); save(np.asarray(im), NAME[theme].format(name), 48); SPOTS[name] = [x - 1, y - 1, fw + 3, fh + 3]

def worn():
    """where a rubber stamp took no ink: specks, and paler patches with more of them. Used as a mask."""
    N = 160; r = np.random.default_rng(7); wave = sum(np.sin(2 * np.pi * (r.integers(-3, 4) * np.arange(N)[:, None] + r.integers(-3, 4) * np.arange(N) + N * r.random()) / N) for _ in range(6)) / 6
    holes = r.random((N, N)) < np.clip(.05 + .5 * (wave - .12), .03, .4); im = np.zeros((N, N, 4), np.uint8); im[..., 3] = np.where(holes, 60, 255)
    Image.fromarray(im).save(OUT / "worn.png", optimize=True)

def guilloche(theme):
    """the fine woven lines of security paper, as a tile that repeats"""
    N = 192; im = np.zeros((N, N, 4), np.uint8); t = np.linspace(0, 2 * np.pi, N * 12, endpoint=False); x = (t / (2 * np.pi) * N).astype(int)
    for row, colour, waves in ((0, GUILLOCHE[theme][0], 3), (1, GUILLOCHE[theme][1], 2)):
        for k in range(9):
            y = (row + .5) * N / 2 + (14 + 30 * np.sin(t * waves / 2) ** 2) * np.sin(t * waves * 2 + k * np.pi / 9 * 2)
            im[np.round(y).astype(int) % N, x] = colour
    Image.fromarray(im).quantize(4).save(OUT / f"paper-{theme}.png", optimize=True)

def span(ids):
    """the narrowest window of longitude that holds these places, and their latitudes"""
    b = [q["box"] for q in places if q["id"] in ids]; x = sorted((q["lon"] + 360) % 360 for q in places if q["id"] in ids)
    gap, at = max(((x[(i + 1) % len(x)] - v) % 360 or 360, (i + 1) % len(x)) for i, v in enumerate(x)); start = x[at]
    if start > 180: start -= 360
    boxes = []
    for q in b:
        c = (q[0] + q[2]) / 2; t = round((start + (360 - gap) / 2 - c) / 360) * 360; boxes.append([q[0] + t, q[1], q[2] + t, q[3]])
    b = np.array(boxes); return b[:, 0].min(), max(b[:, 1].min(), -84), b[:, 2].max(), b[:, 3].max()
def banner(ids, W, H, theme):
    w, s, e, n = span(ids)
    if e - w > 200: cx = 11; dx = 360 / W; n, s = min(n, 80), max(s, -56); dy = (n - s) / (H - 8); cy = (n + s) / 2
    else:
        cx, cy = (w + e) / 2, (s + n) / 2; c = math.cos(math.radians(cy)); d = max((n - s) / (H - 16), (e - w) * c / (W - 24)); dx, dy = d / c, d
    lon = cx + (np.arange(W) + .5 - W / 2) * dx; lat = cy - (np.arange(H) + .5 - H / 2) * dy
    proj = lambda x, y: ((x - cx) / dx + W / 2, (cy - y) / dy + H / 2)
    return paint(ids, W, H, proj, lon, np.clip(lat, -89, 89), int(np.clip(math.ceil(math.log2(360 / dx / 256)), 0, 8)), theme, 1.2)[0]

def title_font(size):
    from fontTools.ttLib import TTFont
    f = CACHE / "Jersey10.ttf"
    if not f.exists(): t = TTFont(R / "assets/fonts/Jersey10.woff2"); t.flavor = None; t.save(f)
    return ImageFont.truetype(str(f), size)

spots = R / "data/flags.json"; SPOTS = json.loads(spots.read_text("utf8")) if spots.exists() else {}        # where the flag is in each picture: x, y, width, height. The site keeps its stamp off it.
whole = SHAPES; pieces = outlines("club-shapes.json")
for i, p in enumerate(places + [p for p in club if "art" in p or p["kind"] == "part"]):
    SHAPES = whole if i < len(places) else pieces; name = p.get("art", p["id"])
    for t in ("day", "night"):
        if name in ONLY or "all" in ONLY or (not ONLY and (name not in SPOTS or not (OUT / NAME[t].format(name)).exists())): portrait(p, t)
    if len(tiles) > 400: tiles.clear()
    if i % 25 == 0: print(i, p["name"], flush=True)
SHAPES = whole; spots.write_text(json.dumps(dict(sorted(SPOTS.items())), separators=(",", ":")), "utf8")
if ONLY & {"paper", "all"} or not (OUT / "worn.png").exists(): worn()
for t in ("day", "night"):
    if ONLY & {"paper", "all"} or (not ONLY and not (OUT / f"paper-{t}.png").exists()): guilloche(t)
for l in lists:
    for t in ("day", "night"):
        f = f"hero-{l['id']}-{t}.png"
        if ONLY & {"hero", "all"} or (not ONLY and not (OUT / f).exists()): save(banner(l["ids"], 640, 200, t), f, 64)
if ONLY & {"social", "all"} or (not ONLY and not (OUT / "social.png").exists()):
    im = Image.fromarray(banner(lists[0]["ids"], 400, 210, "night")).resize((1200, 630), Image.NEAREST); d = ImageDraw.Draw(im); font = title_font(150)
    x0, y0, x1, y1 = d.textbbox((60, 420), "Country Ledger", font=font); d.rectangle((x0 - 26, y0 - 22, x1 + 26, y1 + 22), fill="#16224a", outline="#e8c66c", width=6); d.text((60, 420), "Country Ledger", font=font, fill="#e8c66c")
    save(np.asarray(im), "social.png", 64)
print("done")
