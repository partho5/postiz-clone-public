"""Prints golden vectors for the pictures (AI edit flow v2, card TS2-13, guide Steps 17, 19, 20): the sim's own `build-plan.py` (`queries`, `pick`,
`find`, `asset_for`, `picture_geometry`, `section_of`, `word_gaps`, `band_times`, `band_size`, `band_plan`, `place_pictures`, `cap_pictures`, and `main` with a
picture placed) and `layout.py` (`band_spacing`, `pictures_over_limit`). Imports the sim; no network, no ffmpeg, under a second. The sim folder is not
edited (no .pyc written; its asset cache is copied to a temporary file, so nothing is saved).

    python3 -I to-build/golden/print_pictures.py run reference > .../v2/pictures/__fixtures__/pictures-reference.json
    python3 -I to-build/golden/print_pictures.py run newest    > .../v2/pictures/__fixtures__/pictures-newest.json
    python3 -I to-build/golden/print_pictures.py vectors       > .../v2/pictures/__fixtures__/pictures-vectors.json

`run <name>`: `main` of the sim with the picture the proof run placed (its search, pick and art are the sim's saved ones: the `asset-cache.json` entry, the art
in it) and the print hook of print_build.py at `place_broll`. The phone's `trim_asset` (the sim downloads and cuts the picture) is replaced by the same maths on
the run's saved trimmed file (`<run>/assets/<id>-trim`): its size and the box of its opaque pixels give the trimmed asset's aspect and box, which are the
`trimmed` facts the phone sends (round trip G). The state is printed after the picture band, the texts and the late guards: plan items, assets, placement,
log, fate. Two variants: `default` and `smooth_off`.
`vectors`: the same functions on made-up input in the reference run's environment (its words, activity, cuts and layout): the search tries, both pick prompts,
`find` / `asset_for` call by call with scripted search results and answers, the band helpers, `place_pictures` and `cap_pictures`.
"""
import contextlib
import copy
import importlib
import io
import json
import os
import shutil
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace

sys.dont_write_bytecode = True
SIM = "/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/video-editing-plan/partho-simulated-1"
RUNS = {
    "reference": (SIM + "/runs/20261202-225917-10-34-01-PM-2026-11-27-Face-haiku", "10-34-01-PM-2026-11-27-Face"),
    "newest": (SIM + "/runs/20261202-231411-01-48-48-PM-2026-12-02-Face-haiku", "01-48-48-PM-2026-12-02-Face"),
}
mode = sys.argv[1]
run, rec = RUNS[sys.argv[2] if mode == "run" else "reference"]
trimmed = Path(run) / "trimmed"
elog = json.loads((trimmed / "eventlog.json").read_text())
if not elog.get("chapters") and (trimmed / "extra.json").exists():
    elog["chapters"] = json.loads((trimmed / "extra.json").read_text())["chapters"]
prod_dir = tempfile.mkdtemp()
Path(prod_dir, "eventlog.json").write_text(json.dumps(elog))
shutil.copy(trimmed / "sub.json", prod_dir)
if (trimmed / f"{rec}.activity.txt").exists():
    shutil.copy(trimmed / f"{rec}.activity.txt", prod_dir)
os.environ["REC"] = rec
os.environ["TRIM_INPUTS"] = prod_dir
if (Path(run) / "clef_profile.json").exists():
    os.environ["CLEF_PROFILE"] = run + "/clef_profile.json"
sys.path.insert(0, SIM)
import common  # noqa: E402
import layout  # noqa: E402

layout.fixture_extra = lambda rec, source=False: {}
bp = importlib.import_module("build-plan")
sub_words = [w for w in json.loads(Path(prod_dir, "sub.json").read_text())["words"] if w.get("type", "word") == "word"]
REAL_CACHE = json.loads(Path(SIM, "asset-cache.json").read_text())
tmp_cache = Path(tempfile.mkdtemp(), "asset-cache.json")
bp.CACHE = tmp_cache          # nothing is written to the sim's cache
tmp_cache.write_text(json.dumps(REAL_CACHE))


class Stop(Exception):
    pass


def trim_from_saved_file(asset, art, run_dir):
    """`trim_asset` on the run's saved trimmed file (no download): the same numbers the phone's trim gives."""
    from PIL import Image
    if art["card_why"].startswith("the white key"):
        return asset["id"], art
    new_id = f"{asset['id']}-trim"
    img = Image.open(Path(run) / "assets" / new_id).convert("RGBA")
    w, h = img.size
    bbox = img.getchannel("A").point(lambda a: 255 if a > bp.TRIM_ALPHA else 0).getbbox()
    pad_x, pad_y = bbox[0] / w, bbox[1] / h
    new_art = dict(art, aspect=round(w / h, 4), bbox=[round(pad_x, 3), round(pad_y, 3), round(1 - pad_x, 3), round(1 - pad_y, 3)], trimmed=True)
    return new_id, new_art


def run_variant(decisions_path, out_dir, smooth=True):
    bp.SMOOTH_ZOOM = smooth
    bp.SHRINK = {}
    bp.FATE.clear()
    bp.SMOOTH_TABLE.clear()
    bp.CUT_POINTS[:] = []
    box = {}

    def capture(items, assets, lay, reg, placement, owner, log, out_dir_):
        box["state"] = {
            "items": copy.deepcopy(items),
            "assets": copy.deepcopy(assets),
            "placement": copy.deepcopy(placement),
            "log": [x for x in log if not x.startswith("stress:")],
            "fate": copy.deepcopy(bp.FATE),
        }
        raise Stop()

    bp.trim_asset = trim_from_saved_file
    bp.place_broll = capture
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            bp.main(decisions_path, out_dir)
    except Stop:
        pass
    return box["state"]


def build_dir():
    out = tempfile.mkdtemp()
    shutil.copy(Path(run) / "cuts.json", out)
    return out


def pictures_of(decisions):
    return [d for d in decisions["items"] if d["kind"] in ("icon", "animated_clip")]


if mode == "run":
    decisions_path = str(Path(run) / "decisions.json")
    decisions = json.loads(Path(decisions_path).read_text())
    out = build_dir()
    # the phone's facts: for every picture's asset, the art (the cache's) and the trim (the saved file's)
    facts = {}
    for d in pictures_of(decisions):
        key = f"{'lottie' if d['effect_id'] == 'animated_clip' else 'icon'}:{d['visual']}"
        asset = REAL_CACHE[key]
        new_id, new_art = trim_from_saved_file(asset, asset["art"], out)
        facts[key] = {"asset": asset, "trim": {"asset_id": new_id, "aspect": new_art["aspect"], "bbox": new_art["bbox"], "trimmed": new_art["trimmed"]}}
    variants = {"default": run_variant(decisions_path, out), "smooth_off": run_variant(decisions_path, out, smooth=False)}
    jump_cuts = list(bp.CUT_POINTS)
    print(json.dumps({
        "run": sys.argv[2],
        "decisions": decisions,
        "eventlog": elog,
        "words": sub_words,
        "jump_cut_points": jump_cuts,
        "cut_points": layout.cut_points(out),
        "facts": facts,
        "variants": variants,
    }, ensure_ascii=False, indent=1))
    sys.exit(0)

# ---------------------------------------------------------------- vectors
CAPTURED = []


def fake_ask_claude(prompt, model=None, effort=None, max_tokens=64000, images=None):
    CAPTURED.append({"prompt": prompt, "images": [list(i) for i in (images or [])]})
    return (ANSWERS.pop(0), None, None)


ANSWERS = []
bp.ask_claude = fake_ask_claude
vec = {}

# ---- queries ----
visuals = ["bullseye target", "gears mechanical engineering icon", "Shopping Cart  Checkout", "icon", "rocket", "a b", "Pencil pencil", "animation symbol heart",
           "red red red", "one two three four five", "Ünïcode  Böx", ""]
vec["queries"] = [{"visual": v, "tries": bp.queries(v)} for v in visuals]

# ---- pick: both prompts and the number read from the answer ----
hits = [{"id": f"u{k}", "name": n, "url": f"https://cdn.example/{k}.png"} for k, n in enumerate(["Rocket", "Launch pad", "Space shuttle"])]
pick_cases = []
for lottie, answer in ((False, "1"), (False, "-1"), (False, "Answer: 2 (best)"), (False, "none fits"), (True, "0"), (True, "I pick 2."), (True, "-1")):
    CAPTURED.clear()
    ANSWERS[:] = [answer]
    k = bp.pick("rocket (a launch to say fast)", hits, lottie)
    pick_cases.append({"lottie": lottie, "answer": answer, "hits": hits, "meaning": "rocket (a launch to say fast)", "result": k, "call": CAPTURED[0]})
vec["pick"] = pick_cases

# ---- find / asset_for: scripted search results and answers, the calls in order ----
H = lambda *names: [{"id": f"id-{n}", "name": n, "url": f"https://cdn.example/{n}.png"} for n in names]  # noqa: E731
M = lambda *names: [{"id": f"id-{n}", "name": n, "url": f"https://cdn.example/{n}.mp4"} for n in names]  # noqa: E731
scenarios = [
    {"name": "first try picks", "effect_id": "icon", "visual": "bullseye target", "reason": "a core topic",
     "search": {"icon|bullseye target": H("Bullseye", "Dart")}, "picks": [1]},
    {"name": "first try no hits, second try -1, third picks", "effect_id": "icon", "visual": "gears mechanical engineering", "reason": "",
     "search": {"icon|gears mechanical engineering": [], "icon|mechanical engineering": H("Engineer"), "icon|gears mechanical": H("Gear", "Cog")}, "picks": [-1, 0]},
    {"name": "all static tries fail, the animation fallback picks", "effect_id": "icon", "visual": "rocket launch", "reason": "speed",
     "search": {"icon|rocket launch": H("Rocket"), "icon|launch": [], "icon|rocket": H("Rocket 2"), "lottie|rocket launch": M("Rocket anim", "Launch anim")}, "picks": [-1, 7, 1]},
    {"name": "nothing at all: dropped", "effect_id": "icon", "visual": "zzz", "reason": "", "search": {}, "picks": []},
    {"name": "an animated clip has no fallback", "effect_id": "animated_clip", "visual": "timeline scrub", "reason": "editing",
     "search": {"lottie|timeline scrub": M("Timeline"), "lottie|scrub": M("Scrub")}, "picks": [-1, -1]},
    {"name": "an animated clip picks on the second try", "effect_id": "animated_clip", "visual": "heart beat", "reason": "love",
     "search": {"lottie|heart beat": M("Heart"), "lottie|beat": M("Beat", "Drum")}, "picks": [-1, 1]},
]
bp.subprocess = SimpleNamespace(run=lambda *a, **k: SimpleNamespace(stdout=""))  # the clip's length: no ffprobe, the sim's default 2 s
for sc in scenarios:
    calls, picks = [], list(sc["picks"])

    def fake_search(q, lottie, sc=sc, calls=calls):
        calls.append(["search", q, lottie])
        return sc["search"].get(f"{'lottie' if lottie else 'icon'}|{q}", [])

    def fake_pick(meaning, hs, lottie=False, calls=calls, picks=picks):
        calls.append(["pick", meaning, [h["name"] for h in hs], lottie])
        return picks.pop(0)

    bp.search, bp.pick = fake_search, fake_pick
    cache, log = {}, []
    e = {"effect_id": sc["effect_id"], "visual": sc["visual"], "reason": sc["reason"]}
    got = bp.asset_for(e, cache, log)
    sc.update(calls=calls, result=got and {k: v for k, v in got.items() if k != "ms"}, log=log)
vec["find"] = scenarios

# ---- the layout facts: band_spacing, pictures_over_limit ----
bands = [(10000, 12000), (14000, 16000), (30000, 32000)]
vec["band_spacing"] = [{"t0": t0, "t1": t1, "bands": bands, "why": layout.Layout.band_spacing(t0, t1, bands)}
                       for t0, t1 in ((12500, 14400), (16500, 18500), (11000, 13000), (10000, 12000), (18200, 20200), (27000, 29000), (31000, 33000), (40000, 42000))]
starts = [[0, 10000, 20000, 30000], [0, 10000, 20000, 30000, 59999], [5000, 70000, 70001, 70002, 70003], [], [1000, 2000, 3000, 4000, 61000, 62000, 63000, 64000]]
vec["pictures_over_limit"] = [{"starts": s, "over": layout.pictures_over_limit(s)} for s in starts]

# ---- the band helpers on the reference run's layout ----
out = build_dir()
bp.load_cuts(out)
cut_pts = layout.cut_points(out)
words = bp.subtitle_words()
dur = elog["video"]["duration_ms"]
items0 = [{"id": "", "layer": "facecam", "effect": "f_hero", "target": "facecam", "start_ms": 30000, "end_ms": 33000, "params": {}}]
lay = layout.Layout(common.RECORDING, plan_items=items0, captions=False)
lay.cut_points = cut_pts
gaps, spans = bp.word_gaps(words, lay.dur), bp.sentences(words)
vec["word_gaps"] = {"gaps": [list(g) for g in gaps], "spans": [list(s) for s in spans], "dur": lay.dur}
vec["band_times"] = [{"anchor": a, "want": w, "limit": lim, "times": [list(t) for t in bp.band_times(a, w, gaps, lim, 300, 220)]}
                     for a, w, lim in ((5000, 2000, lay.dur), (20000, 1500, 22000), (20000, 3500, lay.dur), (40250, 2500, 41000), (lay.dur - 2000, 2000, lay.dur), (0, 1500, lay.dur))]
arts = {
    "square": {"bbox": [0.05, 0.05, 0.95, 0.95], "aspect": 1.0, "card": False, "card_why": ""},
    "wide": {"bbox": [0.0, 0.2, 1.0, 0.8], "aspect": 1.6, "card": False, "card_why": ""},
    "tall": {"bbox": [0.1, 0.0, 0.9, 1.0], "aspect": 0.5, "card": True, "card_why": "30% of the drawn pixels are dark line art that vanishes on black"},
    "tiny": {"bbox": [0.4, 0.4, 0.6, 0.6], "aspect": 1.0, "card": False, "card_why": ""},
}
vec["arts"] = arts
vec["geometry"] = {n: bp.picture_geometry(a, a["card"]) for n, a in arts.items()}
vec["band_size"] = [{"art": n, "bottom": b, "size": list(bp.band_size(a, bp.picture_geometry(a, a["card"]), b, lay))}
                    for n, a in arts.items() for b in (0.2, 0.3, 0.45)]
vec["section_of"] = [{"t": t, "section": bp.section_of(lay, t)} for t in (0, 10000, 30000, 50000, 66000)]
vec["slide_ts"] = list(lay.slide_ts)

# ---- band_plan and place_pictures on made-up pictures ----
ASSETS = {}


def make_asset(n, lottie=False, ms=None):
    a = {"id": f"asset-{n}", "name": f"Asset {n}", "url": f"https://cdn.example/{n}.{'mp4' if lottie else 'png'}", "lottie": lottie}
    if ms:
        a["ms"] = ms
    return a


def deco(i, visual, eid, anchor_ms, start, end, size, word=None, **extra):
    d = {"id": i, "kind": "icon" if eid == "icon" else "animated_clip", "effect_id": eid, "start": start, "end": end, "visual": visual,
         "anchor_word": word, "anchor_ms": anchor_ms, "variation": {"size": size, "entry_ms": 200.0}, "reason": "r"}
    d.update(extra)
    return d


# trimmed art per asset (the phone's trim): asset -> art key, whether it is trimmed
TRIMS = {}


def fake_asset_for(e, cache, log):
    return ASSETS.get(e["visual"])


def fake_art_of(asset):
    return asset["art"]


def fake_trim(asset, art, run_dir):
    t = TRIMS.get(asset["id"])
    if not t:
        return asset["id"], art
    return f"{asset['id']}-trim", dict(art, aspect=t["aspect"], bbox=t["bbox"], trimmed=True)


bp.asset_for, bp.art_of, bp.trim_asset = fake_asset_for, fake_art_of, fake_trim
bp.CACHE = tmp_cache


def probe(w):
    """Whether a square picture anchored on this word has a band with nothing else around (the sim's own band_plan)."""
    d = deco("probe", "probe", "icon", w["startMs"], round(max(0.0, w["startMs"] / 1000 - 0.15), 2), round(max(0.0, w["startMs"] / 1000 - 0.15) + 1.3, 2), "key", w["text"])
    band, _ = bp.band_plan(d, arts["square"], bp.picture_geometry(arts["square"], False), lay, items0, lambda: [], gaps, [], "slide")
    return band is not None


OK_WORDS = [w for w in words if probe(w)]
vec["ok_words"] = [[w["text"], w["startMs"]] for w in OK_WORDS]
POOL = {"all": words, "ok": OK_WORDS}


def word_at(frac, pool="ok"):
    """A fraction of the pool, or (an int) the word that starts at that ms."""
    if isinstance(frac, int):
        return next(w for w in words if w["startMs"] == frac)
    return POOL[pool][int(len(POOL[pool]) * frac)]


def scenario(name, specs, items=None, overlay=(), pool="ok"):
    """specs: [(visual, effect_id, art name, trim, lottie, anchor word fraction of the pool, size, length)]."""
    bp.FATE.clear()
    ASSETS.clear()
    TRIMS.clear()
    decisions = []
    for n, (visual, eid, art_name, trim, lottie, frac, size, length) in enumerate(specs):
        w = word_at(frac, pool)
        a = make_asset(f"{name}-{n}", lottie, 2400 if lottie else None)
        a["art"] = dict(arts[art_name])
        ASSETS[visual] = a
        if trim:
            TRIMS[a["id"]] = trim
        decisions.append(deco(f"e{n + 1}", visual, eid, w["startMs"], round(max(0.0, w["startMs"] / 1000 - 0.15), 2),
                              round(max(0.0, w["startMs"] / 1000 - 0.15) + length, 2), size, w["text"]))
    its = copy.deepcopy(items if items is not None else items0)
    ll = layout.Layout(common.RECORDING, plan_items=its, captions=False)
    ll.cut_points = cut_pts
    log = []
    before = copy.deepcopy(decisions)
    placed = bp.place_pictures(decisions, ll, its, bp.REG if hasattr(bp, "REG") else {}, {}, log, tempfile.mkdtemp(), overlay)
    return {
        "name": name,
        "items": its,
        "decisions": before,
        "assets": {v: {k: x for k, x in a.items()} for v, a in ASSETS.items()},
        "trims": {a["id"]: TRIMS[a["id"]] for a in ASSETS.values() if a["id"] in TRIMS},
        "overlay_starts": list(overlay),
        "after": copy.deepcopy(decisions),
        "placed": [[d["id"], g] for d, g in placed],
        "log": log,
        "fate": copy.deepcopy(bp.FATE),
    }


T = {"aspect": 1.2, "bbox": [0.04, 0.04, 0.96, 0.96]}
place = []
place.append(scenario("blocked", [("alpha", "icon", "square", T, False, 0.08, "key", 1.3), ("epsilon", "icon", "tiny", None, False, 0.93, "key", 1.3),
                                  ("delta", "icon", "tall", T, False, 0.75, "supporting", 1.5)], pool="all"))
place.append(scenario("spread", [("alpha", "icon", "square", T, False, 0.08, "key", 1.3), ("beta", "icon", "wide", None, False, 0.3, "supporting", 1.3),
                                 ("gamma", "animated_clip", "square", None, True, 0.52, "key", 2.4), ("delta", "icon", "tall", T, False, 0.75, "supporting", 1.5),
                                 ("epsilon", "icon", "tiny", None, False, 0.93, "key", 1.3)]))
place.append(scenario("crowded", [(f"p{n}", "icon", "square", None, False, 0.05 + 0.012 * n, "key" if n % 3 == 0 else "supporting", 1.3) for n in range(12)]))
place.append(scenario("overlays", [("one", "icon", "square", None, False, 0.2, "key", 1.3), ("two", "icon", "square", None, False, 0.62, "supporting", 1.3)],
                      overlay=[round(word_at(0.2)["startMs"] + 2500), round(word_at(0.62)["startMs"] + 900), round(word_at(0.62)["startMs"] + 5000)]))
place.append(scenario("tight", [(f"t{n}", "icon", "square", None, False, 0.05 + 0.04 * n, "key" if n % 2 == 0 else "supporting", 1.3) for n in range(10)]))
place.append(scenario("make room", [("m1", "icon", "square", None, False, 34715, "key", 3.5), ("m2", "icon", "wide", None, False, 38842, "supporting", 1.3),
                                    ("m3", "icon", "square", None, False, 41202, "supporting", 1.3)]))
place.append(scenario("a clip and a card", [("clip", "animated_clip", "wide", T, True, 0.3, "key", 2.4), ("card", "icon", "tall", None, False, 0.7, "key", 1.5)]))
place.append(scenario("close pairs", [("a1", "icon", "square", None, False, 0.40, "key", 1.3), ("a2", "icon", "wide", None, False, 0.45, "supporting", 1.3),
                                       ("a3", "icon", "square", None, False, 0.50, "key", 1.3), ("a4", "icon", "square", None, False, 0.56, "supporting", 1.3)]))
place.append(scenario("no items", [("n1", "icon", "square", None, False, 0.25, "key", 1.3), ("n2", "icon", "square", None, False, 0.45, "key", 1.3)], items=[]))
vec["place_pictures"] = place

# ---- cap_pictures ----
cap_cases = []
for name, spec in (("five in a minute", [(5.0, "key"), (12.0, "supporting"), (20.0, "supporting"), (28.0, "key"), (35.0, "supporting")]),
                   ("two minutes", [(5.0, "key"), (30.0, "key"), (55.0, "key"), (80.0, "key"), (100.0, "supporting"), (110.0, "supporting"), (115.0, "supporting")]),
                   ("all key", [(1.0, "key"), (2.0, "key"), (3.0, "key"), (4.0, "key"), (5.0, "key")])):
    bp.FATE.clear()
    ds = [deco(f"e{n + 1}", f"v{n}", "icon", None, s, s + 1.3, size) for n, (s, size) in enumerate(spec)]
    log = []
    kept = bp.cap_pictures(copy.deepcopy(ds), log)
    cap_cases.append({"name": name, "in": ds, "kept": [d["id"] for d in kept], "log": log, "fate": copy.deepcopy(bp.FATE)})
vec["cap_pictures"] = cap_cases

# ---- the full run of the proof's own pictures is the `run` mode; here the inputs the TS spec needs for the layout ----
vec["eventlog"] = elog
vec["words"] = sub_words
vec["cut_points"] = cut_pts
vec["items0"] = items0
print(json.dumps(vec, ensure_ascii=False, indent=1))
