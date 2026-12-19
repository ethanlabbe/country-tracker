# /// script
# dependencies = ["playwright", "pillow", "pillow-heif", "piexif"]
# ///
"""End-to-end check in real Chrome. usage: uv run tools/test.py <site-url> <screenshot-dir>"""
import io, json, sys, urllib.parse
import piexif, pillow_heif
from PIL import Image
from playwright.sync_api import sync_playwright
URL, OUT = sys.argv[1], sys.argv[2]
N = bad = 0
def ok(c, what):
    global N, bad; N += 1; bad += not c; print(("ok   " if c else "FAIL ") + what, flush=True)

def photo(lat, lon, when, fmt="jpg"):
    dms = lambda v: ((int(abs(v)), 1), (int(abs(v) * 60 % 60), 1), (int(abs(v) * 3600 % 60 * 100), 100))
    ex = {"0th": {}, "Exif": {piexif.ExifIFD.DateTimeOriginal: when.encode()}, "GPS": {} if lat is None else {1: b"N" if lat >= 0 else b"S", 2: dms(lat), 3: b"E" if lon >= 0 else b"W", 4: dms(lon)}}
    im = Image.new("RGB", (64, 48), "#446"); b = io.BytesIO()
    if fmt == "heic": h = pillow_heif.from_pillow(im); h.save(b, exif=piexif.dump(ex))
    else: im.save(b, "JPEG", exif=piexif.dump(ex))
    return b.getvalue()
def gpx(pts, times=True):
    return ('<?xml version="1.0"?><gpx xmlns="http://www.topografix.com/GPX/1/1"><trk><name>T</name><trkseg>' + "".join(f'<trkpt lat="{a}" lon="{b}">' + (f"<time>{t}</time>" if times else "") + "</trkpt>" for a, b, t in pts) + "</trkseg></trk></gpx>").encode()
F = lambda name, data: {"name": name, "mimeType": "application/octet-stream", "buffer": data}

with sync_playwright() as p:
    b = p.chromium.launch(channel="chrome", args=["--use-angle=d3d11", "--ignore-gpu-blocklist"])
    errs = []
    def page(at="", scheme="dark", state=None, **k):
        c = b.new_context(**{"viewport": {"width": 1440, "height": 900}, "color_scheme": scheme, "timezone_id": "America/Edmonton", "accept_downloads": True, **k}); g = c.new_page()
        if state: c.add_init_script("if(!localStorage.getItem('country-ledger.v1'))localStorage.setItem('country-ledger.v1'," + json.dumps(json.dumps(state)) + ")")
        g.on("pageerror", lambda e: errs.append(str(e))); g.on("console", lambda m: errs.append(m.text + " " + str(m.location.get("url"))) if m.type in ("error", "warning") and "GL Driver" not in m.text and "ERR_CONNECTION_REFUSED" not in m.text else None)        # Python's little web server turns callers away when 197 pictures are asked for at once
        g.goto(URL + at); g.wait_for_selector(".row, .empty", state="attached"); return g
    ready = lambda g: (g.wait_for_function("window.__map && __map.map.loaded() && __map.map.areTilesLoaded()", timeout=90000), g.wait_for_timeout(900))
    done = lambda g: int(g.locator("#n-done").inner_text())
    state = lambda g: g.evaluate("JSON.parse(localStorage.getItem('country-ledger.v1'))")
    trip = {"visits": {"ca": "", "us": "2015", "jp": "2019-07", "fr": "2022-05-01", "it": "", "si": "2024", "pl": "2023", "is": "", "lu": "", "sg": "", "br": "", "au": "", "eg": "", "mt": ""}}

    # data
    g = page(); places = {q["id"]: q for q in g.evaluate("fetch('data/places.json').then(r=>r.json())")}; lists = g.evaluate("fetch('data/lists.json').then(r=>r.json())"); L = {l["id"]: l for l in lists}
    ok([len(L[i]["ids"]) for i in ("world", "africa", "asia", "europe", "north-america", "south-america", "oceania")] == [197, 54, 48, 46, 23, 12, 14], "197 countries, split over six continents")
    split = [sum(places[i]["continent"] in c for i in L["commonwealth"]["ids"]) for c in (["Africa"], ["Asia"], ["Europe"], ["North America", "South America"], ["Oceania"])]; ok(split == [21, 8, 3, 13, 11], f"Commonwealth regions match the published split {split}")
    ok(set(L["schengen"]["ids"]) - set(L["european-union"]["ids"]) == {"is", "li", "no", "ch"} and set(L["european-union"]["ids"]) - set(L["schengen"]["ids"]) == {"ie", "cy"}, "Schengen is the EU minus Ireland and Cyprus, plus four")
    files = [f"assets/art/{i}{t}.png" for i in places for t in ("", "-night")] + [f"assets/art/paper-{t}.png" for t in ("day", "night")] +[f"assets/art/hero-{l['id']}-{t}.png" for l in lists for t in ("day", "night")] + ["assets/art/social.png"]
    missing = g.evaluate("async(a)=>{const bad=[];for(let i=0;i<a.length;i+=40)await Promise.all(a.slice(i,i+40).map(u=>fetch(u).then(r=>{if(!r.ok)bad.push(u)})));return bad}", files); ok(not missing, f"all {len(files)} pictures exist {missing[:3]}")
    where = g.evaluate("""async()=>{const s=await import('./js/shapes.js'),raw=await fetch('data/shapes.json').then(r=>r.json()),l=new s.Locator(s.unpack(raw).polys);
      const t={ca:[51.05,-114.07],ch:[46.2,6.15],va:[41.9022,12.4533],mc:[43.738,7.424],sm:[43.94,12.45],ls:[-29.31,27.48],fj:[-18.14,178.44],ki:[1.35,172.98],tv:[-8.52,179.2],mv:[4.175,73.51],ru:[64.73,177.5],xk:[42.66,21.16],tw:[25.03,121.56],ps:[31.9,35.2],eh:[27.15,-13.2],ua:[44.95,34.1],in:[34.08,74.8],hk:[22.3,114.17],gl:[64.18,-51.7],gf:[4.92,-52.3],sg:[1.29,103.85],us:[21.3,-157.85],es:[28.1,-15.43],pt:[37.74,-25.67],nl:[52.37,4.9],bq:[12.15,-68.27],aq:[-77.85,166.7],za:[-33.92,18.42],nz:[-36.85,174.76],cl:[-27.15,-109.43]};
      return Object.entries(t).map(([k,[a,o]])=>[k,l.at(a,o)]).filter(([k,v])=>k!==v).concat(l.at(0,-30)?[['mid-ocean','not empty']]:[])}"""); ok(not where, f"30 real places land in the right country, the open ocean in none {where}")

    # first visit
    ok("Ethan" not in g.locator("body").inner_text() + g.title(), "no personal name on the page"); ok(g.locator(".row").count() == 197 and done(g) == 0 and g.locator("#banner").is_hidden(), "197 rows, nothing ticked, no banner")
    ok(g.locator("#foot a[href$='/mountain-tracker/']").is_visible() and g.locator(".bar a").count() == 0 and g.locator("#open-sync").count() == 0, "a link to Summit Ledger in the footer only, and no separate photo sync button")
    ok(g.evaluate("document.documentElement.dataset.theme") == "day" and g.locator("#theme").inner_text() == "Night", "opens in Day, even on a device set to dark")
    ready(g); ok(g.locator(".pin").count() == 197 and g.locator("#map-fail").is_hidden(), "map is up with every country on it"); g.screenshot(path=f"{OUT}/world-empty.png")
    g.locator(".row[data-id=jp] .tick").click(); ok(done(g) == 1 and g.locator("#toast").inner_text().startswith("Japan visited. 1 of 197"), "ticking works right away")
    ok(g.evaluate("__map.map.getFeatureState({source:'land',id:'jp'}).done") is True, "and colours the country in")
    g.select_option("#lists", "asia"); ok(done(g) == 1, "the visit shows on every list"); g.select_option("#lists", "been"); ok(g.locator(".row").count() == 1, "and on Countries visited")
    g.locator(".row .tick").click(); ok(g.locator(".row").count() == 0, "unticking empties it"); g.locator("#toast button").click(); ok(g.locator(".row").count() == 1 and done(g) == 1, "Undo brings it back")
    g.reload(); g.wait_for_selector(".row"); ok(g.locator(".row").count() == 1 and g.locator("#lists").input_value() == "been", "it is remembered after a reload")
    g.context.close()

    # every list opens and fits
    g = page(scheme="light", state={**trip, "theme": "night"}); ok(g.locator("#theme").inner_text() == "Day", "Night is kept once picked"); ready(g); g.screenshot(path=f"{OUT}/world-night.png"); off = []
    for l in lists:
        g.select_option("#lists", l["id"]); g.wait_for_timeout(500)
        out = g.evaluate("()=>{const b=document.querySelector('#map').getBoundingClientRect();return [...__map.marks.values()].filter(m=>{const q=__map.map.project(m.marker.getLngLat());return q.x<0||q.y<0||q.x>b.width||q.y>b.height}).map(m=>m.place.id)}")
        if g.locator(".pin").count() != len(l["ids"]) or g.locator("#cart-title").inner_text() != l["name"] or out: off.append((l["id"], out))
        if l["id"] in ("europe", "oceania", "smallest"): ready(g); g.screenshot(path=f"{OUT}/{l['id']}.png")
    ok(not off, f"all {len(lists)} lists open with every country in view {off}"); ok(g.title() == "Country Ledger", "the tab says Country Ledger on every list")
    g.select_option("#lists", "world"); ready(g)

    # map clicks, card
    at = lambda lon, lat: g.evaluate("([a,b])=>{const q=__map.map.project([a,b]),r=document.querySelector('#map').getBoundingClientRect();return [q.x+r.x,q.y+r.y]}", [lon, lat])
    g.mouse.click(*at(-100, 60)); g.wait_for_selector("#card:not([hidden])"); ok(g.locator("#card h2").inner_text() == "Canada", "clicking the land picks the country")
    ready(g); g.screenshot(path=f"{OUT}/card.png"); ok("Ottawa" in g.locator("#card").inner_text() and g.locator("#card a.btn").get_attribute("href").endswith("/Canada"), "the card has facts and a travel guide")
    g.fill("[data-date]", "2001-13"); g.keyboard.press("Tab"); g.wait_for_function("document.querySelector('#toast').innerText", timeout=3000); t = g.locator("#toast").inner_text(); ok(state(g)["visits"]["ca"] == "" and "Write the date" in t, f"a bad date is refused ({t})")
    g.fill("[data-date]", "2001-05"); g.keyboard.press("Tab"); ok(state(g)["visits"]["ca"] == "2001-05" and "May 2001" in g.locator(".row[data-id=ca]").inner_text(), "a month is a good enough date")
    g.fill("[data-note]", "home <b>"); g.keyboard.press("Tab"); g.click("#card [data-x]"); g.locator(".row[data-id=ca] [data-open]").click(); ok(g.input_value("[data-note]") == "home <b>", "notes are kept"); g.keyboard.press("Escape"); ok(g.locator("#card").is_hidden(), "Escape closes the card")
    g.select_option("#lists", "africa"); ready(g);
    g.evaluate("__map.onSelect('fr')"); ok("France is not on this list" in g.locator("#toast").inner_text(), "a country off the list says so"); g.locator("#toast button").click(); ok(g.locator("#card h2").inner_text() == "France" and g.locator("#lists").input_value() == "world", "and can be opened"); g.click("#card [data-x]")

    # search, sort, folds
    for q, want in (("holland", "Netherlands"), ("cote d'ivoire", "Ivory Coast"), ("ottawa", "Canada")): g.fill("#q", q); ok(g.locator(".row b").all_inner_texts() == [want], f"search: {q}")
    g.fill("#q", "uk"); ok("United Kingdom" in g.locator(".row b").all_inner_texts(), "search: uk"); g.fill("#q", "zzz"); g.click("[data-clear]"); ok(g.locator(".row").count() == 197, "clearing a search")
    g.select_option("#sort", "size"); ok(g.locator(".row b").first.inner_text() == "Russia", "largest first"); g.select_option("#sort", "pop"); ok(g.locator(".row b").first.inner_text() == "India", "most people"); g.select_option("#sort", "date"); ok(g.locator(".row b").first.inner_text() == "Slovenia", "latest visit"); g.select_option("#sort", "area")
    g.select_option("#show", "done"); ok(g.locator(".row").count() == 14, "visited only"); g.select_option("#show", "all")
    g.locator("[data-fold$='/Africa']").click(); ok(g.locator(".row").count() == 143, "a continent folds away"); g.locator("[data-fold$='/Africa']").click(); ok(g.locator(".row").count() == 197, "and back")
    g.locator("[data-zoom$='|Central America']").click(); ready(g); ok(g.evaluate("__map.map.getZoom()") > 3.5, "a region header zooms the map")

    # globe, gallery, theme
    g.click("#globe"); ready(g); g.screenshot(path=f"{OUT}/globe-night.png"); ok(g.evaluate("__map.map.getProjection().type") == "globe" and 0 < g.locator(".pin.behind").count() < 197, "globe, with the far side hidden")
    g.click("#theme"); ready(g); g.screenshot(path=f"{OUT}/globe-day.png"); ok(g.evaluate("__map.map.getFeatureState({source:'land',id:'fr'}).done") is True, "ticks survive a theme change"); g.click("#globe"); ready(g); g.screenshot(path=f"{OUT}/world-day.png")
    g.click("#view-wall"); g.wait_for_timeout(900); g.screenshot(path=f"{OUT}/gallery.png"); ok(g.locator(".print").count() == 197 and g.locator(".print .stamp").count() == 14, "gallery"); ok(g.evaluate("new Set([...document.querySelectorAll('.print .stamp')].map(s=>getComputedStyle(s).color)).size") == 6 and all(w in g.locator(".print[data-id=jp] .stamp svg").text_content() for w in ("JPN", "Visited", "Jul 2019")), "stamps carry code and date, in one ink per continent"); ok(g.evaluate("[...document.querySelectorAll('[data-art]')].every(i=>!i.src.includes('night'))"), "day pictures by day")
    names = lambda c: g.locator(".land", has=g.locator(".fold span", has_text=c)).locator(".print b").all_inner_texts()
    ok(g.locator(".land .fold span:first-child").all_inner_texts() == ["Africa", "Asia", "Europe", "North America", "South America", "Oceania"], "the gallery is grouped by continent"); g.select_option("#wall-sort", "size"); ok(names("Africa")[0] == "Algeria" and names("Europe")[0] == "Russia" and g.input_value("#sort") == "size", "and sorts inside each of them"); g.select_option("#wall-sort", "name"); ok(names("Asia")[0] == "Afghanistan", "A to Z"); g.select_option("#wall-sort", "area")
    g.locator(".land .fold").first.click(); ok(g.locator(".print").count() == 143 and g.locator(".row").count() == 197, "a continent folds away in the gallery, the list stays"); g.reload(); g.wait_for_selector(".row"); g.click("#view-wall"); ok(g.locator(".print").count() == 143, "and stays folded"); g.click("#wall-fold"); ok(g.locator(".print").count() == 0 and g.locator(".land").count() == 6, "close all"); g.screenshot(path=f"{OUT}/gallery-folded.png"); g.click("#wall-fold"); ok(g.locator(".print").count() == 197, "open all")
    ready(g); g.locator(".print[data-id=is]").click(); ready(g); ok(g.locator("#card h2").inner_text() == "Iceland", "a print opens the map"); g.screenshot(path=f"{OUT}/card-day.png"); g.click("#card [data-x]")

    # add by name
    g.click("#open-import"); g.fill("#txt", "Japan, 2018\nUK\n- Czech Republic - visited (2016-03)\n[ ] Peru\nMorroco\nAtlantis\nS. Korea, been\nTürkiye, 2020-02-30"); g.click("[data-a=go]"); g.screenshot(path=f"{OUT}/import.png"); t = g.locator("#dlg").inner_text()
    ok("1 name was not recognised" in t and 'guessed from "Morroco"' in t, "unknown names and guesses are flagged: " + t.split("\n")[2][:60])
    g.select_option("[data-fix]", "gr"); g.click("[data-a=add]"); v = state(g)["visits"]; ok(v["jp"] == "2019-07" and v["cz"] == "2016-03" and all(i in v for i in ("gb", "ma", "gr", "kr", "tr")) and "pe" not in v, "visits are added, dates already there are kept")
    g.locator("#toast button").click(); ok(len(state(g)["visits"]) == 14, "Undo takes all of them back")
    g.select_option("#lists", "+"); g.fill("#txt", "Peru, to visit\nNepal, to visit\nJapan"); g.click("[data-a=go]"); g.fill("#lname", "Dream trips"); g.click("[data-a=add]"); ok(g.locator(".row").count() == 3 and g.locator("#lists option:checked").inner_text() == "Dream trips" and done(g) == 1, "a list of your own")
    g.locator(".row[data-id=np] [data-open]").click(); g.click("[data-del]"); ok(g.locator(".row").count() == 2, "taking one off it"); g.locator("#toast button").click(); ok(g.locator(".row").count() == 3, "and undoing that")
    with g.expect_download() as d: g.click("[data-f=csv]")
    csv = open(d.value.path(), encoding="utf-8-sig").read(); ok("Japan,JP,visited,2019-07,Asia,Eastern Asia," in csv and "Nepal,NP,to visit" in csv, "CSV download")
    back = g.evaluate("async(t)=>(await import('./js/parse.js')).parseList(t)", csv); ok([(r["name"], r["status"], r["date"]) for r in back if r["name"] == "Japan"] == [("Japan", True, "2019-07")], "which can be read back in")
    r = g.evaluate("""async()=>{const m=await import('./js/parse.js'),pl=await fetch('data/places.json').then(r=>r.json()),f=m.matcher(pl);return {one:m.parseList('France, Spain, Italy').map(x=>x.name),line:m.parseList('Canada, visited, 2024-05'),
      names:['Congo','DRC','Guinea','Niger','Dominica','Dominican Republic','St. Lucia','South Korea','Georgia','Micronesia','Republic of Ireland','Virgin Islands','Iraq','Austria','Republic of China','Turkey'].map(n=>f(n)?.place.id??null),self:pl.filter(p=>f(p.name)?.place.id!==p.id).map(p=>p.name)}}""")
    ok(r["one"] == ["France", "Spain", "Italy"] and [(x["name"], x["status"], x["date"]) for x in r["line"]] == [("Canada", True, "2024-05")], "commas: a row of names, or one line with status and date")
    ok(not r["self"], f"every name finds itself {r['self']}"); ok(r["names"][:9] == ["cg", "cd", "gn", "ne", "dm", "do", "lc", "kr", "ge"] and r["names"][12:14] == ["iq", "at"], f"names that are easy to mix up {r['names']}")

    # photo sync
    files = [F("rome.jpg", photo(41.89, 12.49, "2018:06:02 10:00:00")), F("lima.heic", photo(-12.05, -77.04, "2021:01:31 23:30:00", "heic")), F("none.jpg", photo(None, 0, "2020:01:01 10:00:00")), F("broken.gpx", b"<gpx"),
        F("hike.gpx", gpx([(46.38, 13.84, "2024-07-02T05:00:00Z"), (46.37, 13.85, "2024-07-02T06:00:00Z")])), F("plan.gpx", gpx([(64.1, -21.9, ""), (-1.29, 36.82, "")], False)),
        F("flight.gpx", gpx([(50 + i * .2, 20 + i, f"2023-05-01T10:{i * 5:02d}:00Z") for i in range(6)])), F("border.jpg", photo(48.5839, 7.8005, "2019:01:01 10:00:00")),
        F("Timeline.json", json.dumps({"semanticSegments": [{"startTime": "2022-03-04T09:00:00.000+09:00", "visit": {"topCandidate": {"placeLocation": {"latLng": "13.7563°, 100.5018°"}}}}, {"startTime": "2022-03-03T09:00:00.000Z", "timelinePath": [{"point": "30.0°, 70.0°"}]}]}).encode()),
        F("ios.json", json.dumps([{"startTime": "2017-08-09T12:00:00Z", "visit": {"topCandidate": {"placeLocation": "geo:-33.8688,151.2093"}}}]).encode()), F("old.json", json.dumps({"timelineObjects": [{"placeVisit": {"location": {"latitudeE7": 385700000, "longitudeE7": -92000000}, "duration": {"startTimestamp": "2014-02-03T12:00:00Z"}}}]}).encode())]
    g.select_option("#lists", "world"); g.click("#open-import"); g.wait_for_selector("#folder:not([hidden])"); g.screenshot(path=f"{OUT}/sync.png")
    with g.expect_file_chooser() as fc: g.click("[data-a=files]")
    fc.value.set_files([F("trips.csv", b"name,status\nChile,visited\n")]); g.wait_for_function("document.querySelector('#txt').value.includes('Chile')"); t = g.locator("#toast").text_content(); ok(t.startswith("trips.csv loaded"), f"a list chosen there goes into the text box ({t})"); files.append(F("trips.csv", b"Chile"))
    with g.expect_file_chooser() as fc: g.click("[data-a=files]")
    fc.value.set_files(files); g.wait_for_selector("#dlg .found"); g.screenshot(path=f"{OUT}/sync-found.png")
    got = {x[0]: x[1:] for x in g.evaluate("[...document.querySelectorAll('#dlg .found div')].map(d=>[d.querySelector('label').firstChild.textContent,d.querySelector('input').checked,d.innerText.replace(/\\n/g,' ')])")}
    ok(all(got.get(n, [0])[0] for n in ("Italy", "Peru", "Slovenia", "Thailand", "Australia", "Portugal")), "photos, HEIC, tracks and three kinds of Google Timeline are read")
    ok("Pakistan" not in got, "a path in Timeline is not a visit"); ok(got.get("Kenya", [1])[0] is False and "only a plan" in got["Kenya"][1], "a planned route starts unticked")
    ok(got.get("Ukraine", [1])[0] is False or got.get("Poland", [1])[0] is False, "a country flown over starts unticked: " + str({k: v[1][-30:] for k, v in got.items() if not v[0]}))
    g.wait_for_function("document.querySelector('#toast').innerText.includes('Left out: trips.csv')"); ok("Chile" not in got, "a list mixed in with photos is left out, and the page says so")
    ok("no location saved" in g.locator("#dlg").inner_text() and "broken.gpx" in g.locator("#dlg").inner_text(), "files without a location are named")
    g.click("[data-a=ok]"); v = state(g)["visits"]; ok(v["it"] == "2018-06-02" and v["pe"] == "2021-01-31" and v["si"] == "2024" and v["th"] == "2022-03-03" and v["au"] == "2017-08-09", "dates are filled in where missing, in local time"); ok("ke" not in v, "unticked ones stay out")

    # share
    g.click("#open-share"); url = g.input_value("#url"); ok(len(url) < 400, f"share link is short ({len(url)} characters)"); g.click("#dlg .x"); n = done(g)
    h = page(url[len(URL):] if url.startswith(URL) else "#" + url.split("#")[1]); ok(done(h) == n and "Shared list" in h.locator("#banner").inner_text(), "a friend sees the same ticks"); h.locator(".row[data-id=ke] .tick").click(); ok("not your ticks" in h.locator("#dlg").inner_text() and not state(h)["visits"] if h.evaluate("localStorage.length") else True, "but cannot change them"); h.click("#dlg .x")
    h.click("[data-b=merge]"); ok(done(h) == n and len(state(h)["visits"]) == n and h.locator("#banner").is_hidden(), "or takes them over on their own phone"); h.context.close()
    h = page("#list=schengen"); ok(h.locator(".row").count() == 29, "a link to a plain list"); h.goto(URL + "#s=broken"); h.wait_for_timeout(500); ok("damaged" in h.locator("#toast").inner_text(), "a damaged link says so"); h.context.close()

    # territories on top of the countries
    h = page(state=trip); ready(h); count = lambda: (h.locator(".row").count(), h.locator(".pin").count(), int(h.locator("#n-all").inner_text())); ok(h.locator("#territories").inner_text() == "Territories: off" and count() == (197,) * 3, "territories start off")
    h.click("#territories"); ready(h); ok(count() == (245,) * 3 and "48 territories added" in h.locator("#toast").inner_text(), "the switch adds all 48"); heads = h.locator(".area:not(.range) .go span:first-child").all_inner_texts(); ok(len(heads) == len(set(heads)) == 7, f"each continent still has one header {heads}"); h.screenshot(path=f"{OUT}/territories.png")
    h.locator(".row[data-id=gl] .tick").click(); h.reload(); h.wait_for_selector(".row"); ready(h); ok(count() == (245,) * 3 and done(h) == 15 and h.locator("#territories").inner_text() == "Territories: on", "and is remembered when you come back")
    more = {}
    for l in lists: h.select_option("#lists", l["id"]); more[l["id"]] = h.locator(".row").count() - len(l["ids"])
    ok({k: v for k, v in more.items() if v} == {"world": 48, "africa": 4, "asia": 2, "europe": 7, "north-america": 18, "south-america": 2, "oceania": 13}, f"only Every Country and the continents grow {more}"); h.select_option("#lists", "todo"); ok(h.locator(".row").count() == 230, "countries to visit counts them too")
    h.select_option("#lists", "world"); h.click("#open-share"); u = h.input_value("#url"); h.click("#dlg .x"); k = page("#" + u.split("#")[1]); ok(done(k) == 15 and k.locator(".row").count() == 245, "a share link brings the territories along"); k.context.close()
    h.click("#territories"); ok(count() == (197,) * 3 and done(h) == 14 and "gl" in state(h)["visits"], "off again takes them away and keeps the ticks"); h.context.close()

    # publishing and the owner's public map
    h = page("#edit", state=trip); h.evaluate("window.open=(u)=>{window.__u=u}"); h.click("[data-b=publish]"); u = urllib.parse.parse_qs(urllib.parse.urlparse(h.evaluate("window.__u")).query); ok(u["title"] == ["[progress] 14 visited"] and "jp 2019-07" in u["body"][0] and "Sent to GitHub" in h.locator("#banner").inner_text(), "publish writes an issue")
    open(f"{OUT}/issue.txt", "w", encoding="utf8").write(u["body"][0]); h.context.close()
    c = b.new_context(viewport={"width": 1440, "height": 900}); c.route("**/data/progress.json", lambda r: r.fulfill(json={"updated": "2026-12-18T00:00:00Z", "done": {"ca": "", "gl": "2020"}})); h = c.new_page(); h.goto(URL); h.wait_for_selector(".row"); h.select_option("#lists", "owner"); ok(done(h) == 2 and h.locator(".row").count() == 198, "published ticks show as a separate public list"); h.select_option("#lists", "world"); ok(done(h) == 0, "and never mix with a visitor's own"); c.close()

    # phone
    c = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True, color_scheme="light"); c.add_init_script("if(!localStorage.length)localStorage.setItem('country-ledger.v1'," + json.dumps(json.dumps(trip)) + ")"); m = c.new_page(); m.on("pageerror", lambda e: errs.append(str(e)))
    m.goto(URL); m.wait_for_selector(".pin", state="attached"); ready(m); seen = lambda s: m.locator(s).is_visible(); m.screenshot(path=f"{OUT}/m-map.png")
    ok(seen("#map") and not seen("#ledger") and not seen("#open-import") and m.get_attribute("#globe", "aria-pressed") == "true", "phone opens on the globe, with the tools tucked away")
    ok(m.evaluate("document.documentElement.scrollWidth<=innerWidth&&document.documentElement.scrollHeight<=innerHeight"), "the page itself does not scroll")
    m.click("#menu"); ok(all(seen("#" + i) for i in ("open-import", "open-share", "territories", "theme")), "the menu holds the tools"); m.screenshot(path=f"{OUT}/m-menu.png"); m.click("#menu")
    m.click("#view-list"); ok(seen("#ledger") and not seen("#map"), "list tab"); m.screenshot(path=f"{OUT}/m-list.png"); m.evaluate("document.querySelector('#ledger').scrollTop=2400"); m.wait_for_timeout(300); at = m.evaluate("document.querySelector('#ledger').scrollTop")
    m.locator(".row[data-id=ma] [data-open]").click(); ready(m); ok(seen("#card") and seen("#map"), "tapping a country shows it on the map"); m.screenshot(path=f"{OUT}/m-card.png"); m.click("#card .x"); ok(seen("#ledger") and m.evaluate("document.querySelector('#ledger').scrollTop") > 0 and at > 0, "closing it goes back to the list")
    small = m.evaluate("[...document.querySelectorAll('.seg button,#menu,.filters select,.filters input,.tick')].filter(e=>{const r=e.getBoundingClientRect();return r.height&&r.height<40}).length"); ok(small == 0, "touch targets are at least 40 px tall")
    m.click("#view-wall"); m.wait_for_timeout(900); m.screenshot(path=f"{OUT}/m-wall.png"); c.close()

    # every stamp, against the flag in its picture and the X on the card
    every = {"visits": {i: "2024-09-28" for i in places}}; HIT = """async(sel)=>{const f=await fetch('data/flags.json').then(r=>r.json()),bad=[];for(const pic of document.querySelectorAll(sel)){const img=pic.querySelector('.art'),b=img.getBoundingClientRect(),u=b.width/176,[x,y,w,h]=f[img.dataset.art],cut=112-b.height/u,up=pic.classList.contains('high')?0:cut;
      const flag=[b.x+x*u,b.y+(y-up)*u,b.x+(x+w)*u,b.y+(y+h-up)*u],o=pic.parentNode.querySelector('.x')?.getBoundingClientRect(),no=[flag,...(o?[[o.x,o.y,o.right,o.bottom]]:[])];if(flag[1]<b.y-1||flag[3]>b.bottom+1)bad.push(img.dataset.art+' flag cut off');if(o&&o.x<flag[2]&&o.right>flag[0]&&o.y<flag[3]&&o.bottom>flag[1])bad.push(img.dataset.art+' X on flag');
      const e=pic.querySelector('.edge'),m=e.getScreenCTM(),n=e.getTotalLength();for(let i=0;i<80;i++){const p=e.getPointAtLength(n*i/80).matrixTransform(m);if(p.x<b.x||p.x>b.right||p.y<b.y||p.y>b.bottom||no.some(r=>p.x>r[0]-1&&p.x<r[2]+1&&p.y>r[1]-1&&p.y<r[3]+1)){bad.push(img.dataset.art);break}}}return bad}"""
    for size, t in (((1440, 900), "day"), ((1000, 700), "night"), ((390, 844), "day"), ((320, 640), "night")):
        g = page(state={**every, "theme": t}, viewport={"width": size[0], "height": size[1]}); off = []
        for l in ("world", "territories"):
            g.select_option("#lists", l); g.click("#view-wall"); n = g.locator(".pic").count(); off += g.evaluate(HIT, ".print .pic")
            if l == "world" and size[0] in (1440, 390): g.wait_for_timeout(600); g.evaluate("document.querySelector('#wall').scrollTop=420"); g.wait_for_timeout(900); g.screenshot(path=f"{OUT}/stamps-{size[0]}.png")
        ok(n > 40 and not off, f"no stamp touches a flag in the gallery at {size[0]} px {off[:6]}"); off = []
        g.select_option("#lists", "world"); g.click("#view-map"); ready(g)
        for i in L["world"]["ids"]: g.evaluate("i=>__map.onSelect(i)", i); off += g.evaluate(HIT, "#card .pic")
        ok(not off, f"nor on the cards, nor the X {off[:6]}"); g.evaluate("__map.onSelect('et')"); ready(g); g.screenshot(path=f"{OUT}/stamp-card-{size[0]}.png"); g.context.close()

    # photos on a phone. The system windows are stand-ins: only a real phone can show those
    def handset(agent, setup):
        c = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True, user_agent=agent); c.add_init_script(setup); m = c.new_page(); m.on("pageerror", lambda e: errs.append(str(e)))
        m.goto(URL); m.wait_for_selector(".pin", state="attached"); m.click("#menu"); m.click("#open-import"); return m
    named = lambda m: m.evaluate("[...document.querySelectorAll('#dlg .found label')].map(l=>l.firstChild.textContent)")
    droid = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36"
    m = handset(droid, "window.showDirectoryPicker=async()=>window.dcim; window.showOpenFilePicker=async()=>[{getFile:async()=>window.one}]")
    m.evaluate("""async([rome,lima,none,tokyo])=>{const bin=(s)=>Uint8Array.from(atob(s),c=>c.charCodeAt(0)),root=await navigator.storage.getDirectory(),d=await root.getDirectoryHandle('DCIM',{create:true}),cam=await d.getDirectoryHandle('Camera',{create:true}),th=await d.getDirectoryHandle('.thumbnails',{create:true});
      const put=async(dir,n,s)=>{const w=await(await dir.getFileHandle(n,{create:true})).createWritable();await w.write(bin(s));await w.close()};
      for(let i=0;i<900;i++)await put(cam,`IMG_${i}.jpg`,i===850?lima:i%3?rome:none);await put(th,'1.jpg',tokyo);window.dcim=d;window.cam=cam;window.putTokyo=()=>put(cam,'IMG_900.jpg',tokyo);window.one=new File([bin(none)],'1000012.jpg',{type:'image/jpeg'})}""",
      [__import__("base64").b64encode(x).decode() for x in (photo(41.89, 12.49, "2018:06:02 10:00:00"), photo(-12.05, -77.04, "2021:01:31 23:30:00"), photo(None, 0, "2020:01:01 10:00:00"), photo(35.68, 139.69, "2024:04:04 10:00:00"))])
    m.wait_for_selector("#folder [data-a=link]"); m.screenshot(path=f"{OUT}/m-add-android.png"); ok("DCIM" in m.locator("#folder").inner_text() and m.evaluate("document.querySelector('#dlg').scrollWidth<=document.querySelector('#dlg').clientWidth"), "Android is offered the whole camera folder")
    m.click("[data-a=link]"); m.wait_for_function("/^[1-9]/.test(document.querySelector('#count')?.textContent||'')"); m.screenshot(path=f"{OUT}/m-reading.png"); m.wait_for_function("+(document.querySelector('#count')?.textContent.split(' ')[0].replace(',',''))>=420"); m.click("[data-a=x]"); m.wait_for_timeout(800)
    cut = m.evaluate("async()=>{const{kv}=await import('./js/store.js');return[(await kv.get('seen'))?.length,(await kv.get('found'))?.length]}"); ok(400 <= cut[0] < 901 and cut[1] > 200, f"reading can be stopped, and what was read is kept {cut}")
    m.click("#menu"); m.click("#open-import"); m.wait_for_selector("[data-a=scan]"); m.evaluate("async()=>{const{kv}=await import('./js/store.js');const h=await kv.get('folder');FileSystemHandle.prototype.requestPermission=async()=>'granted'}"); m.click("[data-a=scan]"); m.wait_for_selector("#dlg .found", timeout=60000); m.screenshot(path=f"{OUT}/m-found.png")
    ok(sorted(named(m)) == ["Italy", "Peru"], f"checking again reads the rest, and skips thumbnails {named(m)}"); m.click("[data-a=ok]"); ok(state(m)["visits"]["it"] == "2018-06-02", "ticked off with the date")
    m.evaluate("putTokyo()"); m.click("#menu"); m.click("#open-import"); m.wait_for_selector("[data-a=scan]"); m.click("[data-a=scan]"); m.wait_for_selector("#dlg .found"); ok(named(m) == ["Japan"], "later only the new photo is read"); m.click("#dlg .x")
    m.click("#menu"); m.click("#open-import"); m.click("[data-a=files]"); m.wait_for_selector("#dlg .warn"); ok("Android removes the location" in m.locator("#dlg").inner_text(), "a photo without its location says what to do instead"); m.context.close()
    m = handset("Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1", "delete window.showDirectoryPicker; delete window.showOpenFilePicker"); m.screenshot(path=f"{OUT}/m-add-iphone.png")
    with m.expect_file_chooser() as fc: m.click("[data-a=photos]")
    ok(fc.value.is_multiple() and "heic" in m.get_attribute("#file", "accept") and m.locator("#folder").count() == 0, "iPhone opens the photo picker for many photos at once")
    fc.value.set_files([F(f"IMG_{i}.HEIC", photo(-12.05, -77.04, "2021:01:31 23:30:00", "heic")) for i in range(60)]); m.wait_for_selector("#dlg .found"); ok(named(m) == ["Peru"], "and reads 60 of them"); m.context.close()
    ok(not errs, f"no errors in the console {errs[:4]}"); b.close()
print(f"{N - bad} of {N} passed"); sys.exit(bad > 0)
