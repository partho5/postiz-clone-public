"""Prints golden vectors for the pause labels and the warm-up (AI edit flow v2, card TS2-06, guide Step 6): the sim's own functions
from cuts.py (`word_ends`, `context`, `labels_prompt`, `warmup_prompt`, `parse_labels`, and the warm-up rule of `run`).
Imports the sim; writes nothing, no network, no ffmpeg, under a second. The sim folder is not edited (no .pyc written).

    python3 -I to-build/golden/print_pause_labels.py vectors   > libraries/nestjs-libraries/src/ai-video-edit/v2/cuts/__fixtures__/pause-labels-vectors.json
    python3 -I to-build/golden/print_pause_labels.py run reference > .../v2/cuts/__fixtures__/pause-labels-reference.json
    python3 -I to-build/golden/print_pause_labels.py run newest    > .../v2/cuts/__fixtures__/pause-labels-newest.json

`run <name>`: the run's own source words and slides, the pauses of its cuts.json as the phone sends them (`pause-labels` body), the
prompt the sim built for them (asserted equal to the prompt the run saved in output-cut-labels.txt) and what the saved answer parses to.
Neither proof run asked a warm-up question (no pause of 0.4 s after its first words), so `warmup` is the sim's "no check" case.
"""
import json
import os
import sys

sys.dont_write_bytecode = True
SIM = "/home/haku/projects/AndroidStudioProjects/FaceCam-Presentation-Recorder/video-editing-plan/partho-simulated-1"
ROOT = SIM.rsplit("/", 1)[0]
RUNS = {
    "reference": (SIM + "/runs/20261202-225917-10-34-01-PM-2026-11-27-Face-haiku", "10-34-01-PM-2026-11-27-Face"),
    "newest": (SIM + "/runs/20261202-231411-01-48-48-PM-2026-12-02-Face-haiku", "01-48-48-PM-2026-12-02-Face"),
}
mode = sys.argv[1]
if mode == "run":
    os.environ["REC"] = RUNS[sys.argv[2]][1]       # common.py reads the recording from the environment
sys.path.insert(0, SIM)
import cuts  # noqa: E402


def warmup_k(spoken):
    """cuts.py:run, copied (it is inline there): the first i+1 words (i < min(3, words-1)) followed by a gap of 0.4 s or more."""
    return next((i + 1 for i in range(min(cuts.WARMUP_MAX_WORDS, len(spoken) - 1))
                 if spoken[i + 1]["startMs"] - spoken[i]["endMs"] >= cuts.WARMUP_PAUSE_S * 1000), None)


def labels_case(words, phantom_idx, pauses, slides, segments=None):
    """One request -> the sim's prompt. `pauses` as the phone sends them (before/after index the spoken words)."""
    spoken = [w for i, w in enumerate(words) if i not in set(phantom_idx)]
    ends, note = cuts.word_ends(words, segments)
    sp_ends = [e for i, e in enumerate(ends) if i not in set(phantom_idx)]
    inner = [{"n": p["n"], "kind": p["kind"], "before": p["before"], "after": p["after"], "edge0": p["edge0_ms"],
              "edge1": p["edge1_ms"], "length_ms": p["length_ms"]} for p in pauses if p["kind"] == "pause"]
    out = {"words": words, "phantom_word_idx": phantom_idx, "pauses": pauses, "slides": slides, "ends": ends, "ends_note": note}
    if inner:
        out["prompt"] = cuts.labels_prompt(inner, spoken, sp_ends, {"slides": slides})
    k = warmup_k(spoken)
    out["warmup_k"] = k
    if k:
        out["warmup_first"] = " ".join(w["text"] for w in spoken[:k])
        out["warmup_prompt"] = cuts.warmup_prompt(out["warmup_first"], False)
    return out


if mode == "vectors":
    W = lambda t, s, e: {"text": t, "startMs": s, "endMs": e, "type": "word"}  # noqa: E731
    # synthetic talk: punctuation, a quoted sentence end, a phantom word (index 3), a question, a slide change, a warm-up
    words = [W("Okay", 0, 300), W("so", 340, 600), W("hello", 1100, 1500), W("(um)", 1600, 1650), W("everyone.", 1700, 2300),
             W("Why", 3300, 3500), W("is", 3550, 3700), W("this?", 3720, 4100), W("Because", 4900, 5300), W("\"it", 5350, 5500),
             W("works.\"", 5520, 6000), W("Next", 7200, 7500), W("point", 7550, 7900), W("এখন", 8000, 8300), W("শুরু।", 8350, 8800),
             W("Done", 9900, 10200)]
    pauses = [
        {"n": 1, "kind": "start", "before": None, "after": 0, "edge0_ms": 0, "edge1_ms": 0, "length_ms": 0},
        {"n": 2, "kind": "pause", "before": 1, "after": 2, "edge0_ms": 600, "edge1_ms": 1100, "length_ms": 500},
        {"n": 3, "kind": "pause", "before": 3, "after": 4, "edge0_ms": 2300, "edge1_ms": 3300, "length_ms": 1000},
        {"n": 4, "kind": "pause", "before": 6, "after": 7, "edge0_ms": 4100, "edge1_ms": 4900, "length_ms": 50},
        {"n": 5, "kind": "pause", "before": 9, "after": 10, "edge0_ms": 6000, "edge1_ms": 7200, "length_ms": 150},
        {"n": 6, "kind": "pause", "before": 13, "after": 14, "edge0_ms": 8800, "edge1_ms": 9900, "length_ms": 250},
        {"n": 7, "kind": "end", "before": 14, "after": None, "edge0_ms": 10200, "edge1_ms": 11000, "length_ms": 800},
    ]
    cases = {"synthetic": labels_case(words, [3], pauses, [6100, 8700])}
    # no punctuation in the words: the segments' text gives it (word_ends fallback), and the "no punctuation at all" note
    plain = [W("one", 0, 200), W("two", 250, 450), W("three", 500, 700), W("four", 3000, 3200)]
    segs = [{"text": "one two three. four", "words": plain}]
    ends_cases = {"words_punctuated": cuts.word_ends(words), "from_segments": cuts.word_ends(plain, segs),
                  "none": cuts.word_ends(plain, []), "empty": cuts.word_ends([], [])}
    ends_cases = {k: {"ends": v[0], "note": v[1]} for k, v in ends_cases.items()}
    ends_cases["from_segments"]["words"], ends_cases["from_segments"]["segments"] = plain, segs
    ends_cases["none"]["words"] = plain
    ends_cases["words_punctuated"]["words"] = words
    # context(): the 3000 ms window and the 12-token limit on each side
    many = [W(f"w{i}", i * 200, i * 200 + 150) for i in range(40)]
    contexts = [{"words": many, "e0": e0, "e1": e1, "out": list(cuts.context(many, e0, e1))}
                for e0, e1 in ((3000, 3500), (6150, 6400), (150, 400), (7000, 7800))]
    # parse_labels: valid, unknown label, missing number, invalid JSON, a fenced answer, a string number, a duplicate, odd shapes
    answers = [
        '{"pauses": [{"n": 1, "label": "word_search"}, {"n": 2, "label": "emphasis"}]}',
        '{"pauses": [{"n": 1, "label": "breath"}, {"n": 2, "label": "drama"}]}',
        '{"pauses": [{"n": 1, "label": "sentence_end"}]}',
        "no json",
        "",
        '```json\n{"pauses": [{"n": "2", "label": " topic_change "}, {"n": 1.0, "label": "list_beat"}]}\n```',
        '{"pauses": [{"n": 1, "label": "word_search"}, {"n": 1, "label": "question"}]}',
        '{"pauses": [{"n": 1}, {"n": 2, "label": null}, {"n": 3, "label": 5}]}',
        '{"pauses": [{"label": "emphasis"}]}',
        '{"pauses": "x"}',
        '{"other": []}',
        '{"pauses": [1, 2]}',
        '{"pauses": [{"n": "abc", "label": "emphasis"}]}',
        '{"pauses": [{"n": 1, "label": "it\'s"}]}',
        'Sure: {"pauses": [{"n": 1, "label": "emphasis"}]} done {x}',
        '{"pauses": {}}',
        '[{"n": 1}]',
    ]
    parsed = []
    for a in answers:
        labels, notes = cuts.parse_labels(a, [1, 2, 3])
        parsed.append({"answer": a, "ns": [1, 2, 3], "labels": None if labels is None else {str(k): v for k, v in labels.items()},
                       "notes": notes})
    # the warm-up prompt (setting_up False: K5 is not ported) and its k rule on a few openings
    wu = []
    for ws in ([W("okay", 0, 300), W("so", 340, 600), W("hello", 1100, 1500)], [W("hi", 0, 200), W("everyone", 250, 700)],
               [W("a", 0, 100), W("b", 450, 600), W("c", 1200, 1300), W("d", 1400, 1500)], [W("only", 0, 100)],
               [W("a", 0, 100), W("b", 100, 200), W("c", 200, 300), W("d", 800, 900)], []):
        k = warmup_k(ws)
        wu.append({"words": ws, "k": k, "first": " ".join(w["text"] for w in ws[:k]) if k else None})
    prompts = {"warmup_okay_so": cuts.warmup_prompt("okay so", False), "warmup_unicode": cuts.warmup_prompt("আচ্ছা তো", False)}
    # repr() of the strings the not-in-the-list note quotes
    reprs = [{"text": t, "repr": repr(t)} for t in ["drama", "it's", 'say "x"', "it's \"x\"", "a\\b", "tab\there", "", "নতুন", "a\nb", "\x07"]]
    print(json.dumps({"cases": cases, "ends": ends_cases, "contexts": contexts, "parse": parsed, "warmup": wu, "prompts": prompts,
                      "reprs": reprs, "constants": {"labels": list(cuts.LABELS), "default": cuts.DEFAULT_LABEL,
                                                    "warmup_max_words": cuts.WARMUP_MAX_WORDS, "warmup_pause_s": cuts.WARMUP_PAUSE_S}},
                     indent=1, ensure_ascii=False))
else:
    run_dir, rec = RUNS[sys.argv[2]]
    import common
    assert common.RECORDING == rec
    sub = json.loads(common.SOURCE_SUBTITLES.read_text(encoding="utf-8"))
    words = [w for w in sub["words"] if w.get("type", "word") == "word"]
    facts = cuts.screen_facts(rec)                      # the slide times the sim's prompt reads
    log = json.loads(common.SOURCE_EVENTLOG.read_text(encoding="utf-8"))
    from layout import fixture_extra
    chapters = log.get("chapters") or fixture_extra(rec, source=True).get("chapters", [])
    cj = json.load(open(run_dir + "/cuts.json"))
    pauses = [{"n": c["n"], "kind": c["kind"], "before": c["before"], "after": c["after"], "edge0_ms": c["edge0"],
               "edge1_ms": c["edge1"], "length_ms": c["length_ms"]} for c in cj["candidates"]]
    phantom_idx = []                                    # neither run had a phantom word (cuts.json "phantoms" is empty)
    assert not cj["phantoms"]
    # the request as the server reads it: slide_change entries of the activity map and the chapters (production names: start_ms)
    request = {"activity_map": [{"type": a["type"], "start_ms": a["start_ms"], "end_ms": a["end_ms"]}
                                for a in log.get("activity_map", []) if a["type"] == "slide_change"],
               "chapters": [{"start_ms": c["t_ms"]} for c in chapters]}
    case = labels_case([{"text": w["text"], "startMs": w["startMs"], "endMs": w["endMs"], "type": "word"} for w in words],
                       phantom_idx, pauses, facts["slides"], None)
    assert case["ends_note"] is None                    # the words carry their punctuation: production's empty segments change nothing
    saved = json.load(open(run_dir + "/output-cut-labels.txt"))
    assert case["prompt"] == saved["prompt"], "the sim no longer builds the prompt the run saved"
    inner_ns = [p["n"] for p in pauses if p["kind"] == "pause"]
    labels, notes = cuts.parse_labels(saved["answer"], inner_ns)
    case["request"] = request
    case["prompt_sha"] = saved["prompt_sha"]
    case["answer"] = saved["answer"]
    case["labels"] = {str(k): v for k, v in labels.items()}
    case["label_notes"] = notes
    case["warmup_note"] = next(n for n in cj["notes"] if n.startswith("opening"))
    print(json.dumps(case, indent=1, ensure_ascii=False))
