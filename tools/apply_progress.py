"""Turns a "[progress]" issue body into data/progress.json. Run by .github/workflows/progress.yml."""
import datetime, json, os, re, sys
from pathlib import Path
R = Path(__file__).resolve().parent.parent
known = {p["id"] for p in json.loads((R / "data/places.json").read_text("utf8")) + json.loads((R / "data/club.json").read_text("utf8"))["places"]}
block = re.search(r"```\s*\n(.*?)\n```", os.environ["BODY"].replace("\r", ""), re.S)
if not block: sys.exit("no progress block in the issue")
done = {}
for line in filter(None, map(str.strip, block[1].split("\n"))):
    if line == "none": continue
    m = re.fullmatch(r"([a-z]{2})(?: (\d{4})(-\d\d)?(-\d\d)?)?", line)
    if not m or m[1] not in known: sys.exit(f"not a known country: {line[:80]!r}")
    if m[2]: datetime.date.fromisoformat(m[2] + (m[3] or "-01") + (m[4] or "-01"))
    done[m[1]] = line[3:]
now = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
(R / "data/progress.json").write_text(json.dumps({"updated": now, "done": dict(sorted(done.items()))}, indent=1) + "\n", "utf8")
print(len(done), "visited")
