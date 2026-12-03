"""Prints golden vectors for the effects call (AI edit flow v2, card TS2-09, guide Step 12): the sim's own `run.py` (`effects_prompt`,
`no_picture_windows`, `gate_still_stretches`, `moment_rows`, `mood_section`, `clef_prompt`, `parse_effects`, `merge_effects`, `check`) as it
was run for a proof run (the run's trimmed folder as its inputs, the run's mapped Clef profile as $CLEF_PROFILE, exactly as run-all.py sets
them). Imports the sim; no network, no ffmpeg, under a second. The sim folder is not edited (no .pyc written, nothing saved).

    python3 -I to-build/golden/print_effects_prompt.py run reference > .../v2/effects/__fixtures__/effects-reference.json
    python3 -I to-build/golden/print_effects_prompt.py run newest    > .../v2/effects/__fixtures__/effects-newest.json
    python3 -I to-build/golden/print_effects_prompt.py parse         > .../v2/effects/__fixtures__/effects-vectors.json

`run <name>`: the prompt the sim sends, its parts (NO PICTURE windows, the gate's still stretches, the SPEAKER MOMENTS lines and spans, the
KNOWN MOOD section, the run's cuts with their jump_cut flag: the plan fixture keeps only their times), the Clef prompt, the merge of the run's saved plain and Clef answers (asserted equal to the run's saved merged
answer), and `check` on the saved plain and merged answers.
The reference run's log has no chapters: the sim read them from the run's `trimmed/extra.json` (the old fixture). Production has no such
file (guide D6.7 c): the phone's request carries the chapters. This script prints the layout parts a second time as production reads
them (`*_prod`: the chapters put into the event log, the fixture switched off) and asserts the two are equal, so the golden keeps the
proof run's own prompt and still proves production's inputs make the same prompt.
`parse`: `parse_effects`, `anchor_in_line`, `transcript_line` and `check` on made-up answers.
"""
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
if mode == "run":
    run, rec = RUNS[sys.argv[2]]
    os.environ["REC"] = rec
    os.environ["TRIM_INPUTS"] = run + "/trimmed"
    if (Path(run) / "clef_profile.json").exists():
        os.environ["CLEF_PROFILE"] = run + "/clef_profile.json"
sys.path.insert(0, SIM)
import common  # noqa: E402

effects = importlib.import_module("run")

if mode == "run":
    import layout  # noqa: E402

    trimmed = Path(run) / "trimmed"
    saved_plain = (Path(run) / "output-effects-haiku-plain.txt").read_text()
    saved_clef = (Path(run) / "output-effects-haiku-clef.txt").read_text()
    saved_merged = (Path(run) / "output-effects-haiku.txt").read_text()
    dur = common.video_facts()[0] / 1000
    prompt = effects.effects_prompt(effects.EC_MENU_SEED)
    moments, spans = effects.moment_rows()
    mood = effects.mood_section()
    plain, clef_items = effects.parse_effects(saved_plain), effects.parse_effects(saved_clef)
    merged, mlog, info = effects.merge_effects(plain, clef_items, spans, pictures=bool(mood))
    saved = json.loads(saved_merged)
    assert merged == saved["effects"] and info == saved["clef_merge"], "the merge does not equal the run's saved merged answer"
    no_picture, gate = effects.NO_PICTURE, effects.gate_still_stretches(effects.ACTIVITY, dur)

    # production's inputs: the chapters in the event log, no fixture
    prod_dir = tempfile.mkdtemp()
    log = json.loads((trimmed / "eventlog.json").read_text())
    if not log.get("chapters") and (trimmed / "extra.json").exists():
        log["chapters"] = json.loads((trimmed / "extra.json").read_text())["chapters"]
    Path(prod_dir, "eventlog.json").write_text(json.dumps(log))
    shutil.copy(trimmed / "sub.json", prod_dir)
    layout.TRIM_INPUTS_OVERRIDE = prod_dir
    layout.trim_inputs = lambda: Path(prod_dir)
    layout.fixture_extra = lambda rec, source=False: {}
    no_picture_prod = [(a / 1000, b / 1000) for a, b in layout.Layout(rec).no_picture_windows()]
    lay, punch = layout.idle_context(rec)
    gate_prod = [(a / 1000, b / 1000) for a, b in layout.idle_stretches(lay, [], punch, layout.IDLE_GAP_MAX_S)]
    shutil.rmtree(prod_dir)
    assert no_picture_prod == no_picture and gate_prod == gate, "production's inputs do not give the sim's layout parts"

    # made-up Clef items on the run's own transcript lines: every K7 picture rule (merge_effects, pictures=True)
    tlines = common.TRANSCRIPT.splitlines()
    body = lambda ln: effects.LINE_PREFIX.sub("", ln.strip())  # noqa: E731
    free, t = None, 1.0
    while t < dur - 8 and free is None:
        ok = (not any(x <= t < y for x, y in no_picture) and not any(t < y + 0.01 and x - 0.01 < t + 1.5 for x, y, _ in effects.ACTIVITY)
              and not any(abs(e["start"] - t) < 1.2 for e in plain if isinstance(e.get("start"), (int, float))))
        if ok:
            free = t
        t += 0.5
    assert free is not None, "no free place for a made-up picture"
    line = tlines[len(tlines) // 2]
    words = body(line).split()
    pic = lambda start, end, **kw: {"script_reference": line, "effect_id": "icon", "anchor": words[1], "start": start, "end": end,  # noqa: E731
                                    "visual": "plain words", "reason": "r", **kw}
    synthetic = [
        pic(free, free + 1.2),
        {**pic(free + 6, free + 8), "effect_id": "animated_clip"},
        pic(free + 7.5, free + 8.5, anchor=words[0]),
        pic(free + 12, free + 13, script_reference="no such line"),
        pic(free + 14, free + 15, anchor="zzzz"),
        pic(free + 16, free + 17, visual=None),
        pic(free + 18, free + 21.5),
        pic(free + 24, free + 27.5, anchor=words[0]),
        pic(no_picture[-2][0] + 0.5, no_picture[-2][0] + 1.5),
        pic(free - 0.5 if free > 1.5 else 0.2, 1.6, anchor=words[0]),
        {**pic(free + 30, free + 31), "effect_id": "tr_whip"},
        {"effect_id": "not_an_effect", "start": 3, "end": 4},
        {"effect_id": "v_push_in", "start": "x", "end": 4},
    ]
    syn = {}
    for flag in (True, False):
        m2, l2, i2 = effects.merge_effects(plain, synthetic, spans, pictures=flag)
        syn["pictures" if flag else "no_pictures"] = {"merged": m2, "log": l2, "info": i2}

    print(json.dumps({
        "run": sys.argv[2],
        "synthetic_clef": synthetic,
        "synthetic_merge": syn,
        "chapters": log.get("chapters"),
        "cuts": [{k: c[k] for k in ("src_start_ms", "src_end_ms", "jump_cut") if k in c}
                 for c in json.loads((Path(run) / "cuts.json").read_text())["cuts"]],
        "idle_gap_max_s": layout.IDLE_GAP_MAX_S,
        "duration_s": dur,
        "prompt": prompt,
        "no_picture": no_picture,
        "gate_stretches": gate,
        "moments": moments,
        "spans": spans,
        "mood": mood,
        "clef_prompt": effects.clef_prompt(prompt, moments, mood, effects.EC_ACTIVITY_HEAD),
        "plain": plain,
        "clef": clef_items,
        "merged": merged,
        "merge_log": mlog,
        "merge_info": info,
        "check_plain": effects.check(saved_plain),
        "check_merged": effects.check(saved_merged),
    }, ensure_ascii=False, indent=1))
else:
    answers = {
        "plain": '{"effects": [{"effect_id": "v_push_in", "start": 5, "end": 7}]}',
        "fence": '```json\n{"effects": []}\n```',
        "text_around": 'Here:\n{"effects": [{"effect_id": "icon", "start": 2.0, "end": 3.0, "visual": "x"}]}\nBye.',
        "no_json": "Sorry",
        "missing_key": '{"overlays": []}',
        "bad_json": '{"effects": [}',
        "not_list": '{"effects": {"a": 1}}',
        "item_not_dict": '{"effects": ["a"]}',
    }
    out = [{"name": n, "answer": a, "parsed": effects.parse_effects(a)} for n, a in answers.items()]
    lines = ["s1 [0-4.5]: A nicely edited video.", "s2 [4.5-9]: But if you show your face!"]
    effects.TRANSCRIPT = "\n".join(lines)
    refs = ["A nicely edited video.", "s1 [0-4.5]: A nicely edited video.", " But  if you show your face! ", "nothing", None, ""]
    anchors = [("nicely edited", "A nicely edited video."), ("Edited", "A nicely edited video."), ("video nicely", "A nicely edited video."),
               ("", "x"), (None, "x"), ("face", "But if you show your face!")]
    print(json.dumps({
        "parse": out,
        "transcript_line": [{"ref": r, "line": effects.transcript_line(r)} for r in refs],
        "anchor_in_line": [{"anchor": a, "line": ln, "ok": effects.anchor_in_line(a, ln)} for a, ln in anchors],
    }, ensure_ascii=False, indent=1))
