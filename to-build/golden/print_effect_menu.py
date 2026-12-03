"""Prints golden vectors for the effect registry and menu (AI edit flow v2, card TS2-04): the sim's own functions from run.py
(`collection_rows`, `collection_menu`, `look_groups_text`, `limits`, `still_stretches`, `still_text`) and common.py (`model_text`).
Imports the sim; writes nothing, no network, no ffmpeg, under a second. The sim folder is not edited (no .pyc written).

    python3 -I to-build/golden/print_effect_menu.py > libraries/nestjs-libraries/src/ai-video-edit/v2/registry/__fixtures__/effect-menu-vectors.json
"""
import json
import sys

sys.dont_write_bytecode = True
SIM = "/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/video-editing-plan/partho-simulated-1"
sys.path.insert(0, SIM)
import run  # noqa: E402  (the sim's run.py: its menu functions read the module globals EC_ON and SMOOTH_ZOOM)
from common import EC_DEFAULT_ON, model_text  # noqa: E402

CASES = {
    # the sim's default menu (the 17 ids), the same with smooth zooms off, and one with the owner-eliminated v_reframe added
    "default": (EC_DEFAULT_ON, True),
    "no_smooth_zoom": (EC_DEFAULT_ON, False),
    "with_reframe": (EC_DEFAULT_ON + ("v_reframe",), True),
    "face_and_trans_only": (("f_roll", "f_step_aside", "tr_whip", "tr_push", "tr_zoom_blur"), True),
    "one_look": (("l_rgb_glitch",), True),
    "empty": ((), True),
    # an id the contract has but with no menu fields is left out (b_roll, i_scale_pop), an unknown id too
    "no_menu_fields": (("b_roll", "i_scale_pop", "nope", "f_hero"), True),
}
menus = {}
for name, (ids, smooth) in CASES.items():
    run.EC_ON, run.SMOOTH_ZOOM = ids, smooth
    menus[name] = {
        "ec_effects": list(ids),
        "smooth_zoom": smooth,
        "row_ids": [k for k, _ in run.collection_rows()],
        "menu_seed0": run.collection_menu(0),
        "menu_no_seed": run.collection_menu(),
        "look_groups": run.look_groups_text(),
    }
run.EC_ON, run.SMOOTH_ZOOM = EC_DEFAULT_ON, True

ents = run.entries()
limits = {k: list(run.limits(e)) for k, e in ents.items() if e.get("describe")}
smooth_off = {}
run.SMOOTH_ZOOM = False
smooth_off = {k: list(run.limits(e)) for k, e in ents.items() if e.get("describe")}
run.SMOOTH_ZOOM = True

ACTS = [
    ([], 30.0),
    ([[0.0, 1.0, "x"]], 12.0),
    ([[2.0, 3.0, "x"], [9.5, 10.0, "y"], [10.0, 14.2, "z"]], 31.7),
    ([[5.0, 5.0, "pulse"], [5.0, 9.0, "a"], [20.25, 21.0, "b"]], 45.55),
    ([[0.5, 2.5, "a"], [3.0, 4.0, "b"]], 4.0),
    ([[0.0, 3.3, "a"], [8.3, 9.0, "b"]], 17.0),
    ([[1.15, 1.25, "a"], [30.05, 31.0, "b"]], 100.0),
]
stills = []
for acts, dur in ACTS:
    for limit in (8.0, 6.0, 4.0):
        triples = [tuple(a) for a in acts]
        stills.append({"act": acts, "dur": dur, "limit": limit,
                       "stretches": [list(x) for x in run.still_stretches(triples, dur, limit)],
                       "text": run.still_text(triples, dur, limit)})

TEXTS = ["A quick zoom. With pace set to fast, it is quick.", "Plain text.", "Ends with pace. With pace x", "", "a. With pace b. c. With pace d.", "With pace at the start."]
print(json.dumps({
    "default_on": list(EC_DEFAULT_ON),
    "menus": menus,
    "limits": limits,
    "limits_smooth_zoom_off": smooth_off,
    "content": {k: list(v) for k, v in run.CONTENT.items()},
    "stills": stills,
    "model_text": [[t, model_text(t)] for t in TEXTS] + [[None, model_text(None)]],
}, ensure_ascii=False, indent=1))
