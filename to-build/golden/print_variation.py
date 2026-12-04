"""Prints golden vectors for the variation call (AI edit flow v2, card TS2-11, guide Step 15): the sim's own `run-variation.py`
(`phone_text_options`, `look_words`, `options_for`, `options_text`, `keep_motion_gaps`, `core_items`, `describe`, `group_of`, `build_prompt`,
`_number`, `validate`, `main`'s answer part) as it was run for a proof run (the run's trimmed folder as its inputs, as run-all.py sets them).
Imports the sim; no network, no ffmpeg, under a second. The sim folder is not edited (no .pyc written, nothing saved).

    python3 -I to-build/golden/print_variation.py run reference > .../v2/variation/__fixtures__/variation-reference.json
    python3 -I to-build/golden/print_variation.py run newest    > .../v2/variation/__fixtures__/variation-newest.json
    python3 -I to-build/golden/print_variation.py vectors       > .../v2/variation/__fixtures__/variation-vectors.json

`run <name>`: the core items (with the sim's word timing and keep_motion_gaps), the options of every item, the prompt the sim sends, and
the items after `validate` on the run's saved answer. Asserted equal to the run's own `decisions.json` (items, timing notes, variation
notes, palette, colour names), so the golden is the proof run's own result. The reference run's log has no chapters: the sim read them from the
run's `trimmed/extra.json` (the old fixture); production has none of it (the phone's request carries the chapters). The script runs the core
items a second time as production reads the layout (the chapters put into the event log, the fixture switched off) and asserts the two are
equal, as print_effects_prompt.py does.
`vectors`: `_number`, `validate`, `options_text`, `look_words` of every look, `describe` and `group_of` on made-up input.
"""
import importlib
import json
import os
import re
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
if mode == "run":
    run, rec = RUNS[sys.argv[2]]
    os.environ["REC"] = rec
    os.environ["TRIM_INPUTS"] = run + "/trimmed"
    if (Path(run) / "clef_profile.json").exists():
        os.environ["CLEF_PROFILE"] = run + "/clef_profile.json"
sys.path.insert(0, SIM)
import common  # noqa: E402

rv = importlib.import_module("run-variation")
contract = json.loads(common.CONTRACT.read_text())
reg = {e["id"]: e for e in contract["effects"]}
text_opts = rv.phone_text_options(contract)

# what the phone's request carries as `capabilities.text_styles` / `text_motions` (Capabilities.java, in its own order)
cap = common.CAPABILITIES.read_text()
shipped = rv.java_list(common.TEXT_LOOK_SUPPORT.read_text(), "SHIPPED_LOOKS")
added = re.search(r"looks\.addAll\(Arrays\.asList\((.*?)\)\);", cap, re.S)
capabilities = {"text_styles": shipped + re.findall(r'"([a-z0-9_]+)"', added.group(1) if added else ""),
                "text_motions": rv.java_list(cap, "LEGACY_TEXT_MOTIONS") + rv.java_list(cap, "DEVICE_PASSED_TEXT_MOTIONS")}

if mode == "run":
    import layout  # noqa: E402

    trimmed = Path(run) / "trimmed"
    effects_path, text_path = Path(run) / "output-effects-haiku.txt", Path(run) / "output-textoverlay-haiku.txt"
    saved = json.loads((Path(run) / "decisions.json").read_text())

    notes = []
    core = rv.core_items(effects_path, text_path, notes)
    core_copy = json.loads(json.dumps(core))

    # production's inputs: the chapters in the event log, no fixture
    prod_dir = tempfile.mkdtemp()
    log = json.loads((trimmed / "eventlog.json").read_text())
    if not log.get("chapters") and (trimmed / "extra.json").exists():
        log["chapters"] = json.loads((trimmed / "extra.json").read_text())["chapters"]
    Path(prod_dir, "eventlog.json").write_text(json.dumps(log))
    shutil.copy(trimmed / "sub.json", prod_dir)
    layout.trim_inputs = lambda: Path(prod_dir)
    layout.fixture_extra = lambda rec, source=False: {}
    prod_notes = []
    prod_core = rv.core_items(effects_path, text_path, prod_notes)
    shutil.rmtree(prod_dir)
    assert prod_core == core_copy and prod_notes == notes, "production's inputs do not give the sim's core items"

    items = [i for i in core if i["kind"] != "effect" or i["effect_id"] in reg]
    all_opts = {i["id"]: rv.options_for(i, reg, contract, text_opts) for i in items}
    prompt = rv.build_prompt(items, all_opts, contract, reg)
    answer = (Path(run) / "output-variation-haiku.txt").read_text().rstrip("\n")   # save_answer wrote answer + "\n"
    vnotes = []
    choices = {c.get("id"): c for c in common.answer_json(answer, "choices") if isinstance(c, dict)}
    core_items_json = json.loads(json.dumps(items))
    for i in items:
        c = choices.get(i["id"], {})
        if not c:
            vnotes.append(f"{i['id']}: no choice given, defaults kept")
        i["variation"] = rv.validate(i, all_opts[i["id"]], c, vnotes)
        i["variation_why"] = c.get("why", "")
    # Owner, 2026-12-04 (option A): a text is no longer offered a zone; the proof run's answer still has one, which validate now leaves out
    for it in saved["items"]:
        if it.get("kind") == "text":
            it.get("variation", {}).pop("zone", None)
    assert json.loads(json.dumps(items)) == saved["items"], "the items do not equal the run's decisions.json"
    assert notes == saved["timing_notes"] and vnotes == saved["variation_notes"], "the notes do not equal the run's decisions.json"
    assert contract["palette"]["multi"] == saved["palette"] and rv.COLOR_NAMES == saved["color_names"]

    # keep_motion_gaps on made-up motion effects over this run's own layout (neither run's real items trigger a kept model time): a moved item
    # whose model time breaks a still stretch keeps it, one whose move breaks it does not; every item moved 0.5 s past its model time
    lay, punch = layout.idle_context(rec)
    stretches = layout.idle_stretches(lay, [], punch, layout.IDLE_GAP_MAX_S, move_count_s=2.0)
    assert stretches, "this run has no still stretch for the keep_motion_gaps vectors"
    a0, b0 = stretches[0]
    mid = (a0 + b0) / 2000
    far = 0.2 if a0 > 3000 else b0 / 1000 + 0.5

    def moved(n, model_start, start):
        return {"id": f"e{n}", "kind": "effect", "effect_id": "v_push_in", "start": start, "end": round(start + 1.5, 2), "model_start": model_start,
                "model_end": round(model_start + 1.5, 2), "anchor_word": "w", "anchor_ms": int(start * 1000 + 150)}
    keep_cases = []
    for name, its in {
        "model_time_first": [moved(1, round(mid, 2), far)],
        "model_time_second": [moved(1, far, round(mid, 2))],
        "two_items": [moved(2, round(mid, 2), far), moved(1, round(mid - 1.0, 2), round(far + 0.5, 2))],
        "no_moved_item": [{"id": "e1", "kind": "effect", "effect_id": "v_push_in", "start": round(mid, 2), "end": round(mid + 1.5, 2)}],
        "a_text_and_an_icon": [dict(moved(1, round(mid, 2), far), kind="icon", effect_id="icon"), dict(moved(2, round(mid, 2), far), kind="text", effect_id="x_pop")],
    }.items():
        kept_notes = []
        out = rv.keep_motion_gaps(json.loads(json.dumps(its)), kept_notes)
        keep_cases.append({"name": name, "in": its, "out": out, "notes": kept_notes})
    kept_flags = [("model_time_kept" in i) for c in keep_cases for i in c["out"] if i["kind"] == "effect" and "model_start" in c["in"][0]]
    assert any(kept_flags) and not all(kept_flags), "the keep_motion_gaps vectors do not cover both outcomes"

    print(json.dumps({
        "run": sys.argv[2],
        "keep_cases": keep_cases,
        "chapters": log.get("chapters"),
        "cuts": [{k: c[k] for k in ("src_start_ms", "src_end_ms", "jump_cut") if k in c}
                 for c in json.loads((Path(run) / "cuts.json").read_text())["cuts"]],
        "idle_gap_max_s": layout.IDLE_GAP_MAX_S,
        "capabilities": capabilities,
        "text_options": {"looks": text_opts[0], "entry": text_opts[1], "hold": text_opts[2], "exit": text_opts[3]},
        "timing_notes": notes,
        "core_items": core_items_json,
        "options": [[i["id"], {k: (list(v) if isinstance(v, list) else {"range": list(v)}) for k, v in all_opts[i["id"]].items()}] for i in items],
        "prompt": prompt,
        "items": items,
        "variation_notes": vnotes,
        "palette": contract["palette"]["multi"],
        "color_names": rv.COLOR_NAMES,
    }, ensure_ascii=False, indent=1))
else:
    number_inputs = [1, 1.5, 0, -2, True, False, None, "1.2", " 0.85 ", "+3", "1e2", "1_0", "inf", "nan", "abc", "", "1.2.3", [1], {"a": 1}, "1e999", " \u00a01.5\u3000"]
    nums = [{"value": v, "out": rv._number(v)} for v in number_inputs]
    opts = {"look": ["a", "b"], "n": (0.5, 2), "m": (0.3, 0.7), "z": ["x"]}
    item = {"id": "e1"}
    cases = [
        {},
        {"look": "a", "n": 1, "m": 0.5},
        {"look": "zzz", "n": 3, "m": 0.1},
        {"look": ["a"], "n": "1.5", "m": "oops"},
        {"look": None, "n": True, "m": None, "z": "y"},
        {"n": "  2.5 ", "m": 0.7, "extra": 1},
        {"n": 2, "m": "0.3"},
        {"n": -1, "m": 99},
    ]
    vout = []
    for c in cases:
        n = []
        vout.append({"choice": c, "out": rv.validate(item, opts, c, n), "notes": n})
    options_samples = [{"a": ["x", "y"], "b": (1, 2.5)}, {}, {"size": ["supporting", "key"], "entry_ms": (100, 600)}, {"c": (0.006, 0.02), "d": (0, 0.03)}]
    items = [
        {"id": "t1", "kind": "text", "effect_id": "x_pop", "start": 1.25, "end": 3, "text": "Wow", "reason": "hook"},
        {"id": "e1", "kind": "icon", "effect_id": "icon", "start": 4, "end": 5.5, "visual": "rocket", "reason": "r"},
        {"id": "e2", "kind": "animated_clip", "effect_id": "animated_clip", "start": 7.126, "end": 9, "visual": None, "reason": None},
        {"id": "e3", "kind": "effect", "effect_id": "v_push_in", "start": 10, "end": 12.4, "visual": None, "reason": "push"},
    ]
    print(json.dumps({
        "capabilities": capabilities,
        "text_options": {"looks": text_opts[0], "entry": text_opts[1], "hold": text_opts[2], "exit": text_opts[3]},
        "number": nums,
        "validate": vout,
        "options_text": [{"opts": {k: (list(v) if isinstance(v, list) else {"range": list(v)}) for k, v in o.items()}, "text": rv.options_text(o)} for o in options_samples],
        "look_words": {t["id"]: rv.look_words(t) for t in rv.text_styles(contract).values()},
        "describe": [{"item": i, "text": rv.describe(i), "group": rv.group_of(i)} for i in items],
        "model_text": [{"in": s, "out": common.model_text(s)} for s in ["A move. With pace faster or slower, the speed changes. Next.", "No pace here", "x.  With pace  fast", None]],
    }, ensure_ascii=False, indent=1))
