"""Prints golden vectors for the B-roll call (AI edit flow v2, card TS2-10, guide Steps 13-14): the sim's own `broll.py` (`sentence_spans`,
`chunks`, `broll_max`, `fact_line`, `window_for`, `prompt`, `parse_answer`, `best_file`, `pexels_pick`, `pick_for_choice`) as it was run for a proof
run (the run's trimmed folder as its inputs, exactly as run-all.py sets them). Imports the sim; no network (a canned Pexels search), no ffmpeg, under a
second. The sim folder is not edited (no .pyc written, nothing saved).

    python3 -I to-build/golden/print_broll.py run reference > .../v2/broll/__fixtures__/broll-reference.json
    python3 -I to-build/golden/print_broll.py run newest    > .../v2/broll/__fixtures__/broll-newest.json
    python3 -I to-build/golden/print_broll.py pure          > .../v2/broll/__fixtures__/broll-vectors.json

`run <name>`: the run's chunks with their fact lines, the maximum, the prompt the sim sends, the scored chunks / choices / rejected the sim reads from the
run's saved answer (asserted equal to the run's own broll.json), and the run's saved clips (Pexels picks, to mock the search with).
The reference log has no chapters: the sim read them from the run's `trimmed/extra.json` (the old fixture). Production's request carries them, so this
script reads the layout as production does (chapters put into the event log, fixture off) and asserts the sim's own reading gives the same fact lines.
`pure`: the pure functions on made-up words, answers and canned Pexels results.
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
name = sys.argv[2] if mode == "run" else "reference"
run, rec = RUNS[name]
os.environ["REC"] = rec
os.environ["TRIM_INPUTS"] = run + "/trimmed"
sys.path.insert(0, SIM)
import common  # noqa: E402
import layout  # noqa: E402

broll = importlib.import_module("broll")


def mk(text_times):
    return [{"text": t, "type": "word", "startMs": a, "endMs": b} for t, a, b in text_times]


if mode == "run":
    saved = (Path(run) / "output-broll-haiku.txt").read_text()
    words = common.subtitle_words()
    dur_ms, _ = common.video_facts()
    spans = broll.sentence_spans(words)
    max_n = broll.broll_max(dur_ms / 1000)
    rows = broll.chunks(words, dur_ms)
    trimmed = Path(run) / "trimmed"
    log = json.loads((trimmed / "eventlog.json").read_text())
    own = layout.Layout(rec, captions=False)
    sim_facts = [broll.fact_line(own, c["start_ms"], c["end_ms"]) for c in rows]
    if not log.get("chapters") and (trimmed / "extra.json").exists():
        log["chapters"] = json.loads((trimmed / "extra.json").read_text())["chapters"]
    prod_dir = tempfile.mkdtemp()
    Path(prod_dir, "eventlog.json").write_text(json.dumps(log))
    shutil.copy(trimmed / "sub.json", prod_dir)
    layout.trim_inputs = lambda: Path(prod_dir)
    layout.fixture_extra = lambda rec, source=False: {}
    lay = layout.Layout(rec, captions=False)
    for c in rows:
        c["facts"] = broll.fact_line(lay, c["start_ms"], c["end_ms"])
    shutil.rmtree(prod_dir)
    assert [c["facts"] for c in rows] == sim_facts, "production's inputs do not give the sim's fact lines"
    prompt = broll.prompt(rows, max_n)
    scored, choices, rejected = broll.parse_answer(saved, rows, words, spans, max_n)
    own_run = json.loads((Path(run) / "broll.json").read_text())
    assert scored == own_run["chunks"] and choices == own_run["choices"] and rejected == own_run["rejected"] and max_n == own_run["max"], \
        "the sim's reading of the saved answer does not equal the run's broll.json"
    assert [{k: v for k, v in c.items() if k != "facts"} for c in rows] == [
        {k: v for k, v in c.items() if k not in ("facts", "scores", "score", "needs_broll")} for c in own_run["chunks"]], "chunks differ from the run's"
    print(json.dumps({
        "run": name,
        "chapters": log.get("chapters"),
        "dur_ms": dur_ms,
        "max": max_n,
        "chunks": rows,
        "prompt": prompt,
        "scored": scored,
        "choices": choices,
        "rejected": rejected,
        "clips": own_run["clips"],
        "skipped": own_run["skipped"],
        "log": own_run["log"],
    }, ensure_ascii=False, indent=1))
else:
    # 40 s: one word per 0.5 s, a sentence end every 6th word
    words = mk([(f"w{k}" + ("." if k % 6 == 5 else ""), 500 * k, 500 * k + 400) for k in range(80)])
    # sentences split by a pause, a long line, and the danda
    odd = mk([("a", 0, 300), ("b", 400, 700), ("c", 2200, 2500), ("d", 2600, 8000), ("e", 8100, 8300), ("f", 8800, 9000), ("g।", 9100, 9300),
              ("h", 9400, 9600)])
    spans_cases = [{"words": w, "spans": broll.sentence_spans(w)} for w in (words, odd, [])]

    chunk_cases = []
    for dur in (40000, 14000, 13999, 11000, 8999, 3000, 60000):
        chunk_cases.append({"dur_ms": dur, "chunks": broll.chunks(words, dur)})
    # the tail rules: a last chunk joined, kept, dropped
    tail = mk([(f"t{k}" + (".") if k % 2 == 1 else f"t{k}", 1000 * k + 3000, 1000 * k + 3800) for k in range(40)])
    for dur in (30000, 31500, 33000, 36000, 47000):
        chunk_cases.append({"words": "tail", "dur_ms": dur, "chunks": broll.chunks(tail, dur)})
    chunk_cases.append({"words": "empty", "dur_ms": 40000, "chunks": broll.chunks([], 40000)})

    class Lay:
        slide_ts = [5000, 12000]
        drawings = [(6000, 7500), (7000, 8000), (20000, 21000)]
        boards = [(18000, 19000, None)]
    facts = [{"a": a, "b": b, "res": broll.fact_line(Lay, a, b)} for a, b in ((4000, 13000), (17000, 22000), (0, 100000), (30000, 31000), (7500, 7500))]

    windows = [{"idx": i, "res": broll.window_for(i, words, broll.sentence_spans(words))} for i in (0, 5, 12, 40, 79)]
    short = mk([("a", 0, 100), ("b.", 150, 400), ("c", 500, 600), ("d.", 700, 900)])
    windows += [{"words": "short", "idx": 2, "res": broll.window_for(2, short, broll.sentence_spans(short))}]
    maxes = [{"s": s, "res": broll.broll_max(s)} for s in (0, 30, 60, 60.5, 61, 66.574, 90, 120, 150.2, 600)]

    # canned answers on the 40 s words
    rows = [dict(c, facts="slides changed 0x, drawing 0.0 s, board shown no") for c in broll.chunks(words, 40000)]
    sp = broll.sentence_spans(words)
    cid = [c["id"] for c in rows]
    w_in = words[rows[0]["first"] + 1]["text"]

    def ans(chunks_, choices_):
        return "```json\n" + json.dumps({"chunks": chunks_, "choices": choices_}) + "\n```"
    low = dict(repetition=3, abstract=2, emotion=4, novelty=5, pace=4)
    high = dict(repetition=8, abstract=7, emotion=6, novelty=7, pace=8)
    choice = lambda cid_, **kw: {"chunk": cid_, "anchor": w_in, "signal": "abstract", "why": "unseen", "show": "sleeping person", "show_backup": "calm bedroom", **kw}  # noqa: E731
    answers = {
        "plain": ans([dict(id=cid[0], **low)] + [dict(id=i, **high) for i in cid[1:]], [choice(cid[0])]),
        "two_low_max2": ans([dict(id=i, **low) for i in cid], [choice(cid[0], anchor=words[rows[0]["first"]]["text"]),
                                                              choice(cid[-1], anchor=words[rows[-1]["first"]]["text"])]),
        "strong_chunk": ans([dict(id=i, **high) for i in cid], [choice(cid[0])]),
        "unknown_chunk": ans([dict(id=cid[0], **low)], [choice("c99")]),
        "no_scores": ans([], [choice(cid[0])]),
        "duplicate_chunk": ans([dict(id=cid[0], **low)], [choice(cid[0]), choice(cid[0])]),
        "no_why": ans([dict(id=cid[0], **low)], [choice(cid[0], why=" ")]),
        "no_show": ans([dict(id=cid[0], **low)], [choice(cid[0], show="")]),
        "anchor_elsewhere": ans([dict(id=cid[0], **low)], [choice(cid[0], anchor=words[rows[-1]["first"]]["text"])]),
        "bad_signal": ans([dict(id=cid[0], abstract=1, repetition=5, emotion=5, novelty=5, pace=5)], [choice(cid[0], signal="Boring")]),
        "signal_case": ans([dict(id=cid[0], **low)], [choice(cid[0], signal=" Pace ")]),
        "no_backup": ans([dict(id=cid[0], **low)], [{k: v for k, v in choice(cid[0]).items() if k != "show_backup"}]),
        "score_bool": ans([dict(id=cid[0], **{**low, "pace": True})], [choice(cid[0])]),
        "score_clamped": ans([dict(id=cid[0], repetition=0, abstract=-5, emotion=99, novelty=5.5, pace=4)], [choice(cid[0])]),
        "score_missing_key": ans([{"id": cid[0], "repetition": 3, "abstract": 2, "emotion": 4, "novelty": 5}], [choice(cid[0])]),
        "choices_not_list": '{"chunks": [], "choices": {"a": 1}}',
        "no_json": "Sorry, I cannot.",
        "only_chunks": '{"chunks": []}',
        "choice_not_object": ans([dict(id=cid[0], **low)], ["x", choice(cid[0])]),
    }
    parse_cases = []
    for key, text in answers.items():
        for m in (0, 1, 2):
            scored, choices, rejected = broll.parse_answer(text, rows, words, sp, m)
            parse_cases.append({"name": key, "max": m, "text": text, "scored": scored, "choices": choices, "rejected": rejected})

    def vid(i, w=1080, h=1920, dur=10, files=((1080, 1920), (720, 1280)), **extra):
        return {"id": i, "url": f"https://www.pexels.com/video/{i}/", "width": w, "height": h, "duration": dur,
                "video_files": [{"file_type": "video/mp4", "width": fw, "height": fh, "link": f"https://x/{i}-{fh}.mp4"} for fw, fh in files], **extra}
    res = [vid(1, w=1920, h=1080), vid(2, w=720, h=1280), vid(3, dur=3), vid(4, dur=9), vid(5, files=((720, 1280),)), vid(6)]
    odd_files = [
        {"id": 10, "url": "u", "width": 1080, "height": 1920, "duration": 5, "video_files": [
            {"file_type": "video/webm", "width": 1080, "height": 1920, "link": "https://x/a.webm"},
            {"file_type": "video/mp4", "width": 1080, "height": 1920, "link": ""},
            {"file_type": "video/mp4", "width": 1080, "height": 2560, "link": "https://x/tall.mp4"},
            {"file_type": "video/mp4", "width": 2160, "height": 1920, "link": "https://x/wide.mp4"},
            {"file_type": "video/mp4", "width": 1080, "height": 1920, "link": "https://x/exact.mp4"},
            {"file_type": "video/mp4", "width": 1440, "height": 1920, "link": "https://x/b.mp4"},
            {"file_type": "video/mp4", "height": 1920, "link": "https://x/nowidth.mp4"}]},
        {"id": 11, "width": 1080, "height": 1920, "video_files": [{"file_type": "video/mp4", "width": 1080, "height": 1920, "link": "https://x/l.mp4"}]},
        {"id": 12, "width": 1080, "height": 1920, "duration": None, "video_files": []},
    ]
    best = [{"video": v, "res": broll.best_file(v)} for v in res + odd_files]
    pick_cases = []
    for need, used in ((3.0, [6]), (3.0, [4, 6]), (3.0, [3, 4, 6]), (8.0, [6]), (9.0, [6]), (0.0, []), (1.0, [4])):
        pick, lines = broll.pexels_pick("q", need, set(used), search=lambda q: res)
        pick_cases.append({"query": "q", "need_s": need, "used": used, "videos": "res", "pick": pick, "log": lines})
    pick, lines = broll.pexels_pick("odd", 4.0, set(), search=lambda q: odd_files)
    pick_cases.append({"query": "odd", "need_s": 4.0, "used": [], "videos": "odd_files", "pick": pick, "log": lines})

    def boom(q):
        raise RuntimeError("Pexels HTTP 429")
    pick, lines = broll.pexels_pick("q", 3.0, set(), search=boom)
    pick_cases.append({"query": "q", "need_s": 3.0, "used": [], "videos": "error", "pick": pick, "log": lines})
    pick, lines = broll.pexels_pick("q", 3.0, set(), search=lambda q: [])
    pick_cases.append({"query": "q", "need_s": 3.0, "used": [], "videos": "empty", "pick": pick, "log": lines})

    # one choice: show then show_backup, by query
    searches = {"primary words": [], "backup words": [vid(7)], "broken": "error", "second": [vid(8, dur=20)], "empty": []}

    def search(q):
        s = searches[q]
        if s == "error":
            raise RuntimeError("Pexels request failed (TimeoutError)")
        return s
    choice_cases = []
    for show, backup in (("primary words", "backup words"), ("second", "backup words"), ("empty", "empty"), ("broken", "backup words"),
                         ("empty", ""), ("empty", "  "), ("broken", "broken"), ("second", None)):
        ch = {"show": show, "start_ms": 1000, "end_ms": 3600}
        if backup is not None:
            ch["show_backup"] = backup
        pick, lines = broll.pick_for_choice(ch, set(), search)
        choice_cases.append({"choice": ch, "pick": pick, "log": lines})
    pick, lines = broll.pick_for_choice({"show": "second", "start_ms": 0, "end_ms": 3000}, {8}, search)
    choice_cases.append({"choice": {"show": "second", "start_ms": 0, "end_ms": 3000}, "used": [8], "pick": pick, "log": lines})

    print(json.dumps({
        "constants": {k: getattr(broll, k) for k in ("CHUNK_MIN_MS", "CHUNK_MAX_MS", "TAIL_MIN_MS", "MIDDLE_MIN_MS", "NEEDS_BELOW", "SIGNALS", "CUT_PAD_MS", "OUT_W", "OUT_H")},
        "layout_constants": {k: getattr(layout, k) for k in ("BROLL_START_GUARD_S", "BROLL_END_GUARD_S", "BROLL_MIN_S", "BROLL_MAX_S")},
        "words": words,
        "odd_words": odd,
        "tail_words": tail,
        "sentence_spans": spans_cases,
        "chunks": chunk_cases,
        "fact_lines": facts,
        "windows": windows,
        "max": maxes,
        "chunk_rows": rows,
        "parse": parse_cases,
        "videos": res,
        "odd_videos": odd_files,
        "best_file": best,
        "pexels_pick": pick_cases,
        "pick_for_choice": choice_cases,
        "searches": searches,
    }, ensure_ascii=False, indent=1))
