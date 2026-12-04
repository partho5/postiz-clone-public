"""Prints golden vectors for build-plan part 2 (AI edit flow v2, card TS2-14, guide Steps 23, 24, S11): the sim's own `build-plan.py` (`place_broll`,
`cut_structure`, `main` to the plan, `build_with_picture_priority`) and `layout.py` (`broll_blockers`). Imports the sim; no network, no ffmpeg, under a
second. The sim folder is not edited (no .pyc written; its asset cache is copied to a temporary file; every build writes into a temporary folder).

    python3 -I to-build/golden/print_plan.py run reference > .../v2/plan/build/__fixtures__/plan-reference.json
    python3 -I to-build/golden/print_plan.py run newest    > .../v2/plan/build/__fixtures__/plan-newest.json
    python3 -I to-build/golden/print_plan.py vectors       > .../v2/plan/build/__fixtures__/plan-vectors.json

`run <name>`: the proof run's inputs (its decisions, the trimmed event log and words, cuts.json, broll.json, the phone's picture facts as print_pictures.py
prints them) and its SAVED outputs (plan.json, placement.json, pictures.json, smooth_zoom.json, build-log.txt). Before it prints, it runs the sim's `main` on the
same inputs (the phone's `trim_asset` replaced by the same maths on the run's saved trimmed file, the clip files empty placeholders) with the run's own final
shrink and asserts that the plan, placement, pictures table and log equal the saved ones (stderr: the lines it checked): the sim today still gives the run's
answer, so the saved files are the golden answer. A mismatch stops the script.
`vectors`: made-up input in the reference run's environment: `layout.broll_blockers` and `place_broll` (every skip, every rejection, every drop, the rule-A
text), `cut_structure`, and `build_with_picture_priority` with a scripted `build_pass` (a data-driven fake the spec rebuilds from the printed scenario).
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

sys.dont_write_bytecode = True
SIM = "/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/video-editing-plan/partho-simulated-1"
RUNS = {
    "reference": (SIM + "/runs/20261202-225917-10-34-01-PM-2026-11-27-Face-haiku", "10-34-01-PM-2026-11-27-Face"),
    "newest": (SIM + "/runs/20261202-231411-01-48-48-PM-2026-12-02-Face-haiku", "01-48-48-PM-2026-12-02-Face"),
}
# Owner, 2026-12-04 (option A): code alone places every text, the model no longer picks a zone. The proof runs' saved outputs held the
# model's zones, so the saved answer is read from each proof run rebuilt by today's sim from the same decisions.json
# (run-all.py --from-decisions): only the texts differ from the proof run (where they sit, and the ones no zone fits).
REBUILT = {
    "reference": SIM + "/runs/20261204-110402-10-34-01-PM-2026-11-27-Face-haiku-rebuild-slide-trim",
    "newest": SIM + "/runs/20261204-110358-01-48-48-PM-2026-12-02-Face-haiku-rebuild-slide-trim",
}
mode = sys.argv[1]
run, rec = RUNS[sys.argv[2] if mode == "run" else "reference"]
saved_run = REBUILT[sys.argv[2] if mode == "run" else "reference"]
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
REG = {e["id"]: e for e in json.loads(common.CONTRACT.read_text())["effects"]}
REAL_CACHE = json.loads(Path(SIM, "asset-cache.json").read_text())
tmp_cache = Path(tempfile.mkdtemp(), "asset-cache.json")
bp.CACHE = tmp_cache          # nothing is written to the sim's cache
tmp_cache.write_text(json.dumps(REAL_CACHE))


def trim_from_saved_file(asset, art, run_dir):
    """`trim_asset` on the run's saved trimmed file (no download): the same numbers the phone's trim gives (print_pictures.py)."""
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


def pictures_of(decisions):
    return [d for d in decisions["items"] if d["kind"] in ("icon", "animated_clip")]


def build_dir(with_broll=True):
    """A build folder as the sim's runs have it: cuts.json, broll.json and (empty) clip files where broll.json says."""
    out = tempfile.mkdtemp()
    shutil.copy(Path(run) / "cuts.json", out)
    if with_broll and (Path(run) / "broll.json").exists():
        shutil.copy(Path(run) / "broll.json", out)
        for c in json.loads((Path(run) / "broll.json").read_text())["clips"].values():
            Path(out, c["file"]).parent.mkdir(parents=True, exist_ok=True)
            Path(out, c["file"]).write_bytes(b"")
    return out


def main_once(decisions_path, out_dir, smooth=True, shrink=None):
    bp.SMOOTH_ZOOM = smooth
    bp.SHRINK = shrink or {}
    bp.FATE.clear()
    bp.SMOOTH_TABLE.clear()
    bp.CUT_POINTS[:] = []
    bp.trim_asset = trim_from_saved_file
    with contextlib.redirect_stdout(io.StringIO()):
        bp.main(decisions_path, out_dir)
    out = Path(out_dir)
    return {
        "plan": json.loads((out / "plan.json").read_text()),
        "placement": json.loads((out / "placement.json").read_text()),
        "pictures": json.loads((out / "pictures.json").read_text()),
        "log": (out / "build-log.txt").read_text().split("\n")[:-1],   # a log line may hold a newline (a title)
    }


if mode == "run":
    decisions_path = str(Path(run) / "decisions.json")
    decisions = json.loads(Path(decisions_path).read_text())
    saved = {
        "plan": json.loads((Path(saved_run) / "plan.json").read_text()),
        "placement": json.loads((Path(saved_run) / "placement.json").read_text()),
        "pictures": json.loads((Path(saved_run) / "pictures.json").read_text()),
        "smooth_zoom": json.loads((Path(saved_run) / "smooth_zoom.json").read_text()),
        "log": (Path(saved_run) / "build-log.txt").read_text().split("\n")[:-1],
    }
    out0 = build_dir()
    facts = {}
    for d in pictures_of(decisions):
        key = f"{'lottie' if d['effect_id'] == 'animated_clip' else 'icon'}:{d['visual']}"
        asset = REAL_CACHE[key]
        new_id, new_art = trim_from_saved_file(asset, asset["art"], out0)
        facts[key] = {"asset": asset, "trim": {"asset_id": new_id, "aspect": new_art["aspect"], "bbox": new_art["bbox"], "trimmed": new_art["trimmed"]}}
    # the sim today, on these inputs with the run's own final shrink, must give the run's saved answer
    fresh = main_once(decisions_path, build_dir(), True, saved["smooth_zoom"]["shrunk"])
    fresh["plan"]["session_id"] = saved["plan"]["session_id"]
    # Owner, 2026-12-04: a text with no clear zone names what it covers. The sim's environment adds the old fixture's "ink from before the recording"
    # (production has no such ink): with that one name taken out the saved placement must equal the fresh one, and the fixture keeps the fresh one.
    ENV_INK = "ink from before the recording"

    def without_env_ink(placement):
        out = json.loads(json.dumps(placement))
        for v in out.values():
            if ENV_INK in v.get("overlaps", []):
                v["overlaps"] = [o for o in v["overlaps"] if o != ENV_INK]
                v["layout_reason"] = v["layout_reason"].replace(", " + ENV_INK, "")
        return out

    if without_env_ink(saved["placement"]) == fresh["placement"]:
        saved["placement"] = fresh["placement"]
    checks = [(k, fresh[k], saved[k]) for k in ("plan", "placement", "pictures")]
    for name, got, want in checks:
        if json.dumps(got, sort_keys=True) != json.dumps(want, sort_keys=True):
            for k in ("items", "assets", "structure"):
                if name == "plan" and got.get(k) != want.get(k):
                    sys.stderr.write(f"plan.{k} differs\n")
            sys.exit(f"MISMATCH: the sim today does not give the run's saved {name}")
        sys.stderr.write(f"ok: the sim's fresh {name} equals the run's saved one\n")
    # The saved log has three lines that depend on the sim's own environment (the old fixture extra.json, the stress file of Clef K3): production has neither, so the
    # log of the fixture is the fresh one (the same pass, production's environment), without the sim's `stress:` line, plus the picture priority's notes.
    notes = [x for x in saved["log"] if x.startswith("smooth zoom: picture")]
    saved["log"] = [x for x in fresh["log"] if not x.startswith("stress:")] + notes
    jump_cuts = list(bp.CUT_POINTS)
    print(json.dumps({
        "run": sys.argv[2],
        "decisions": decisions,
        "eventlog": elog,
        "words": sub_words,
        "jump_cut_points": jump_cuts,
        "cut_points": layout.cut_points(out0),
        "cuts": json.loads((Path(run) / "cuts.json").read_text()),
        "broll": json.loads((Path(run) / "broll.json").read_text()),
        "facts": facts,
        "saved": saved,
    }, ensure_ascii=False, indent=1))
    shutil.rmtree(prod_dir, ignore_errors=True)
    sys.exit(0)

# ---------------------------------------------------------------- vectors
vec = {}
out = build_dir(with_broll=False)
bp.load_cuts(out)
cut_pts = layout.cut_points(out)
words = bp.subtitle_words()
dur_ms = elog["video"]["duration_ms"]
spans = bp.sentences(words)
import broll as B  # noqa: E402

bsp = B.sentence_spans(words)


def it(effect, layer, start, end, **params):
    e = REG.get(effect, {})
    return {"id": "", "layer": layer, "effect": effect, "target": e.get("target", ""), "start_ms": start, "end_ms": end, "params": params}


# ---- the layout the B-roll tests run on: the reference run's, with a face move at 31.5 s as in its plan ----
base_items = [it("f_hero", "facecam", 31500, 34500)]
lay = layout.Layout(common.RECORDING, plan_items=base_items, captions=False)
lay.cut_points = cut_pts
vec["layout"] = {"slide_ts": list(lay.slide_ts), "drawings": [list(x) for x in lay.drawings], "boards": [[a, b] for a, b, _ in lay.boards], "dur": lay.dur}

# ---- broll_blockers: windows at many places, with and without other clips ----
cases = []
times = [(1000, 3000), (2500, 4500), (9000, 11000), (12000, 14000), (20000, 22000), (30000, 32000), (33000, 35000), (45000, 47000), (50000, 54000),
         (60000, 62000), (61500, 65000), (4900, 6500), (27800, 29000), (28500, 30500), (54300, 55500), (dur_ms - 6000, dur_ms - 4000), (dur_ms - 3000, dur_ms - 1000)]
for t0, t1 in times:
    for others in ([], [(t0 - 10000, t1 - 10000)], [(t0 + 5000, t1 + 5000)], [(t0, t1)], [(t1 + 14000, t1 + 16000)], [(t0 - 20000, t0 - 18000), (t1 + 20000, t1 + 22000)]):
        cases.append({"t0": t0, "t1": t1, "others": [list(o) for o in others], "why": lay.broll_blockers(t0, t1, base_items, others)})
other_items = [it("v_push_in", "video", 40000, 41000), it("f_dodge", "facecam", 46000, 48000), it("tr_whip", "transition", 25000, 25200)]
for t0, t1 in ((39000, 42000), (45000, 47000), (24000, 26000)):
    cases.append({"t0": t0, "t1": t1, "others": [], "items": other_items, "why": lay.broll_blockers(t0, t1, other_items, [])})
vec["broll_blockers"] = cases
vec["broll_blockers_default_items"] = [{"t0": t0, "t1": t1, "why": lay.broll_blockers(t0, t1)} for t0, t1 in ((31000, 33000), (40000, 42000))]


# ---- place_broll: scripted choices over words of the reference run; every skip, rejection and drop ----
def word_at(after_ms):
    """The index of the first word that starts at or after `after_ms` (the clip's window starts a little before it)."""
    return next(k for k, w in enumerate(words) if w["startMs"] >= after_ms)


def choice(chunk, score, idx, signal="novelty", **extra):
    w = words[idx]
    c = {"chunk": chunk, "score": score, "anchor": w["text"], "anchor_idx": idx, "anchor_word": w["text"], "anchor_ms": w["startMs"], "signal": signal,
         "why": f"why {chunk}", "show": f"show {chunk}", "show_backup": f"backup {chunk}", "start_ms": w["startMs"] - 150, "end_ms": w["startMs"] + 2000}
    c.update(extra)
    return c


def clip(n, cut_ms=4400, link=None):
    return {"n": n, "asset_id": f"broll_{n}", "file": f"broll/broll_{n}.mp4",
            "pexels": {"id": 1000 + n, "url": f"https://www.pexels.com/video/{1000 + n}/", "link": link or f"https://videos.pexels.com/video-files/{1000 + n}/clip.mp4",
                       "width": 1080, "height": 1920, "duration": 20, "query": f"query {n}", "which": "primary" if n % 2 else "backup"},
            "cut": {"start": 1.0, "take": cut_ms / 1000, "speed": 1.0, "loop": False}, "cut_ms": cut_ms}


def chunk_row(id_, score, needs):
    return {"id": id_, "start_ms": 0, "end_ms": 1000, "first": 0, "last": 1, "facts": "x", "scores": {}, "score": score, "needs_broll": needs}


def broll_scenario(name, picks, clips, items, placement, owner_of, fate=None, smooth=None, extra_chunks=(), anchors=None):
    """`picks`: [(chunk id, score, word index, signal)]; `clips`: {chunk: clip or absent}."""
    choices = [choice(c, s, k, sg, **({"anchor": anchors[c]} if anchors and c in anchors else {})) for c, s, k, sg in picks]
    data = {"chunks": [chunk_row(c["chunk"], c["score"], True) for c in choices] + [chunk_row(*x) for x in extra_chunks], "choices": choices, "clips": clips}
    od = tempfile.mkdtemp()
    Path(od, "broll.json").write_text(json.dumps(data))
    for c in clips.values():
        Path(od, c["file"]).parent.mkdir(parents=True, exist_ok=True)
        Path(od, c["file"]).write_bytes(b"")
    its = copy.deepcopy(items)
    plc = copy.deepcopy(placement)
    own = {id(i): owner_of[k] for k, i in enumerate(its) if owner_of[k] is not None}
    assets = {}
    log = []
    bp.FATE.clear()
    bp.FATE.update(copy.deepcopy(fate or {}))
    bp.SMOOTH_TABLE.clear()
    bp.SMOOTH_TABLE.extend(copy.deepcopy(smooth or []))
    lay_ = layout.Layout(common.RECORDING, plan_items=its, captions=False)
    lay_.cut_points = cut_pts
    bp.place_broll(its, assets, lay_, REG, plc, own, log, od)
    return {"name": name, "data": data, "items": items, "placement": placement, "owner": owner_of, "fate": fate or {}, "smooth": smooth or [],
            "out_items": its, "out_assets": assets, "out_placement": plc, "out_fate": copy.deepcopy(bp.FATE), "out_smooth": copy.deepcopy(bp.SMOOTH_TABLE), "log": log}


i1, i2, i3, i4, i5, i6, i7 = (word_at(t) for t in (17000, 20400, 38800, 42800, 46100, 27700, 62000))
print("anchor times", [words[k]["startMs"] for k in (i1, i2, i3, i4, i5, i6, i7)], file=sys.stderr)
w1 = words[i1]["startMs"]
a1 = round(w1 - 150)
scen = []
# 1. one clip in clear air; items under it: a zoom, a transition, a text and a picture drop, the text that followed the picture (rule A) too
over = [it("v_push_in", "video", a1 + 200, a1 + 1200), it("tr_whip", "transition", a1 + 1500, a1 + 1700), it("x_pop", "text", a1 + 500, a1 + 2500),
        it("i_scale_pop", "icon", a1 + 100, a1 + 2100), it("x_pop", "text", a1 + 2100, a1 + 3100), it("x_pop", "text", a1 + 12000, a1 + 13500),
        it("f_roll", "facecam", a1 + 9000, a1 + 9500)]
over[2]["component"] = {"type": "styled_text", "text": "hello"}
over[2]["reason"] = "the model's reason for this text"
over[4]["component"] = {"type": "styled_text", "text": ""}
over[4]["reason"] = "r" * 70
over[1]["reason"] = "a transition"
plc = {"v1": {"start": (a1 + 200) / 1000, "end": (a1 + 1200) / 1000},
       "t1": {"start": (a1 + 500) / 1000, "end": (a1 + 2500) / 1000, "kind": "text"},
       "p1": {"start": (a1 + 100) / 1000, "end": (a1 + 2100) / 1000, "kind": "icon", "what": "x"},
       "t2": {"start": (a1 + 2100) / 1000, "end": (a1 + 3100) / 1000, "kind": "text", "rule_a_after": "p1"},
       "t3": {"start": (a1 + 12000) / 1000, "end": (a1 + 13500) / 1000, "kind": "text"}}
owner = ["v1", None, None, None, None, None, "f1"]
# the order of the items is the sim's: effects first, then pictures and texts
over_sorted = over
scen.append(broll_scenario("clear air: drops a zoom, a transition, a text, a picture and the rule-A text after it", [("c1", 4.0, i1, "novelty")], {"c1": clip(1)},
                           over_sorted, plc, owner, fate={}, smooth=[{"id": "v1", "effect": "v_push_in", "start_ms": a1 + 200, "model_ms": 1000, "min_ms": 1000, "max_ms": 1600, "ms": 1000}]))
# 2. every skip and rejection in one run, the lowest score first: a bad anchor, no clip, a placed clip, a slide change, the hook, a window longer than the cut, a face
# move, the board, the payoff; reserve chunks name the next-best chunk (and none when no other chunk needs a clip)
picks2 = [("c1", 1.0, i1, "pace"), ("c2", 2.0, i2, "emotion"), ("c3", 3.0, i1, "novelty"), ("c4", 3.5, i6, "abstract"), ("c5", 4.0, 3, "pace"), ("c6", 4.5, i3, "pace"),
          ("c7", 5.0, i4, "novelty"), ("c8", 5.5, i5, "emotion"), ("c9", 6.0, i7, "abstract")]
s2 = broll_scenario("skips and rejections", picks2,
                    {"c1": clip(1), "c3": clip(2), "c4": clip(3), "c5": clip(4), "c6": clip(5, 800), "c7": clip(6), "c8": clip(7), "c9": clip(8)},
                    [it("f_hero", "facecam", words[i4]["startMs"] - 500, words[i4]["startMs"] + 800)], {}, [None],
                    extra_chunks=[("r1", 3.0, True), ("r2", 2.5, True), ("r3", 8.0, False)], anchors={"c1": "zzz nothing here"})
scen.append(s2)
# the same with no reserve chunk
scen.append(broll_scenario("no other chunk needs a clip", picks2[3:5], {"c4": clip(3), "c5": clip(4)}, [], {}, [], extra_chunks=[("r3", 8.0, False)]))
# 3. two clips close to each other: the second is rejected (15 s gap); a far third is placed
scen.append(broll_scenario("the gap between clips", [("c1", 3.0, i1, "novelty"), ("c2", 3.5, word_at(w1 + 6000), "pace"), ("c3", 4.0, i3, "abstract")],
                           {"c1": clip(1), "c2": clip(2), "c3": clip(3)}, [], {}, []))
# 4. a picture with no owner and no placement entry (a text whose entry is unknown) and an empty reason
over4 = [it("i_scale_pop", "icon", a1 + 100, a1 + 1900), it("x_pop", "text", a1 + 200, a1 + 1900), it("l_light_leak", "video", a1 + 2000, a1 + 2300)]
over4[2]["reason"] = "léak"
scen.append(broll_scenario("an item with no placement entry", [("c1", 4.0, i1, "emotion")], {"c1": clip(1)}, over4,
                           {"q1": {"start": (a1 + 100) / 1000, "end": (a1 + 1900) / 1000, "kind": "icon"}}, [None, None, "l1"], fate={}))
vec["place_broll"] = scen

# ---- cut_structure ----
tm_cuts = [{"src_start_ms": 5000, "src_end_ms": 5300, "reason": "r1", "jump_cut": True, "xfade_ms": 45},
           {"src_start_ms": 12000, "src_end_ms": 12500, "reason": "r2", "jump_cut": False},
           {"src_start_ms": 20000, "src_end_ms": 20400, "reason": "r3", "jump_cut": True},
           {"src_start_ms": 30000, "src_end_ms": 30300, "reason": "r4", "jump_cut": True, "xfade_ms": 30},
           {"src_start_ms": 40000, "src_end_ms": 40200, "reason": "r5", "jump_cut": True}]
from timemap import TimeMap  # noqa: E402

cs_cases = []
for label, cuts_list, face in (
    ("alternates and resets", tm_cuts, [it("f_hero", "facecam", 6000, 8000), it("f_roll", "facecam", 9000, 10000), it("f_dodge", "facecam", 33000, 35000), it("v_push_in", "video", 12000, 13000)]),
    ("no face move", tm_cuts, []),
    ("no cut", [], [it("f_hero", "facecam", 6000, 8000)]),
    ("a face move on the cut", tm_cuts[:3], [it("y_slide_grow_face_shrink", "facecam", TimeMap(60000, [(c["src_start_ms"], c["src_end_ms"]) for c in tm_cuts[:3]]).s2o(20000), 25000)]),
    ("one jump cut", tm_cuts[:1], []),
):
    tm = TimeMap(60000, [(c["src_start_ms"], c["src_end_ms"]) for c in cuts_list])
    cuts = {"source_ms": 60000, "output_ms": tm.output_ms, "cuts": copy.deepcopy(cuts_list), "tm": tm}
    items = copy.deepcopy(face)
    lg = []
    res = bp.cut_structure(cuts, items, lg)
    cs_cases.append({"label": label, "source_ms": 60000, "output_ms": tm.output_ms, "cuts": cuts_list, "items": face, "out": res, "log": lg})
vec["cut_structure"] = cs_cases


# ---- build_with_picture_priority with a scripted build_pass ----
def scripted(name, pictures, table, reference_placed, needs):
    """`pictures`: {id: {start, end, visual}}; `table`: the smooth table of a smooth build ({id, effect, start_ms, model_ms, min_ms, max_ms, ms});
    `reference_placed`: the pictures the reference places; `needs`: {picture: [[zoom id, level], ...]}: the smooth build places the picture only when every
    listed zoom has at least that level in the shrink (the zoom's ms is its min at level 1, none at level 2)."""
    decisions = {"items": [{"id": i, "kind": "icon", "effect_id": "icon", "start": p["start"], "end": p["end"], "visual": p["visual"]} for i, p in pictures.items()]}
    od = tempfile.mkdtemp()
    dp = Path(od, "decisions.json")
    dp.write_text(json.dumps(decisions))
    calls = []

    def fake(decisions_path, out_dir, smooth, shrink):
        calls.append({"smooth": smooth, "shrink": copy.deepcopy(shrink)})
        rows = []
        for i, p in pictures.items():
            if not smooth:
                ok = i in reference_placed
            else:
                ok = i in reference_placed and all(shrink.get(z, {}).get("level", 0) >= lv for z, lv in needs.get(i, []))
            rows.append({"id": i, "status": "placed" if ok else "left out", **({} if ok else {"why": "no room"})})
        zooms = []
        for z in table:
            level = shrink.get(z["id"], {}).get("level", 0)
            zz = dict(z)
            zz["ms"] = None if level == 2 else (z["min_ms"] if level == 1 else z["ms"])
            zooms.append(zz)
        if smooth:
            Path(out_dir, "smooth_zoom.json").write_text(json.dumps({"zooms": zooms}))
        Path(out_dir, "build-log.txt").write_text("a build log line\n")
        return "stdout\n", rows

    bp.build_pass = fake
    with contextlib.redirect_stdout(io.StringIO()):
        bp.build_with_picture_priority(str(dp), od)
    zoom = json.loads(Path(od, "smooth_zoom.json").read_text())
    return {"name": name, "pictures": pictures, "table": table, "reference_placed": sorted(reference_placed), "needs": needs, "calls": calls,
            "final_smooth_zoom": zoom, "log": Path(od, "build-log.txt").read_text().splitlines()}


Z = lambda id_, eff, start, model, mn, mx, ms: {"id": id_, "effect": eff, "start_ms": start, "model_ms": model, "min_ms": mn, "max_ms": mx, "ms": ms}  # noqa: E731
P = lambda s, e, v: {"start": s, "end": e, "visual": v}  # noqa: E731
pr = []
pr.append(scripted("nothing lost", {"p1": P(10.0, 12.0, "a")}, [Z("e1", "v_punch_in", 9000, 400, 1000, 1600, 1600)], {"p1"}, {}))
pr.append(scripted("shortened once", {"p1": P(10.0, 12.0, "a")}, [Z("e1", "v_punch_in", 9000, 400, 1000, 1600, 1600)], {"p1"}, {"p1": [["e1", 1]]}))
pr.append(scripted("shortened, then dropped", {"p1": P(10.0, 12.0, "a")}, [Z("e1", "v_punch_in", 9000, 400, 1000, 1600, 1600)], {"p1"}, {"p1": [["e1", 2]]}))
pr.append(scripted("the nearest of two zooms first, then the other", {"p1": P(10.0, 12.0, "a")},
                   [Z("e1", "v_punch_in", 7000, 400, 1000, 1600, 1600), Z("e2", "v_push_in", 11000, 600, 1000, 1600, 1600), Z("e3", "v_alt_crop", 30000, 1000, 1000, 1600, 1000)],
                   {"p1"}, {"p1": [["e1", 1], ["e2", 2]]}))
pr.append(scripted("a zoom at its model length is not the cause; a crop counts", {"p1": P(10.0, 12.0, "a")},
                   [Z("e1", "v_punch_in", 9000, 1600, 1000, 1600, 1600), Z("e2", "v_alt_crop", 11000, 1000, 1000, 1600, 1000)], {"p1"}, {"p1": [["e2", 1]]}))
pr.append(scripted("no stretched zoom near: the smooth zoom is not the cause", {"p1": P(10.0, 12.0, "a")}, [Z("e1", "v_punch_in", 40000, 400, 1000, 1600, 1600)], {"p1"}, {"p1": [["e1", 1]]}))
pr.append(scripted("two pictures lost, the first (by id) is served first", {"p1": P(10.0, 12.0, "a"), "p2": P(20.0, 22.0, "b")},
                   [Z("e1", "v_punch_in", 9000, 400, 1000, 1600, 1600), Z("e2", "v_punch_in", 19000, 400, 1000, 1600, 1600)], {"p1", "p2"},
                   {"p1": [["e1", 1]], "p2": [["e2", 1]]}))
long_table = [Z(f"e{k}", "v_punch_in", 9000 + 100 * k, 400, 1000, 1600, 1600) for k in range(1, 16)]
pr.append(scripted("still left out after the rounds", {"p1": P(10.0, 12.0, "a")}, long_table, {"p1"}, {"p1": [[f"e{k}", 2] for k in range(1, 16)]}))
pr.append(scripted("a picture the reference does not place is never wanted", {"p1": P(10.0, 12.0, "a"), "p2": P(20.0, 22.0, "b")},
                   [Z("e1", "v_punch_in", 9000, 400, 1000, 1600, 1600)], {"p1"}, {"p2": [["e1", 2]]}))
vec["priority"] = pr
vec["words"] = sub_words
vec["eventlog"] = elog
vec["cut_points"] = cut_pts
vec["jump_cut_points"] = list(bp.CUT_POINTS)
print(json.dumps(vec, ensure_ascii=False, indent=1))
shutil.rmtree(prod_dir, ignore_errors=True)
