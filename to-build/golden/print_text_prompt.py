"""Prints golden vectors for the text call (AI edit flow v2, card TS2-08, guide Step 11): the sim's own `run-textovertlay-suggets.py`
(`text_seconds`, `busy_text`, `mood_block`, `INPUT`) as it was run for a proof run (the run's trimmed folder as its inputs, the run's
mapped Clef profile as $CLEF_PROFILE, exactly as run-all.py sets them), and `common.answer_json` on the run's saved answer. Imports the
sim; no network, no ffmpeg, under a second. The sim folder is not edited (no .pyc written, nothing saved).

    python3 -I to-build/golden/print_text_prompt.py run reference > .../v2/text/__fixtures__/text-reference.json
    python3 -I to-build/golden/print_text_prompt.py run newest    > .../v2/text/__fixtures__/text-newest.json
    python3 -I to-build/golden/print_text_prompt.py parse         > .../v2/py/__fixtures__/answer-vectors.json

`run <name>`: the prompt the sim sends (`INPUT.strip()`), its parts, and the overlays the sim reads from the run's saved answer.
`parse`: `answer_json(text, "overlays")` on made-up answers (a fence, text around the JSON, no JSON, a missing key).
"""
import importlib
import json
import os
import sys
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
    os.environ["TRIM_INPUTS"] = run + "/trimmed"             # run-all.py: every later step reads the trimmed timeline
    if (Path(run) / "clef_profile.json").exists():
        os.environ["CLEF_PROFILE"] = run + "/clef_profile.json"   # run-all.py:use_profile
sys.path.insert(0, SIM)
import common  # noqa: E402

text = importlib.import_module("run-textovertlay-suggets")

if mode == "run":
    saved = (Path(run) / "output-textoverlay-haiku.txt").read_text()
    print(json.dumps({
        "run": sys.argv[2],
        "text_seconds": text.TEXT_SECONDS,
        "busy": text.busy_text(),
        "mood_block": text.MOOD_BLOCK,
        "transcript": common.TRANSCRIPT,
        "prompt": text.INPUT.strip(),
        "overlays": common.answer_json(saved, "overlays"),
    }, ensure_ascii=False, indent=1))
else:
    answers = {
        "plain": '{"overlays": [{"start": 0.9, "end": 3.9, "overlay_text": "Wait", "anchor": "so", "why": "hook", "script_reference": "s1 [0-2]: a"}]}',
        "fence": '```json\n{"overlays": [{"start": 1, "end": 2.5, "overlay_text": "Hmm"}]}\n```',
        "text_around": 'Here you go:\n{"overlays": []}\nDone.',
        "two_objects": '{"overlays": []} and {"note": 1}',
        "no_json": "Sorry, I cannot.",
        "missing_key": '{"effects": []}',
        "bad_json": '{"overlays": [}',
        "not_list": '{"overlays": {"a": 1}}',
        "unicode": '{"overlays": [{"start": 2, "end": 4, "overlay_text": "\\u0986\\u099a\\u09cd\\u099b\\u09be", "anchor": "x"}]}',
    }
    out = []
    for name, a in answers.items():
        try:
            out.append({"name": name, "answer": a, "ok": True, "overlays": common.answer_json(a, "overlays")})
        except (ValueError, KeyError) as e:
            out.append({"name": name, "answer": a, "ok": False, "error": type(e).__name__})
    print(json.dumps(out, ensure_ascii=False, indent=1))
