"""Prints golden vectors for the plan request's inputs (AI edit flow v2, card TS2-07, guide Steps 8 and 10): the sim's own functions
`cuts.py:trimmed_inputs`, `timemap.py:TimeMap`, `abridge-events.py:abridge` and the transcript helpers of `common.py` (`transcript`,
`activity_text`, `norm`, `find_anchor`, `word_time`, `model_text`). Imports the sim; no network, no ffmpeg, under a second. The sim folder
is not edited (no .pyc written). `trimmed_inputs` writes its files into a scratch folder (argv[3]), which this script reads back.

    python3 -I to-build/golden/print_plan_inputs.py run reference <scratch dir> > .../v2/plan/__fixtures__/trimmed-reference.json
    python3 -I to-build/golden/print_plan_inputs.py run newest <scratch dir>    > .../v2/plan/__fixtures__/trimmed-newest.json
    python3 -I to-build/golden/print_plan_inputs.py timemap                     > .../v2/plan/__fixtures__/timemap-vectors.json
    python3 -I to-build/golden/print_plan_inputs.py helpers                     > .../v2/plan/__fixtures__/transcript-vectors.json

`run <name>`: the run's source words and event log, its cuts.json (the cuts, source and output length only), what the sim's
`trimmed_inputs` made of them (asserted equal to the files the run saved in trimmed/), the abridged activity rows and text, and the transcript.
"""
import copy
import json
import os
import random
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
    os.environ["REC"] = RUNS[sys.argv[2]][1]       # common.py reads the recording from the environment
sys.path.insert(0, SIM)
import common  # noqa: E402
import cuts  # noqa: E402
import importlib  # noqa: E402
from timemap import TimeMap  # noqa: E402

abridge_mod = importlib.import_module("abridge-events")


def activity_rows(log, scratch):
    """common.activity(): the abridged rows as the sim reads them back from its ACTIVITY file (`{a:g}` text, literal_eval)."""
    common.EVENTLOG = Path(scratch) / "log.json"
    common.EVENTLOG.write_text(json.dumps(log))
    common.ACTIVITY_FILE = Path(scratch) / "log.activity.txt"
    if common.ACTIVITY_FILE.exists():
        common.ACTIVITY_FILE.unlink()
    rows = common.activity()
    return [list(r) for r in rows]


def tm_case(source_ms, cut_list):
    """One TimeMap: its pieces and length, s2o / o2s of a sweep and of the edges (SRC ms in -> OUT ms out)."""
    tm = TimeMap(source_ms, [(a, b) for a, b in cut_list])
    edges = {0, 1, source_ms - 1, source_ms, source_ms + 5, -7, tm.output_ms - 1, tm.output_ms, tm.output_ms + 9}
    for a, b in cut_list:
        edges |= {a - 1, a, a + 1, b - 1, b, b + 1, (a + b) // 2}
    sweep = set(range(0, source_ms + 400, 250)) | edges
    srcs = sorted(sweep)
    rnd = random.Random(7)
    outs = sorted({rnd.randrange(-50, tm.output_ms + 50) for _ in range(120)} | {0, 1, tm.output_ms - 1, tm.output_ms,
                                                                               tm.output_ms + 3, -3})
    return {"source_ms": source_ms, "cuts": [[a, b] for a, b in cut_list], "output_ms": tm.output_ms,
            "pieces": [list(p) for p in tm.pieces], "bool": bool(tm),
            "s2o": [[s, tm.s2o(s)] for s in srcs], "o2s": [[o, tm.o2s(o)] for o in outs],
            "is_kept": [[s, tm.is_kept(s)] for s in srcs[:: max(1, len(srcs) // 60)]],
            "crosses_cut": [[a, b, tm.crosses_cut(a, b)] for a, b in [(0, 10), (cut_list[0][0] - 5, cut_list[0][0]),
                                                                       (cut_list[0][0] - 5, cut_list[0][0] + 1),
                                                                       (cut_list[0][1], cut_list[0][1] + 5)]] if cut_list else []}


def run_fixture(name, scratch):
    run, rec = RUNS[name]
    res = json.loads((Path(run) / "cuts.json").read_text())
    out = Path(scratch) / name
    d = cuts.trimmed_inputs(rec, res, out)
    sub, log = json.loads((d / "sub.json").read_text(encoding="utf-8")), json.loads((d / "eventlog.json").read_text())
    saved_sub = json.loads((Path(run) / "trimmed" / "sub.json").read_text(encoding="utf-8"))
    saved_log = json.loads((Path(run) / "trimmed" / "eventlog.json").read_text())
    assert sub == saved_sub, "the sim's trimmed sub.json is not the one the run saved"
    assert log == saved_log, "the sim's trimmed eventlog.json is not the one the run saved"
    rows = activity_rows(log, scratch)
    saved_rows = common.ast.literal_eval((Path(run) / "trimmed" / f"{rec}.activity.txt").read_text().split("=", 1)[1])
    assert [tuple(r) for r in rows] == saved_rows, "the abridged rows are not the run's activity file"
    common.SUBTITLES = d / "sub.json"
    source_sub = json.loads(common.SOURCE_SUBTITLES.read_text(encoding="utf-8"))
    source_log = json.loads(common.SOURCE_EVENTLOG.read_text())
    return {
        "run": name,
        "source": {"sub": source_sub, "eventlog": source_log},
        "cuts": {"source_ms": res["source_ms"], "output_ms": res["output_ms"],
                 "cuts": [{"src_start_ms": c["src_start_ms"], "src_end_ms": c["src_end_ms"]} for c in res["cuts"]]},
        "expected": {"sub": sub, "eventlog": log, "activity_rows": rows, "activity_text": common.activity_text(rows),
                     "transcript": common.transcript(), "has_extra": (d / "extra.json").exists()},
        "source_activity_rows": activity_rows(source_log, scratch),
    }


if mode == "run":
    print(json.dumps(run_fixture(sys.argv[2], sys.argv[3]), ensure_ascii=False, indent=1))
elif mode == "timemap":
    cases = {}
    for name, (run, _rec) in RUNS.items():
        res = json.loads((Path(run) / "cuts.json").read_text())
        pairs = [(c["src_start_ms"], c["src_end_ms"]) for c in res["cuts"]]
        if pairs:
            cases[name] = tm_case(res["source_ms"], pairs)
        else:
            # the run has no cuts: the map is empty, every time maps to itself (guide Step 9: `bool(tm)` is false)
            empty = TimeMap(res["source_ms"], [])
            cases[name] = {"source_ms": res["source_ms"], "cuts": [], "output_ms": empty.output_ms, "bool": bool(empty),
                           "pieces": [list(p) for p in empty.pieces],
                           "s2o": [[s, empty.s2o(s)] for s in (-4, 0, 1, 777, res["source_ms"] - 1, res["source_ms"], res["source_ms"] + 11)],
                           "o2s": [[o, empty.o2s(o)] for o in (-4, 0, 1, 777, res["source_ms"] - 1, res["source_ms"], res["source_ms"] + 11)]}
    # synthetic: overlapping cuts, a cut running past the end and one starting before 0, touching cuts, an unsorted list
    cases["synthetic_overlap"] = tm_case(10000, [(1000, 2000), (1500, 2500), (2500, 3000), (9000, 12000)])
    cases["synthetic_edges"] = tm_case(5000, [(-300, 200), (4800, 5100)])
    cases["synthetic_unsorted"] = tm_case(8000, [(6000, 6500), (1000, 1400), (3000, 3001)])
    cases["synthetic_all_cut"] = tm_case(1000, [(0, 1000)])
    print(json.dumps(cases, ensure_ascii=False, indent=1))
elif mode == "helpers":
    W = lambda t, s, e: {"text": t, "startMs": s, "endMs": e, "type": "word"}  # noqa: E731
    out = {}
    # norm
    texts = ["Hello,", "“It’s”", "  A B  ", "আপনি।", "Café", "Café", "WOW!!!", "-—…", "(x)[y]",
             "İstanbul", "ΟδΣ", "a b　c", "अ।॥", "tab\there", "x​y"]
    out["norm"] = [[t, common.norm(t)] for t in texts]
    # model_text
    mts = ["A mover. With pace standard, a push.", "No pace here.", "Text. With pace varied.", "x With pace y z. Next sentence.", None, ""]
    out["model_text"] = [[t, common.model_text(t)] for t in mts]
    # transcript (the sim's `transcript` on a words list): sentence ends, danda, gap >= 1200, a long line with a gap >= 350
    ws = [W("Okay", 0, 300), W("so", 340, 600), W("hello", 700, 1100), W("everyone.", 1150, 1900),
          W("Why", 1950, 2100), W("is", 2150, 2300), W("this?", 2350, 2800), W("Wow!", 2850, 3100),
          W("এখন", 3150, 3400), W("শুরু।", 3450, 3900),
          W("a", 3950, 4200), W("b", 4250, 4500), W("c", 4600, 4900), W("d", 5000, 5300), W("e", 5400, 5800), W("f", 6200, 6300),
          W("g", 6350, 6900), W("h", 7000, 7100), W("i", 8400, 8500), W("(sound)", 8600, 8700), W("j", 8800, 9900)]
    ws[-5]["type"] = "word"
    ws.insert(3, {"text": "(laugh)", "startMs": 1000, "endMs": 1100, "type": "audio_event"})
    common.SUBTITLES = Path(sys.argv[2] if len(sys.argv) > 2 else ".") / "never-read.json"
    tmp = Path(os.environ.get("TMPDIR", ".")) / "ts2-07-transcript.json"
    tmp.write_text(json.dumps({"words": ws}))
    common.SUBTITLES = tmp
    out["transcript"] = {"words": ws, "text": common.transcript(), "empty": ""}
    tmp.unlink()
    # activity_text
    out["activity_text"] = {"rows": [[1.0, 1.0, "slide change"], [2.5, 9.25, "drawing"], [0.05, 123.456, "board shown"], [1e-05, 2.0, "x y"]],
                            "text": common.activity_text([(1.0, 1.0, "slide change"), (2.5, 9.25, "drawing"), (0.05, 123.456, "board shown"),
                                                          (1e-05, 2.0, "x y")])}
    # abridge: the rules of its docstring, with ties of the half-up rounding
    ev = lambda t, a, b: {"type": t, "start_ms": a, "end_ms": b}  # noqa: E731
    logs = {
        "brush_join": {"video": {"duration_ms": 30000}, "activity_map": [ev("brush", 1000, 1500), ev("brush", 3000, 3500),
                                                                           ev("brush", 9000, 9100), ev("brush", 20000, 20005)]},
        "break_by_other": {"video": {"duration_ms": 30000}, "activity_map": [ev("brush", 1000, 1500), ev("slide_change", 2000, 2000),
                                                                              ev("brush", 2500, 2600), ev("brush", 2700, 3000)]},
        "board": {"video": {"duration_ms": 12345}, "activity_map": [ev("board_show", 1005, 1005), ev("brush", 2000, 2500),
                                                                     ev("board_hide", 4995, 4995), ev("board_show", 7000, 7000),
                                                                     ev("board_show", 7500, 7500)]},
        "other_types": {"video": {"duration_ms": 9000}, "activity_map": [ev("motion", 500, 700), ev("slide_change", 5, 5),
                                                                          ev("some_new_kind", 2000, 2000)]},
        "ties": {"video": {"duration_ms": 9000}, "activity_map": [ev("slide_change", 1005, 1005), ev("slide_change", 1015, 1015),
                                                                   ev("slide_change", 1004, 1004), ev("slide_change", 1006, 1006),
                                                                   ev("slide_change", 5, 5), ev("slide_change", 15, 15),
                                                                   ev("slide_change", 123455, 123455), ev("slide_change", 0, 0)]},
        "unsorted": {"video": {"duration_ms": 9000}, "activity_map": [ev("slide_change", 5000, 5000), ev("motion", 1000, 3000),
                                                                       ev("motion", 1000, 2000)]},
        "board_no_video_end": {"activity_map": [ev("board_show", 700, 700)]},
        "empty": {"video": {"duration_ms": 1000}, "activity_map": []},
    }
    out["abridge"] = [{"name": k, "log": v, "rows": [list(r) for r in abridge_mod.abridge(v)]} for k, v in logs.items()]
    # find_anchor / word_time
    words = [W(t, 1000 * i, 1000 * i + 400) for i, t in enumerate(
        ["The", "quick,", "brown", "fox", "jumps", "over", "the", "lazy", "dog.", "The", "quick", "brown", "fox", "again!", "Colour", "colour"])]
    anchors = [("quick brown", 0.0), ("quick brown", 11.0), ("the quick brown fox", 9.5), ("lazzy", 7.0), ("colur", 14.0), ("zzz", 1.0),
               ("", 1.0), (None, 1.0), ("fox", 12.0), ("jumps over teh", 4.0), ("Dog", 0.0), ("quick  brown", 10.4), ("!!!", 1.0),
               ("brwn fox", 3.0), ("againn", 5.0), ("over", 5.5)]
    out["find_anchor"] = {"words": words, "cases": [{"anchor": a, "near_s": n, "index": common.find_anchor(a, n, words)} for a, n in anchors]}
    items = [
        {"id": "e1", "kind": "text", "effect_id": "x_pop", "start": 5.0, "end": 6.5, "anchor": "lazy dog"},
        {"id": "e2", "kind": "effect", "effect_id": "v_push_in", "start": 2.0, "end": 3.5, "anchor": "fox"},
        {"id": "e3", "kind": "effect", "effect_id": "v_push_in", "start": 12.9, "end": 14.5, "anchor": "fox"},
        {"id": "e4", "kind": "effect", "effect_id": "tr_whip", "start": 1.0, "end": 1.4, "anchor": "fox"},
        {"id": "e5", "kind": "icon", "effect_id": "icon", "start": 0.25, "end": 1.5, "anchor": "missing words"},
        {"id": "e6", "kind": "text", "effect_id": "x_pop", "start": 0.4, "end": 1.9, "anchor": "the"},
        {"id": "e7", "kind": "animated_clip", "effect_id": "animated_clip", "start": 8.0, "end": 10.123, "anchor": "quick"},
        {"id": "e8", "kind": "effect", "effect_id": "f_hero", "start": 8.3, "end": 9.0, "anchor": "dog"},
        {"id": "e9", "kind": "effect", "effect_id": "v_punch_in", "start": 14.5, "end": 15.0, "anchor": "colour"},
    ]
    # difflib: SequenceMatcher(None, a, b).ratio(), the fuzzy word match of find_anchor (a long `b` switches autojunk on)
    import difflib
    pairs = [("lazy", "lazzy"), ("colour", "colur"), ("", ""), ("a", ""), ("abc", "abc"), ("abcd", "bcda"), ("quick", "quack"),
             ("teh", "the"), ("\u0986\u09aa\u09a8\u09bf", "\u0986\u09aa\u09a8"), ("caf\u00e9", "cafe"), ("\U0001f600ab", "\U0001f600a"),
             ("xyzxyzxyz", "xyz"), ("aabbaabb", "abab"), ("the", "then"), ("again", "againn"), ("brown", "brwn")]
    long_b = ("ab" * 60 + "cde" * 40 + "x" * 5)      # 245 code points: the popular elements are dropped from the index
    pairs += [("abcde" * 3, long_b), (long_b, "abcdexab"), ("c" * 10 + "d" * 4, long_b), ("e" * 30, "e" * 220 + "f")]
    out["difflib"] = [[a, b, difflib.SequenceMatcher(None, a, b).ratio()] for a, b in pairs]
    # model times print as Python prints a float: the notes cases use fractions (a whole number would read "1", not "1.0", in TS)
    cases = []
    for it in items:
        c, notes = copy.deepcopy(it), []
        r = common.word_time(c, words, notes)
        cases.append({"item": it, "result": r, "notes": notes})
    out["word_time"] = {"words": words, "cases": cases}
    print(json.dumps(out, ensure_ascii=False, indent=1))
