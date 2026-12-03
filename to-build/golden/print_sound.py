"""Prints golden vectors for the sound step (AI edit flow v2, card TS2-16, guide Steps 29-31, D6.11): the sim's own `sound.py` and `sound_library.py`
as they pick for a proof run (the run's saved model answers, the run's own seed, its trimmed inputs and Clef profile, exactly as `sound.py --remix` reads them).
Imports the sim; no network, no ffmpeg (the phone's opening measure is replaced by the facts the run shows), under a second. The sim folder is not edited.

    python3 -I to-build/golden/print_sound.py run reference > .../v2/sound/__fixtures__/sound-reference.json
    python3 -I to-build/golden/print_sound.py run newest    > .../v2/sound/__fixtures__/sound-newest.json
    python3 -I to-build/golden/print_sound.py library       > .../v2/sound/__fixtures__/sound-library.json
    python3 -I to-build/golden/print_sound.py vectors       > .../v2/sound/__fixtures__/sound-vectors.json

`run <name>`: the closed lists, the two prompts, the visuals, the moments kept and left out, the effect rows, the music candidates in the order the phone
checks them, and the run's `sounds.json` (the expected numbers). The script asserts that the sim run today equals the run's saved sounds.json (the effect
rows, the music row, the notes, the left-out moments, the Clef exclusions), so the fixture is "saved answers + seed -> the run's sounds.json".
The phone's `music-openings` are what the run shows: a candidate before the picked one opened more than 3 dB under its body (9.9 dB here), the picked one
opened within the limit at the start the run kept.
`vectors`: the picks for other seeds (the effect picks of the reference run's moments, the music order with every opening failing and with the third one passing,
with the Clef tags on and off), and `start_point`, `steadiness` and `music_segments` of every sixth music track for two lengths.
`library`: for every kept effect, what `talk_fit` and `human_voice` say, and the pool sizes and the closed lists (the library's own checks).
"""
import importlib
import json
import os
import random
import sys
import zlib
from pathlib import Path

sys.dont_write_bytecode = True
SIM = "/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/video-editing-plan/partho-simulated-1"
RUNS = {
    "reference": SIM + "/runs/20261202-225917-10-34-01-PM-2026-11-27-Face-haiku",
    "newest": SIM + "/runs/20261202-231411-01-48-48-PM-2026-12-02-Face-haiku",
}
mode = sys.argv[1]
sys.path.insert(0, SIM)


def dump(value):
    print(json.dumps(value, ensure_ascii=False, indent=1))


if mode == "library":
    import sound_library as sl
    lib = sl.load()
    sfx_m = json.loads(sl.SFX_MANIFEST.read_text())
    items = [i for i in sfx_m["items"] if i.get("review", {}).get("status") != "drop"]
    dump({
        "pool": {"sfx": len(lib["sfx"]), "music": len(lib["music"]), "ambience": len(lib["ambience"]), "dropped": sorted(lib["dropped"])},
        "closed_lists": sl.closed_lists(lib),
        "talk_fit": {i["id"]: sl.talk_fit(i) for i in items},
        "human_voice": {i["id"]: i["human_voice"] for i in lib["sfx"]},
    })
    raise SystemExit(0)

run = RUNS[sys.argv[2] if mode == "run" else "reference"]
sys.argv = ["sound.py", run]                      # sound.py reads the run folder from its argv at import
import sound  # noqa: E402

RUN = Path(run)
if mode == "vectors":
    lib = sound.sound_library.load()
    lists = sound.sound_library.closed_lists(lib)
    saved = json.loads((RUN / "sounds.json").read_text())
    words = sound.common.subtitle_words()
    spans = sound.speech_spans(words)
    duration = saved["mix"]["duration_s"]
    vis = sound.visuals(json.loads((RUN / "plan.json").read_text()))
    vis_by_id = {v["id"]: v for v in vis}
    raw = sound.common.answer_json((RUN / "output-sound-moments.txt").read_text(), "moments")
    ans = sound.common.answer_json((RUN / "output-sound-music.txt").read_text(), "music")
    real_tags, real_off = sound.TAGS, sound.CLEF_OFF
    out = {"effects": [], "music": [], "tracks": []}
    for clef_on in (True, False):
        sound.TAGS, sound.CLEF_OFF = (real_tags, real_off) if clef_on else ({}, set())
        for seed in (0, 1, 2, 99999):
            sound.CLEF_LOG["sfx"], sound.CLEF_LOG["music"] = [], []
            notes = []
            moments, dropped, _ = sound.place_moments(raw, words, vis, lists["sfx"], duration, notes)
            for m in moments:
                if m.get("visual_id"):
                    m["visual_effect"] = vis_by_id[m["visual_id"]]["effect"]
            placed = sound.pick_effects(moments, lib, spans, duration, random.Random(seed), dropped, notes)
            out["effects"].append({"clef": clef_on, "seed": seed, "notes": notes, "dropped": [d["reason_left_out"] for d in dropped],
                                   "placed": [{"file_id": p["f"]["id"], "start": p["start"], "play": p["play"], "cut": p["cut"], "level": p["level"],
                                               "over_speech": p["over_speech"]} for p in placed], "clef_log": sound.CLEF_LOG["sfx"]})
        for seed in (0, 1, 7, 12345, 99999):
            for pass_at in (None, 2):                 # no opening within the limit, or the third candidate's
                calls, notes = [], []
                sound.CLEF_LOG["music"] = []

                def opening(f, seconds, start, calls=calls, pass_at=pass_at):
                    k = len(calls)
                    calls.append({"file_id": f["id"], "start_s": start})
                    return (round(start + ((f.get("beat_ms") or 0) / 1000 or 1.0) / 4, 3), 0.5) if k == pass_at else (start, round(9.0 - k * 0.7, 1))
                sound.opening_start = opening
                f, reason, vocals = sound.pick_music(ans, lib, duration, random.Random(seed + 1), None, notes)
                out["music"].append({"clef": clef_on, "seed": seed, "pass_at": pass_at, "calls": calls, "picked": f["id"], "notes": notes,
                                     "reason": reason, "vocals_check": vocals, "clef_log": sound.CLEF_LOG["music"]})
    for f in lib["music"][::6]:
        for secs in (30.0, 66.64127):
            sp = sound.start_point(f, secs)
            segs, xf = sound.music_segments(f, secs, sp)
            out["tracks"].append({"id": f["id"], "seconds": secs, "start_point": sp, "steadiness": list(sound.steadiness(f, secs, sp)),
                                  "segments": [list(x) for x in segs], "crossfade_s": xf})
    dump(out)
    raise SystemExit(0)
saved = json.loads((RUN / "sounds.json").read_text())
seed = saved["seed"]
assert seed == zlib.crc32(RUN.name.encode()) % 100000, "the saved seed is the run folder's crc32"
rng_fx, rng_mu = random.Random(seed), random.Random(seed + 1)
lib = sound.sound_library.load()
lists = sound.sound_library.closed_lists(lib)
words = sound.common.subtitle_words()
spans = sound.speech_spans(words)
duration = saved["mix"]["duration_s"]
voice_lufs = saved["mix"]["voice_lufs"]
plan = json.loads((RUN / "plan.json").read_text())
vis = sound.visuals(plan)
vis_by_id = {v["id"]: v for v in vis}
cap = max(1, int(duration // sound.SECONDS_PER_EFFECT))
prompts = {"moments": sound.moments_prompt(vis, lists["sfx"], cap), "music": sound.music_prompt(lists["music"])}
answers = {n: (RUN / f"output-sound-{n}.txt").read_text() for n in prompts}
notes, dropped = [], []
raw = sound.common.answer_json(answers["moments"], "moments")
moments, dropped, cap = sound.place_moments(raw, words, vis, lists["sfx"], duration, notes)
for m in moments:
    if m.get("visual_id"):
        m["visual_effect"] = vis_by_id[m["visual_id"]]["effect"]
moments_kept = json.loads(json.dumps(moments))
placed = sound.pick_effects(moments, lib, spans, duration, rng_fx, dropped, notes)
effects = []
for p in placed:                                    # sound.py:main
    f, m = p["f"], p["m"]
    target = voice_lufs - sound.SFX_UNDER_VOICE_DB[p["level"]] - (sound.SFX_SPEECH_DUCK_DB if p["over_speech"] else 0)
    fo = sound.CUT_FADE_S if p["cut"] else max(0.03, f["fade_out_ms"] / 1000)
    effects.append({
        "time_s": round(m["hit"], 2), "word": m["word"], "on": m["on"],
        "visual": m.get("visual_what"), "visual_id": m.get("visual_id"), "what": f["title"], "file_id": f["id"], "heard_by_owner": bool(f["review"].get("heard")),
        "moment": m["moment"], "mood": m["mood"], "intensity": p["level"], "why": m.get("why", ""),
        "file_moods": sorted(set(f["moods"] + f["clap_moods"])), "human_voice": f["human_voice"],
        "plays_s": round(p["play"], 2),
        "file": f["file"], "slot": f["slot"], "hit_s": round(m["hit"], 3),
        "start_s": p["start"], "trim_from_s": f["lead_silence_ms"] / 1000, "play_s": p["play"],
        "lead_in_s": round(sound.lead_in(f), 3), "fade_in_s": max(0.005, f["fade_in_ms"] / 1000),
        "fade_out_s": min(fo, p["play"] / 2), "cut": p["cut"], "over_speech": p["over_speech"],
        "volume_db": round(target - f["lufs"] + 0.0, 2),
        "level_vs_voice_db": round(target - voice_lufs, 1)})
assert json.loads(json.dumps(effects)) == saved["effects"], "the sim's effect rows equal the run's sounds.json"
not_used = [{"time": d.get("time"), "anchor": d.get("anchor"), "moment": d.get("moment"), "why_suggested": d.get("why"),
             "reason_left_out": d["reason_left_out"]} for d in dropped]
assert not_used == saved["not_used"], "the left-out moments equal the run's"

# the music: the phone's opening measure is what the run shows (no ffmpeg here)
picked, picked_start = saved["music"]["file_id"], saved["music"]["starts_in_track_s"]
calls = []


def opening(f, seconds, start):
    calls.append({"file_id": f["id"], "start_s": start, "picked": f["id"] == picked})
    return (picked_start, 0.0) if f["id"] == picked else (start, 9.9)


sound.opening_start = opening
ans = sound.common.answer_json(answers["music"], "music")
music_notes = []
f, reason, vocals_note = sound.pick_music(ans, lib, duration, rng_mu, None, music_notes)
assert f["id"] == picked, "the sim picks the run's track"
assert reason == saved["music"]["picked_because"], "the sim gives the run's reason"
assert vocals_note == saved["music"]["vocals_check"]
assert notes + music_notes == saved["notes"], "the notes equal the run's"
segs, xf = sound.music_segments(f, duration, picked_start)
music = {"what": f["title"], "file_id": f["id"], "starts_in_track_s": picked_start, "segments": [list(s) for s in segs], "crossfade_s": xf,
         "volume_db": round(voice_lufs + (-16.0) + sound.DUCK_DB - f["lufs"], 2), "steadiness_db": list(sound.steadiness(f, duration, picked_start)),
         "track_energy": f.get("energy")}
sm = saved["music"]
for k in ("what", "file_id", "starts_in_track_s", "crossfade_s", "volume_db", "track_energy"):
    assert music[k] == sm[k], k
assert music["segments"] == sm["segments"] and music["steadiness_db"] == sm["steadiness_db"]
clef = saved["clef_tags"]
assert sound.CLEF_LOG["sfx"] == clef["excluded_sfx"] and sound.CLEF_LOG["music"] == clef["excluded_music"], "the Clef exclusions equal the run's"
assert round(sound._clef_pro_min(), 3) == clef["sfx_professional_min"]
inhales = [[round(sound.TM.s2o(a) / 1000, 3), round(sound.TM.s2o(b) / 1000, 3)] for a, b in sound.CUTS.get("inhales_kept_src", [])] if sound.CUTS else []
assert inhales == saved["mix"]["inhales_ducked_s"]
assert [round(p, 3) for p in sound.CUT_POINTS_S] == saved["mix"]["cut_points_s"]
assert sound.STRESS == [], "K3 (stressed words) is not part of this run"

dump({
    "run": RUN.name,
    "seed": seed, "duration_s": duration, "voice_lufs": voice_lufs, "cap": cap,
    "closed_lists": lists,
    "transcript": sound.common.TRANSCRIPT,
    "has_profile": bool(sound.PROFILE),
    "visuals": vis,
    "moments_prompt": prompts["moments"], "music_prompt": prompts["music"],
    "moments_kept": moments_kept,
    "moments_dropped": [{"time": d.get("time"), "reason_left_out": d["reason_left_out"]} for d in dropped],
    "effects": effects,
    "music_calls": calls,                           # the candidates in the order the phone checks them, up to the picked one
    "music_notes": music_notes,
    "music_start_points": {c["file_id"]: sound.start_point(next(x for x in lib["music"] if x["id"] == c["file_id"]), duration) for c in calls},
    "openings": [{"file_id": c["file_id"], "start_s": picked_start if c["picked"] else c["start_s"], "deficit_db": 0.0 if c["picked"] else 9.9} for c in calls],
    "music": music,
    "saved": {k: saved[k] for k in ("summary", "seed", "effects", "not_used", "notes")} | {"music": saved["music"], "clef_tags": clef,
                                                                                         "inhales_ducked_s": saved["mix"]["inhales_ducked_s"]},
})
