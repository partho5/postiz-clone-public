"""Prints golden vectors for the gates on the plan (AI edit flow v2, card TS2-15, guide Steps 25, 26, D6.12): the sim's own `check-word-sync.py` and
`check-layout.py`. Imports the sim; no network, no ffmpeg, under a second. The sim folder is not edited (no .pyc written).

    python3 -I to-build/golden/print_gates.py run reference > .../v2/gates/__fixtures__/gates-reference.json
    python3 -I to-build/golden/print_gates.py run newest    > .../v2/gates/__fixtures__/gates-newest.json
    python3 -I to-build/golden/print_gates.py vectors       > .../v2/gates/__fixtures__/gates-vectors.json

`run <name>`: the lines (and the exit / fail lists) the sim's two gates print on the proof run's SAVED decisions.json, placement.json and plan.json, in the
production environment (the trimmed event log with its chapters, no old fixture extra.json). The spec reads the run's inputs from the TS2-14 fixture
(`plan/build/__fixtures__/plan-<name>.json`) and compares its own lines with these.
`vectors`: broken plans. Each case is a list of edits (`ops`) to the reference run's decisions / placement / plan, applied by this script and by the spec in
the same way, and what the sim's gates answer for it (the fail lines of `check-layout.py:check`, the lines and the exit of `check-word-sync.py:main`). The
cases are the sim's own selftest cases (`check-layout.py:selftest`) and a few more for word sync.

An op is {"on": "decisions" | "placement" | "plan", "op": "set" | "del" | "add" | "put" | "assets", ...}:
  set / del: "id" (the decision or plan item id; a placement key), "path": [keys], ("value")
  add:       "item" (a plan item or a decision, appended)   put: "key", "value" (a placement entry)   assets: "assets" (appended to plan.assets)
  keep_not_layers (on plan): "layers" (every plan item of these layers is removed)   drop (on placement): "id" (the placement entry is removed)
  keep_not_layers and drop run before the other ops of a case.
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
which = sys.argv[2] if mode == "run" else "reference"
run, rec = RUNS[which]
saved_run = REBUILT[which]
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
import layout  # noqa: E402

layout.fixture_extra = lambda rec, source=False: {}      # production has no old fixture extra.json
sys.argv = ["print_gates.py", "x", "y"]                  # check-layout.py reads its own argv at import
CL = importlib.import_module("check-layout")
WS = importlib.import_module("check-word-sync")

DECISIONS = json.loads((Path(run) / "decisions.json").read_text())
PLACEMENT = json.loads((Path(saved_run) / "placement.json").read_text())
PLAN = json.loads((Path(saved_run) / "plan.json").read_text())


def word_sync(decisions, placement, plan):
    """The sim's check-word-sync main on these three files: (lines, exit code)."""
    d = tempfile.mkdtemp()
    for name, data in (("decisions.json", decisions), ("placement.json", placement), ("plan.json", plan)):
        Path(d, name).write_text(json.dumps(data))
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        code = WS.main(d)
    shutil.rmtree(d, ignore_errors=True)
    return buf.getvalue().split("\n")[:-1], code


def layout_check(plan, placement):
    """The sim's check-layout `check` on this plan: (lines, fail lines)."""
    lines = []
    fails = CL.check(run, rec, plan, placement, say=lines.append)
    return lines, fails


def apply_ops(ops, decisions, placement, plan):
    """Applies the ops in order, in place (the same grammar the spec applies)."""
    for op in ops:
        target = {"decisions": decisions["items"], "plan": plan["items"]}.get(op["on"])
        if op["op"] == "put":
            placement[op["key"]] = copy.deepcopy(op["value"])
        elif op["op"] == "assets":
            plan["assets"] = list(plan.get("assets", [])) + copy.deepcopy(op["assets"])
        elif op["op"] == "add":
            target.append(copy.deepcopy(op["item"]))
        else:
            holder = placement[op["id"]] if op["on"] == "placement" else next(i for i in target if i["id"] == op["id"])
            for key in op["path"][:-1]:
                holder = holder[key]
            if op["op"] == "set":
                holder[op["path"][-1]] = copy.deepcopy(op["value"])
            else:
                holder.pop(op["path"][-1])


if mode == "run":
    ws_lines, ws_code = word_sync(DECISIONS, PLACEMENT, PLAN)
    ly_lines, ly_fails = layout_check(PLAN, PLACEMENT)
    print(json.dumps({"run": which, "word_sync": {"lines": ws_lines, "exit": ws_code}, "layout": {"lines": ly_lines, "fails": ly_fails}},
                     ensure_ascii=False, indent=1))
    shutil.rmtree(prod_dir, ignore_errors=True)
    sys.exit(0)

# ---------------------------------------------------------------- vectors
sys.argv = ["print_gates.py", "x", "y"]
pic = next(i for i in PLAN["items"] if i["effect"] == "i_scale_pop" and isinstance(i["params"].get("band"), dict))
txt = next(i for i in PLAN["items"] if i["effect"] == "x_pop")
placed_of = lambda item: next(k for k, v in PLACEMENT.items() if v.get("kind") and round(v["start"] * 1000) == item["start_ms"])  # noqa: E731
pic_key = placed_of(pic)
lay0 = layout.Layout(rec, plan_items=PLAN["items"], captions=False)
lay0.cut_points = layout.cut_points(run)
other = next((i for i in PLAN["items"] if i["layer"] in ("video", "transition", "text", "icon") and i["effect"] != "b_roll"), None)
face = next((i for i in PLAN["items"] if i["layer"] == "facecam"), None)


def set_(on, id_, path, value):
    return {"on": on, "op": "set", "id": id_, "path": path, "value": value}


def dup(item, key, start, end, ident):
    c = copy.deepcopy(item)
    c["id"], c["start_ms"], c["end_ms"] = ident, start, end
    old = copy.deepcopy(PLACEMENT[pic_key])
    old.update(start=start / 1000, end=end / 1000)
    return [{"on": "plan", "op": "add", "item": c}, {"on": "placement", "op": "put", "key": key, "value": old}]


band = pic["params"]["band"]
hold_a, hold_b = pic["start_ms"] + band["enter_ms"], pic["end_ms"] - band["exit_ms"]
mark = next((m for m in lay0.marks("9:16") if m[0] <= hold_a and hold_b <= m[1] and m[4] - m[3] > 0.05), None)
span = pic["end_ms"] - pic["start_ms"]
broll_item = lambda a, b, asset: {"id": "br", "layer": "video", "effect": "b_roll", "target": "full_frame", "start_ms": a, "end_ms": b,  # noqa: E731
                                  "params": {"asset": asset, "clip_in_ms": 0, "fade_ms": 150}, "reason": "selftest"}
broll_assets = {"on": "plan", "op": "assets", "assets": [{"id": "broll_1", "url": "x", "kind": "video"}, {"id": "broll_missing", "url": "x", "kind": "video"}]}
cases = [
    ("a picture below the face", [{"on": "plan", "op": "del", "id": pic["id"], "path": ["params", "band"]},
                                  set_("plan", pic["id"], ["params", "x"], 0.5), set_("plan", pic["id"], ["params", "y"], 0.85)]),
    ("a band reaching down to the face", [set_("plan", pic["id"], ["params", "band", "bottom"], 0.60)]),
    ("a picture with no band_pic_top", [{"on": "plan", "op": "del", "id": pic["id"], "path": ["params", "band", "pic_top"]}]),
    ("a picture under 180 px", [set_("plan", pic["id"], ["params", "size"], 0.08)]),
    ("two bands 0.5 s apart", dup(pic, "dup", pic["end_ms"] + 500, pic["end_ms"] + 500 + span, "dup")),
    ("four pictures within 60 s", sum((dup(pic, f"dup{n}", pic["start_ms"] + n * (span + 5000), pic["end_ms"] + n * (span + 5000), f"dup{n}")
                                      for n in range(1, 4)), [])),
    ("a picture with no reason", [set_("plan", pic["id"], ["reason"], "")]),
    ("a picture with no geometry", [{"on": "placement", "op": "del", "id": pic_key, "path": ["geometry"]}]),
    ("a text below the face's top", [{"on": "plan", "op": "add", "item": {"id": "hero", "layer": "facecam", "effect": "f_hero", "target": "facecam",
                                                                          "start_ms": txt["start_ms"] - 200, "end_ms": txt["start_ms"] + 3000, "params": {}}}]),
    ("a reframe about the corner", [{"on": "plan", "op": "add", "item": {"id": "rf", "layer": "video", "effect": "v_reframe", "target": "video",
                                                                         "start_ms": 1000, "end_ms": 3000,
                                                                         "params": {"scale_to": 2.0, "center_x": 1.0, "center_y": 0.0}}}]),
    ("a step aside with no drawing", [{"on": "plan", "op": "add", "item": {"id": "sa", "layer": "facecam", "effect": "f_step_aside", "target": "facecam",
                                                                           "start_ms": 100, "end_ms": 900, "params": {}}}]),
    ("a long step aside with no drawing", [{"on": "plan", "op": "add", "item": {"id": "sa", "layer": "facecam", "effect": "f_step_aside", "target": "facecam",
                                                                                "start_ms": 100, "end_ms": 5100, "params": {}}}]),
    ("a b-roll in the first 3 s", [broll_assets, {"on": "plan", "op": "add", "item": broll_item(500, 2700, "broll_1")}]),
    ("a b-roll in the last 5 s", [broll_assets, {"on": "plan", "op": "add", "item": broll_item(lay0.dur - 4000, lay0.dur - 1000, "broll_1")}]),
    ("a b-roll 5 s long", [broll_assets, {"on": "plan", "op": "add", "item": broll_item(20000, 25000, "broll_1")}]),
    ("a b-roll with no clip file", [broll_assets, {"on": "plan", "op": "add", "item": broll_item(20000, 22500, "broll_missing")}]),
    ("a b-roll with no video entry", [{"on": "plan", "op": "add", "item": broll_item(20000, 22500, "broll_1")}]),
]
if mark is not None:
    cases.append(("a band edge in the middle of a mark", [set_("plan", pic["id"], ["params", "band", "bottom"], round((mark[3] + mark[4]) / 2, 4))]))
if other:
    cases.append(("a b-roll over another effect", [broll_assets, {"on": "plan", "op": "add", "item": broll_item(other["start_ms"] - 500, other["start_ms"] + 2000, "broll_1")}]))
if face:
    cases.append(("a b-roll over a face move", [broll_assets, {"on": "plan", "op": "add", "item": broll_item(face["start_ms"] + 200, face["start_ms"] + 2500, "broll_1")}]))
for eff, layer in (("v_push_in", "video"), ("tr_push", "transition"), ("f_hero", "facecam")):
    for at in (890, 1000):
        keep = [{"on": "plan", "op": "keep_not_layers", "layers": ["video", "transition", "facecam"]}]
        cases.append((f"{eff} at {at} ms", keep + [{"on": "plan", "op": "add", "item": {"id": "early", "layer": layer, "effect": eff, "target": layer,
                                                                                         "start_ms": at, "end_ms": at + 2000, "params": {}}}]))

# word sync: broken decisions / placement / plan
ws_items = [d for d in DECISIONS["items"] if d["kind"] in ("text", "icon", "animated_clip") and "anchor_ms" in d and "model_time_kept" not in d]
ws_text = next(d for d in ws_items if d["kind"] == "text" and d["id"] in PLACEMENT and "rule_a_after" not in PLACEMENT[d["id"]] and "moved_off_cut" not in PLACEMENT[d["id"]]
               and "repaired_from" not in PLACEMENT[d["id"]])
ws_cases = [
    ("a decision that starts before its word", [set_("decisions", ws_text["id"], ["start"], round(ws_text["anchor_ms"] / 1000 - 0.8, 3))]),
    ("a decision that starts after its word", [set_("decisions", ws_text["id"], ["start"], round(ws_text["anchor_ms"] / 1000 + 0.5, 3))]),
    ("a final time off its word", [{"on": "placement", "op": "set", "id": ws_text["id"], "path": ["start"], "value": round(ws_text["anchor_ms"] / 1000 + 1.5, 3)}]),
    ("a decision with no anchor", [{"on": "decisions", "op": "del", "id": ws_text["id"], "path": ["anchor_ms"]}]),
    ("a dropped item", [{"on": "placement", "op": "drop", "id": ws_text["id"]}]),
    ("a rule A move that follows no picture", [{"on": "placement", "op": "set", "id": ws_text["id"], "path": ["rule_a_after"], "value": next(d["id"] for d in ws_items if d["kind"] != "text")}]),
    ("a text over a picture", [{"on": "plan", "op": "add", "item": {"id": "x1", "layer": "text", "effect": "x_pop", "start_ms": pic["start_ms"] + 100, "end_ms": pic["start_ms"] + 900,
                                                                     "params": {}}}]),
    ("two texts together", [{"on": "plan", "op": "add", "item": {"id": "x1", "layer": "text", "effect": "x_pop", "start_ms": txt["start_ms"] + 100, "end_ms": txt["start_ms"] + 300,
                                                                   "params": {}}}]),
]


def apply_more(ops, decisions, placement, plan):
    plain, extra = [], []
    for op in ops:
        (extra if op["op"] in ("keep_not_layers", "drop") else plain).append(op)
    for op in extra:
        if op["op"] == "keep_not_layers":
            plan["items"] = [i for i in plan["items"] if i["layer"] not in op["layers"]]
        else:
            placement.pop(op["id"])
    apply_ops(plain, decisions, placement, plan)


def done(ops):
    d, p, pl = copy.deepcopy(DECISIONS), copy.deepcopy(PLACEMENT), copy.deepcopy(PLAN)
    # `keep_not_layers` runs first (the sim's selftest filters the plan before it adds the item)
    apply_more(ops, d, p, pl)
    return d, p, pl


vec = {"layout_cases": [], "word_sync_cases": []}
for name, ops in cases:
    d, p, pl = done(ops)
    lines, fails = layout_check(pl, p)
    vec["layout_cases"].append({"name": name, "ops": ops, "fails": fails, "lines": lines})
for name, ops in ws_cases:
    d, p, pl = done(ops)
    lines, code = word_sync(d, p, pl)
    vec["word_sync_cases"].append({"name": name, "ops": ops, "lines": lines, "exit": code})
print(json.dumps(vec, ensure_ascii=False, indent=1))
shutil.rmtree(prod_dir, ignore_errors=True)
