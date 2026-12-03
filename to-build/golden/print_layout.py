"""Prints golden vectors for the layout facts the effects call reads (AI edit flow v2, card TS2-09, guide Step 12): the sim's own
`layout.py` (`Layout` with its obstacles, face moves, top band (band_blockers, band_bottom, title_spoken) and `no_picture_windows`, `idle_stretches`, `idle_context`,
`resolve_slices`, `title_words`, `face_move_pose`, `ratio_frames`). Imports the sim; no network, no ffmpeg, under a second. The sim
folder is not edited (no .pyc written, nothing saved).

    python3 -I to-build/golden/print_layout.py run reference > .../v2/layout/__fixtures__/layout-reference.json
    python3 -I to-build/golden/print_layout.py run newest    > .../v2/layout/__fixtures__/layout-newest.json
    python3 -I to-build/golden/print_layout.py pure          > .../v2/layout/__fixtures__/layout-vectors.json

`run <name>`: the run's trimmed event log as the sim reads it (the reference log has no chapters: production gets them in the request,
so this script puts the run's `trimmed/extra.json` chapters into the log and switches the fixture off, exactly like
print_effects_prompt.py; the printed log is what the TS spec feeds), a plan of made-up items (every face move and zoom) and, for both
the empty plan and that plan: obstacles, face top, band blockers, band bottom, marks, `no_picture_windows`, `idle_stretches`.
`pure`: functions that need no recording.
"""
import copy
import importlib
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
prod_dir = None
if mode == "run":
    run, rec = RUNS[sys.argv[2]]
    trimmed = Path(run) / "trimmed"
    log = json.loads((trimmed / "eventlog.json").read_text())
    if not log.get("chapters") and (trimmed / "extra.json").exists():
        log["chapters"] = json.loads((trimmed / "extra.json").read_text())["chapters"]
    prod_dir = tempfile.mkdtemp()
    Path(prod_dir, "eventlog.json").write_text(json.dumps(log))
    shutil.copy(trimmed / "sub.json", prod_dir)
    os.environ["REC"] = rec
    os.environ["TRIM_INPUTS"] = prod_dir
sys.path.insert(0, SIM)
import layout  # noqa: E402

layout.fixture_extra = lambda rec, source=False: {}
CONTRACT = layout.jload(layout.CONTRACT)
ENTRIES = {e["id"]: e for e in CONTRACT["effects"]}


def item(effect, layer, start, end, **params):
    return {"id": f"p-{effect}-{start}", "effect": effect, "layer": layer, "start_ms": start, "end_ms": end, "params": params}


def plan_items(dur):
    """Made-up plan items: every face move, the zooms, a transition, a text (not a face move, not a zoom)."""
    k = dur / 66574
    t = lambda ms: int(ms * k)  # noqa: E731
    return [
        item("f_step_aside", "facecam", t(9900), t(14350), direction="left"),
        item("f_hero", "facecam", t(20000), t(22400)),
        item("f_roll", "facecam", t(30000), t(31200), direction="left"),
        item("f_dodge", "facecam", t(34000), t(35400), to="up", distance=0.2),
        item("y_face_grow_slide_shrink", "facecam", t(40000), t(42000)),
        item("y_slide_grow_face_shrink", "facecam", t(46000), t(48000)),
        item("v_push_in", "video", t(16000), t(18000), scale_to=1.2, cx=0.4, cy=0.3),
        item("v_spotlight", "video", t(24000), t(26000), x=0.2, y=0.1, w=0.5, h=0.3),
        item("v_reframe", "video", t(52000), t(55000), center_x=0.3, center_y=0.4),
        item("tr_zoom_blur", "transition", t(58000), t(58400)),
        item("v_alt_crop", "video", t(60000), t(62000), curve="smooth", center_x=0.6, center_y=0.5),
        item("v_crash_zoom", "video", t(1500), t(3500)),
        item("x_pop", "text", t(4000), t(6000)),
        item("tr_whip", "transition", t(7000), t(7300)),
    ]


def case(rec_name, items):
    lay = layout.Layout(rec_name, plan_items=items)
    dur = lay.dur
    times = sorted({0, 1000, 2500, 5000, 9900, 12000, 16500, 20500, 25000, 30500, 34500, 41000, 47000, 53000, 59000, 61000, dur - 1})
    times = [x for x in times if 0 <= x < dur]
    wins = [(0, 2000), (3000, 5000), (8000, 10500), (10000, 12000), (14000, 16000), (20000, 22000), (30000, 32000), (44000, 46000),
            (dur - 4000, dur - 1000), (dur - 2000, dur)]
    wins = [(a, b) for a, b in wins if 0 <= a < b <= dur]
    lay.cut_points = [4000, 30000]
    return {
        "dur": dur,
        "frames": lay.frames,
        "track": lay.track,
        "slide_ts": lay.slide_ts,
        "titles": lay.titles,
        "title_texts": lay.title_texts,
        "boards": lay.boards,
        "inks": lay.inks,
        "fresh_inks": lay.fresh_inks,
        "drawings": lay.drawings,
        "strokes": lay.strokes,
        "pulses": lay.pulses,
        "n_moves": len(lay.moves),
        "n_zooms": len(lay.zooms),
        "words": len(lay.words),
        "obstacles": [{"t": x, "ratio": r, "res": lay.obstacles(x, r)} for x in times for r in ("9:16", "4:5", "1:1")],
        "face_home": [{"t": x, "ratio": r, "res": lay.face_home(x, r)} for x in times for r in ("9:16", "1:1")],
        "windows": [{"t0": a, "t1": b,
                     "face_top": lay.face_top(a, b),
                     "band_blockers": lay.band_blockers(a, b),
                     "band_blockers_other": lay.band_blockers(a, b, items=[]),
                     "band_bottom": lay.band_bottom(a, b),
                     "band_bottom_4_5": lay.band_bottom(a, b, "4:5"),
                     "marks_between": lay.marks_between(a, b),
                     "title_spoken": lay.title_spoken(a, b)} for a, b in wins],
        "marks": lay.marks(),
        "no_picture_windows": lay.no_picture_windows(),
        "no_picture_windows_items": lay.no_picture_windows(items=[]),
        "no_picture_windows_step": lay.no_picture_windows(step_ms=250, nominal_ms=3000, min_ms=500),
        "idle": {
            "plain": layout.idle_stretches(lay, [], [], 4.0),
            "limit_8": layout.idle_stretches(lay, [], [], 8.0),
            "punch": layout.idle_stretches(lay, [], [20000, 33000], 4.0),
            "items": layout.idle_stretches(lay, lay.plan_items, [], 4.0),
            "items_move_count": layout.idle_stretches(lay, lay.plan_items, [], 4.0, 2.0),
        },
    }


if mode == "run":
    lay0 = layout.Layout(rec)
    items = plan_items(lay0.dur)
    print(json.dumps({
        "run": sys.argv[2],
        "eventlog": log,
        "items": items,
        "empty": case(rec, []),
        "planned": case(rec, items),
    }, ensure_ascii=False, indent=1))
    shutil.rmtree(prod_dir)
else:
    c = (0.5, 0.45, 0.15, 0.08)
    poses = []
    for eid, params in [
        ("f_step_aside", {}), ("f_step_aside", {"direction": "left"}), ("f_step_aside", {"direction": "right", "in_ms": 100, "out_ms": 5000}),
        ("f_dodge", {}), ("f_dodge", {"to": "right", "distance": 0.4}), ("f_dodge", {"to": "up"}), ("f_dodge", {"to": "down", "distance": 0.5}),
        ("f_hero", {}), ("f_hero", {"scale_to": 3, "center_y": 0.3}),
        ("f_roll", {}), ("f_roll", {"direction": "left"}),
        ("y_face_grow_slide_shrink", {}), ("y_face_grow_slide_shrink", {"frame_scale_to": 0.8, "face_scale_to": 2.5}),
        ("y_slide_grow_face_shrink", {}),
    ]:
        it = item(eid, "facecam", 1000, 3000, **params)
        for t in (900, 1000, 1100, 1300, 1700, 2000, 2400, 2800, 2950, 3000, 3100):
            poses.append({"item": it, "t": t, "c": c, "pose": layout.face_move_pose(it, ENTRIES.get(eid), t, c)})
    big = (0.9, 0.9, 0.4, 0.3)
    it = item("f_hero", "facecam", 0, 1000)
    poses.append({"item": it, "t": 500, "c": big, "pose": layout.face_move_pose(it, ENTRIES.get("f_hero"), 500, big)})
    it = item("f_roll", "facecam", 0, 1000)
    poses.append({"item": it, "t": 500, "c": big, "pose": layout.face_move_pose(it, ENTRIES.get("f_roll"), 500, big)})
    zoom_ids = [("tr_zoom_blur", {}), ("tr_focus_in", {}), ("v_crash_zoom", {}), ("v_reframe", {}), ("v_push_in", {}), ("v_punch_in", {}),
                ("v_spotlight", {}), ("v_alt_crop", {}), ("v_alt_crop", {"curve": "smooth"}), ("x_pop", {}), ("f_hero", {}), ("v_pull_out", {})]
    print(json.dumps({
        "poses": poses,
        "is_zoom": [{"effect": e, "params": p, "res": layout.is_zoom({"effect": e, "params": p})} for e, p in zoom_ids],
        "ratio_frames": {"1080x2400": layout.ratio_frames(CONTRACT, 1080, 2400), "1080x1920": layout.ratio_frames(CONTRACT, 1080, 1920),
                         "720x1280": layout.ratio_frames(CONTRACT, 720, 1280), "1920x1080": layout.ratio_frames(CONTRACT, 1920, 1080)},
        "board_height_share": [{"vw": a, "vh": b, "res": layout.board_height_share(a, b)} for a, b in [(1080, 2400), (1080, 1920), (1920, 1080)]],
        "title_words": [{"text": t, "res": layout.title_words(t)} for t in [
            "Nicely edited video", "It's a go, I am 42 ok", "Face-builds trust!", "আমি ভালো আছি", "Ünïcode Straße ǅ x", "", "  ", "ab abc ABCD"]],
        "art_px": [{"bottom": b, "out_h": h, "res": layout.art_px(b, h)} for b in (0.1, 0.25, 0.4, 0.45) for h in (1920, 900)],
        "resolve_slices": [
            {"bottom": 0.3, "face_cap": 0.4, "boxes": bx, "fresh": sorted(fr), "out_h": 1920, "res": layout.resolve_slices(0.3, 0.4, bx, fr, 1920)}
            for bx, fr in [
                ([], set()),
                ([("a", 0.2, 0.28)], set()),
                ([("a", 0.2, 0.4)], set()),
                ([("a", 0.28, 0.4)], set()),
                ([("a", 0.28, 0.4)], {"a"}),
                ([("a", 0.12, 0.4)], {"a"}),
                ([("a", 0.2, 0.4), ("b", 0.1, 0.35)], {"b"}),
                ([("a", 0.2, 0.31), ("b", 0.25, 0.33), ("c", 0.28, 0.36)], set()),
            ]],
    }, ensure_ascii=False, indent=1))
