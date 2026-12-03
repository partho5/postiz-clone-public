"""Prints golden vectors for build-plan part 1 (AI edit flow v2, card TS2-12, guide Steps 16, 18, 21, 22): the sim's own `build-plan.py`
(`main` up to the B-roll placement, `enforce`, `clear_entrances`, `smooth_length`, `place_texts`, `entrance_on_cut`, `first_second_guard`,
`vary_zoom_blurs`, `vary_alternating`, `vary_pace`) run on a proof run's own decisions, the run's trimmed folder as its inputs. Imports the sim; no
network, no ffmpeg, under a second. The sim folder is not edited (no .pyc written, nothing saved; the build writes into a temporary folder).

    python3 -I to-build/golden/print_build.py run reference > .../v2/plan/build/__fixtures__/build-reference.json
    python3 -I to-build/golden/print_build.py run newest    > .../v2/plan/build/__fixtures__/build-newest.json
    python3 -I to-build/golden/print_build.py vectors       > .../v2/plan/build/__fixtures__/build-vectors.json

`run <name>`: `main` of the sim with two print hooks and nothing else changed: `asset_for` answers "no asset" (no picture reaches the screen: pictures
are TS2-13) and `place_broll` (the step after the late guards) captures the build's state and stops the run (B-roll and the finish are TS2-14). The
state is the plan items (before the sort and the ids), the placement table, each item's owner (the decision id of step 1), the log, the left-out
pictures' fate, the smooth-zoom table and the first-second guard's notes. Four variants of the same decisions: `default` (every switch on, as
production), `smooth_off` (SMOOTH_ZOOM 0: the picture-priority reference pass of TS2-14), `shrunk` (SMOOTH_ZOOM_SHRINK: one zoom shortened, one
dropped, the picture-priority passes of TS2-14) and `plain` (EFFECT_VARIATIONS, NONLINEAR_PACE, FIRST_SECOND_GUARD all 0). The reference run's log
has no chapters: the sim read them from the run's `trimmed/extra.json` (the old fixture); production has none of it (the phone's request carries the
chapters), so this script puts them into the event log and switches the fixture off, as print_layout.py does. The sim's `stress:` log line (Clef K3,
not ported) is dropped from the printed log; the run has no clef_stress.json in the build folder, so none is printed anyway.
`vectors`: the same functions on made-up input in the reference run's environment (its words, activity and cuts).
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
REG = {e["id"]: e for e in json.loads(common.CONTRACT.read_text())["effects"]}


class Stop(Exception):
    pass


def clean(log):
    return [x for x in log if not x.startswith("stress:")]


def run_variant(decisions_path, out_dir, smooth=True, shrink=None, plain=False):
    """One `main` up to place_broll. Returns the captured state."""
    bp.SMOOTH_ZOOM = smooth
    bp.SHRINK = shrink or {}
    bp.EFFECT_VARIATIONS = bp.NONLINEAR_PACE = bp.FIRST_SECOND_GUARD = not plain
    bp.FATE.clear()
    bp.SMOOTH_TABLE.clear()
    bp.CUT_POINTS[:] = []
    box = {}
    real_guard = bp.first_second_guard

    def guard(items, reg, notes):
        real_guard(items, reg, notes)
        box["notes"] = notes

    def capture(items, assets, lay, reg, placement, owner, log, out_dir_):
        box["state"] = {
            "items": copy.deepcopy(items),
            "assets": copy.deepcopy(assets),
            "placement": copy.deepcopy(placement),
            "owner": [owner.get(id(it)) for it in items],
            "log": clean(log),
            "fate": copy.deepcopy(bp.FATE),
            "smooth_table": copy.deepcopy(bp.SMOOTH_TABLE),
            "first_notes": [[None if it is None else items.index(it), text] for it, text in box["notes"]],
        }
        raise Stop()

    bp.asset_for = lambda e, cache, log: None
    bp.first_second_guard = guard
    bp.place_broll = capture
    try:
        with contextlib.redirect_stdout(io.StringIO()):
            bp.main(decisions_path, out_dir)
    except Stop:
        pass
    finally:
        bp.first_second_guard = real_guard
    return box["state"]


def build_dir():
    out = tempfile.mkdtemp()
    shutil.copy(Path(run) / "cuts.json", out)
    return out


if mode == "run":
    decisions_path = str(Path(run) / "decisions.json")
    decisions = json.loads(Path(decisions_path).read_text())
    out = build_dir()
    default = run_variant(decisions_path, out)
    jump_cuts = list(bp.CUT_POINTS)
    all_cuts = layout.cut_points(out)
    smooth_ids = [r["id"] for r in default["smooth_table"] if r.get("ms")]
    shrink = {}
    if smooth_ids:
        shrink[smooth_ids[0]] = {"level": 1, "why": "picture e17 (bullseye target) had no room"}
    if len(smooth_ids) > 1:
        shrink[smooth_ids[1]] = {"level": 2, "why": "picture e17 (bullseye target) had no room"}
    variants = {
        "default": default,
        "smooth_off": run_variant(decisions_path, out, smooth=False),
        "shrunk": run_variant(decisions_path, out, shrink=shrink),
        "plain": run_variant(decisions_path, out, plain=True),
    }
    print(json.dumps({
        "run": sys.argv[2],
        "decisions": decisions,
        "eventlog": elog,
        "words": sub_words,
        "jump_cut_points": jump_cuts,
        "cut_points": all_cuts,
        "shrink": shrink,
        "variants": variants,
    }, ensure_ascii=False, indent=1))
else:
    out = build_dir()
    bp.load_cuts(out)
    cp = list(bp.CUT_POINTS)
    log_of = lambda: []  # noqa: E731
    acts = common.activity()
    cut_s = cp[0] / 1000
    ec_on = list(bp.EC_ON)
    dur_s = common.video_facts()[0] / 1000

    def d(id_, kind, eid, start, end, **extra):
        return {"id": id_, "kind": kind, "effect_id": eid, "start": start, "end": end, **extra}

    # ---- enforce ----
    enforce_in = [
        d("e1", "effect", "no_such_effect", 5.0, 5.5),
        d("e2", "effect", "v_reframe", 6.0, 8.0),
        d("e3", "effect", "v_spotlight", 47.62, 52.4),
        d("e4", "effect", "f_step_aside", 9.9, 14.35),
        d("e5", "effect", "f_hero", round(cut_s - 0.1, 2), round(cut_s + 2.9, 2), model_start=round(cut_s + 1.0, 2), model_end=round(cut_s + 4.0, 2),
          anchor_word="x", anchor_ms=round(cut_s * 1000)),
        d("e6", "effect", "f_roll", round(cut_s - 0.1, 2), round(cut_s + 0.9, 2)),
        d("e7", "icon", "icon", 10.0, 11.0, visual="a"),
        d("e8", "icon", "icon", 31.0, 32.0, visual="b"),
        d("e9", "icon", "icon", 32.5, 33.5, visual="c"),
        d("e10", "icon", "icon", 55.0, 56.0, visual="d"),
        d("e11", "icon", "icon", 58.0, 59.0, visual="e"),
        d("e12", "icon", "icon", 62.0, 63.0, visual="f"),
        d("e13", "effect", "tr_whip", -0.5, -0.3),
        d("e14", "effect", "tr_whip", dur_s - 0.1, dur_s + 0.5),
        d("e15", "effect", "tr_flash_cut", 3.0, 3.2),
    ]
    fate = {}
    lg = []
    cases = []
    for ecs in (ec_on, ec_on + ["v_reframe"]):
        items = copy.deepcopy(enforce_in)
        bp.FATE.clear()
        bp.EC_ON = tuple(ecs)
        lg = []
        kept = bp.enforce(items, REG, lg, dur_s)
        cases.append({"ec_on": ecs, "in": enforce_in, "out_items": items, "kept": [k["id"] for k in kept], "log": lg, "fate": copy.deepcopy(bp.FATE)})
    bp.EC_ON = tuple(ec_on)
    # ---- clear_entrances ----
    ce_items = []
    for k, w in enumerate(sub_words):
        near = [c for c in cp if abs(c - w["startMs"]) < 900]
        if near and len(ce_items) < 6:
            ce_items.append(d(f"c{k}", "text" if k % 2 else "icon", "x_pop" if k % 2 else "icon", round(w["startMs"] / 1000 - 0.15, 2),
                              round(w["startMs"] / 1000 + 1.85, 2), text="t", visual="v", anchor_word=w["text"], anchor_ms=w["startMs"]))
    ce_items.append(d("cnone", "effect", "tr_whip", 1.0, 1.2))
    ce_in = copy.deepcopy(ce_items)
    ce_log = []
    bp.FATE.clear()
    bp.clear_entrances(ce_items, ce_log)
    clear_case = {"in": ce_in, "out": ce_items, "log": ce_log, "fate": copy.deepcopy(bp.FATE)}
    # ---- place_texts ----
    texts_in = [
        d("t1", "text", "x_pop", 2.0, 4.0, text="a"),
        d("t2", "text", "x_pop", 5.0, 7.0, text="b"),
        d("t3", "text", "x_pop", 9.8, 11.8, text="c"),
        d("t4", "text", "x_pop", 15.0, 17.0, text="d"),
        d("t5", "text", "x_pop", 15.5, 17.5, text="e"),
        d("t6", "text", "x_pop", 20.0, 22.0, text="f"),
        d("t7", "text", "x_pop", 25.0, 27.0, text="g"),
        d("t8", "text", "x_pop", 29.0, 31.0, text="h"),
        d("t9", "text", "x_pop", dur_s - 1.0, dur_s + 1.0, text="i"),
    ]
    pics_in = [d("p1", "icon", "icon", 5.5, 7.5), d("p2", "icon", "icon", 15.0, 16.0), d("p3", "icon", "icon", 22.0, 23.0), d("p4", "icon", "icon", 24.5, 25.5),
               d("p5", "icon", "icon", 26.5, 27.5), d("p6", "icon", "icon", 28.0, 30.0)]
    place_cases = []
    for textmax in (2.0, 3.0):
        t_in = copy.deepcopy(texts_in)
        pl = []
        out = bp.place_texts(t_in, copy.deepcopy(pics_in), textmax, pl, dur_s)
        place_cases.append({"text_max": textmax, "in": texts_in, "pictures": pics_in, "out": out, "all": t_in, "log": pl})
    # ---- smooth_length ----
    smooth_cases = []
    effs = [d("s1", "effect", "v_push_in", 10.0, 10.4), d("s2", "effect", "tr_whip", 11.5, 11.7), d("s3", "effect", "v_punch_in", 20.0, 20.4),
            d("s4", "effect", "v_alt_crop", 30.0, 32.0), d("s5", "effect", "v_spotlight", dur_s - 1.0, dur_s - 0.8), d("s6", "effect", "f_hero", 40.0, 43.0),
            d("s7", "effect", "v_push_in", 40.5, 41.0)]
    for shrink in ({}, {"s3": {"level": 1, "why": "w"}, "s4": {"level": 2, "why": "w2"}, "s1": {"level": 1, "why": "w3"}}):
        bp.SHRINK = shrink
        bp.SMOOTH_TABLE.clear()
        sl = []
        res = []
        for e in effs:
            span = REG[e["effect_id"]].get("smooth_duration_ms")
            res.append(bp.smooth_length(e, effs, int(dur_s * 1000), span, sl) if span else "no span")
        smooth_cases.append({"shrink": shrink, "in": effs, "duration_ms": int(dur_s * 1000), "out": res, "log": sl, "table": copy.deepcopy(bp.SMOOTH_TABLE)})
    bp.SHRINK = {}

    # ---- plan-item functions ----
    def it(effect, layer, start, end, **params):
        e = REG.get(effect, {})
        return {"id": "", "layer": layer, "effect": effect, "target": e.get("target", ""), "start_ms": start, "end_ms": end, "params": params}

    # ---- first_second_guard ----
    fsg_in = [it("tr_whip", "transition", 0, 200), it("v_push_in", "video", 300, 2300), it("f_roll", "facecam", 400, 1400), it("tr_dip_color", "transition", 900, 1300),
              it("x_pop", "text", 100, 900), it("tr_flash_cut", "transition", 700, 800), it("l_light_leak", "video", 500, 1100), it("f_hero", "facecam", 950, 3950)]
    fsg_cases = []
    for sw in (True, False):
        items = copy.deepcopy(fsg_in)
        notes = []
        bp.FIRST_SECOND_GUARD = sw
        bp.first_second_guard(items, REG, notes)
        fsg_cases.append({"switch": sw, "in": fsg_in, "out": items, "notes": [[None if x is None else items.index(x), t] for x, t in notes]})
    # a facecam item starting inside the guard of a cut at 1000 ms
    bp.CUT_POINTS[:] = [1000]
    items = [it("f_roll", "facecam", 400, 2400)]
    notes = []
    bp.FIRST_SECOND_GUARD = True
    bp.first_second_guard(items, REG, notes)
    fsg_cases.append({"switch": True, "cut_points": [1000], "in": [it("f_roll", "facecam", 400, 2400)], "out": items,
                      "notes": [[None if x is None else items.index(x), t] for x, t in notes]})
    bp.CUT_POINTS[:] = cp
    bp.FIRST_SECOND_GUARD = True

    # ---- entrance_on_cut ----
    eoc_in = [it("x_pop", "text", cp[0] + 100, cp[0] + 2100, ), it("i_scale_pop", "icon", cp[0] - 100, cp[0] + 1500), it("x_pop", "text", 8000, 10000),
              it("tr_whip", "transition", cp[0], cp[0] + 200)]
    eoc_in[0]["reason"] = "r" * 60
    eoc_plc = {"a": {"kind": "text", "start": (cp[0] + 100) / 1000}, "b": {"start": (cp[0] + 100) / 1000}, "c": {"kind": "text", "start": 8.0}}
    eoc_items = copy.deepcopy(eoc_in)
    plc = copy.deepcopy(eoc_plc)
    el = []
    flags = [bp.entrance_on_cut(i, plc, el) for i in eoc_items]
    eoc_case = {"in": eoc_in, "placement": eoc_plc, "flags": flags, "placement_after": plc, "log": el}

    # ---- vary_zoom_blurs / vary_alternating / vary_pace ----
    var_in = [it("tr_zoom_blur", "transition", 5000, 5400), it("tr_zoom_blur", "transition", 15000, 15400, arrive_from=0.5), it("tr_zoom_blur", "transition", 9000, 9400),
              it("l_light_leak", "video", 20000, 20500), it("l_light_leak", "video", 10000, 10500, edge="top"), it("l_light_leak", "video", 30000, 30500),
              it("tr_push", "transition", 12000, 12350), it("f_step_aside", "facecam", 13000, 15000, direction="down"),
              it("tr_dip_color", "transition", 25000, 25400), it("tr_dip_color", "transition", 25500, 25800), it("tr_dip_color", "transition", 40000, 40100),
              it("tr_dip_color", "transition", 40150, 40500), it("tr_dip_color", "transition", 0, 300), it("tr_dip_color", "transition", dur_s * 1000 - 100, dur_s * 1000 + 100)]
    var_in[-1]["start_ms"] = int(dur_s * 1000) - 100
    var_in[-1]["end_ms"] = int(dur_s * 1000)
    var_cases = []
    for sw in (True, False):
        items = copy.deepcopy(var_in)
        vl = []
        bp.EFFECT_VARIATIONS = bp.NONLINEAR_PACE = sw
        bp.vary_zoom_blurs(items, vl)
        bp.vary_alternating(items, vl, layout.Layout(rec, plan_items=items, captions=False))
        bp.vary_pace(items, REG, vl, int(dur_s * 1000))
        var_cases.append({"switch": sw, "in": var_in, "out": items, "log": vl, "duration_ms": int(dur_s * 1000)})
    bp.EFFECT_VARIATIONS = bp.NONLINEAR_PACE = True
    # v_reframe through a real layout: centre on the face (both sides fine), and a stub that forces the side and the drop
    rf_in = [it("v_reframe", "video", 20000 + 5000 * k, 22000 + 5000 * k, scale_to=s, center_y=0.5) for k, s in enumerate((1.12, 1.25, 1.18, 1.25, 1.12, 1.18))]
    rf = copy.deepcopy(rf_in)
    rl = []
    bp.vary_alternating(rf, rl, layout.Layout(rec, plan_items=rf, captions=False))
    reframe_case = {"in": rf_in, "out": rf, "log": rl}

    # v_reframe's side through the real layout: reframe_cutoffs / reframe_side at moments with the face and a title on screen, centres that cut and centres that do not
    cut_cases = []
    for start in (3000, 12000, 30000, 50000, 60000):
        for scale, cx in ((1.25, 0.35), (1.25, 0.1), (1.25, 0.9), (1.12, 0.5), (1.18, 0.4)):
            item = it("v_reframe", "video", start, start + 2000, scale_to=scale, center_x=cx, center_y=0.5)
            lay = layout.Layout(rec, plan_items=[item], captions=False)
            cut_cases.append({"item": item, "cutoffs": lay.reframe_cutoffs(item), "side": lay.reframe_side(item, [0.4, 0.6], 0.4),
                              "side_rev": lay.reframe_side(item, [0.4, 0.6], 0.6)})

    print(json.dumps({
        "reframe_cutoffs": cut_cases,
        "jump_cut_points": list(cp),
        "enforce": cases,
        "clear_entrances": clear_case,
        "place_texts": place_cases,
        "smooth_length": smooth_cases,
        "first_second_guard": fsg_cases,
        "entrance_on_cut": eoc_case,
        "variations": var_cases,
        "reframe": reframe_case,
    }, ensure_ascii=False, indent=1))
shutil.rmtree(prod_dir, ignore_errors=True)
