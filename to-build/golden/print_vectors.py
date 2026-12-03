"""Prints the golden vectors for the TypeScript ports of Python's random, number formatting, json.dumps and zlib.crc32
(AI edit flow v2, card TS2-03). Pure Python 3.12 standard library: no network, no files, under a second.

    python3 -I to-build/golden/print_vectors.py > libraries/nestjs-libraries/src/ai-video-edit/v2/py/__fixtures__/python-vectors.json

The specs in `libraries/nestjs-libraries/src/ai-video-edit/v2/py/` compare the TypeScript result with this file.
"""
import json
import random
import sys
import zlib

SEEDS = [0, 1, 12345, 99999]
BIG_SEEDS = [2 ** 32, 2 ** 40 + 5, 2 ** 64 + 12345]
LETTERS = ["a", "b", "c", "d", "e", "f", "g"]


def random_vectors():
    out = []
    for seed in SEEDS:
        rng = random.Random(seed)
        out.append({"seed": seed, "random": [rng.random() for _ in range(20)]})
    for seed in BIG_SEEDS:
        rng = random.Random(seed)
        out.append({"seed": str(seed), "random": [rng.random() for _ in range(5)]})
    return out


def bits_vectors():
    out = []
    for seed in SEEDS:
        rng = random.Random(seed)
        out.append({"seed": seed, "getrandbits": [[k, rng.getrandbits(k)] for k in (1, 7, 32, 33, 40, 53, 0, 16)]})
        rng = random.Random(seed)
        out.append({"seed": seed, "randbelow": [[n, rng._randbelow(n)] for n in (1, 2, 3, 10, 100, 1000, 2 ** 31, 2 ** 40)]})
    return out


def shuffle_vectors():
    out = []
    for seed in SEEDS:
        row = {"seed": seed}
        for n in (10, 40):
            items = list(range(n))
            random.Random(seed).shuffle(items)
            row[f"shuffle_{n}"] = items
        rng = random.Random(seed)                      # one Random shuffling several sections in order (run.py:collection_menu)
        sections = []
        for n in (6, 9, 4, 11):
            items = list(range(n))
            rng.shuffle(items)
            sections.append(items)
        row["sections"] = sections
        out.append(row)
    return out


def choice_vectors():
    out = []
    for seed in SEEDS:
        rng = random.Random(seed)
        out.append({"seed": seed, "items": LETTERS, "choices": [rng.choice(LETTERS) for _ in range(10)]})
    return out


def sample_vectors():
    out = []
    for seed in SEEDS:
        rng = random.Random(seed)
        row = {"seed": seed, "cases": []}
        for n, k in ((10, 5), (40, 5), (500, 5), (30, 30), (300, 10), (60, 12), (7, 0), (5, 5)):
            row["cases"].append({"n": n, "k": k, "sample": rng.sample(list(range(n)), k)})   # one Random across the cases
        out.append(row)
    return out


def floats():
    rng = random.Random(20261203)
    xs = [0.0, -0.0, 0.5, -0.5, 1.5, 2.5, -2.5, 0.125, 0.375, -0.125, 2.675, 1.005, 0.1 + 0.2, 1 / 3, 2 / 3, 1e-5, 1e-4,
          1.5e-7, 123456.7, 100000.0, 999999.5, 1e6, 1e15, 1e16, 1e17, 1e22, 123456789.0, 0.30000000000000004, 59.99, 0.045,
          0.0049, -0.04, 12.5, 0.95, 9.995, 1234.5]
    xs += [rng.randint(0, 600000) / 1000 for _ in range(60)]                     # ms / 1000, as the sim's times
    xs += [rng.uniform(-60, 60) for _ in range(40)]
    xs += [round(rng.uniform(-5, 5) * 8) / 8 for _ in range(40)]                  # exact halves for .2f and round
    xs += [rng.random() * 10 ** rng.randint(-9, 17) for _ in range(40)]
    return xs


def float_vectors():
    out = []
    for x in floats():
        out.append({
            "x": x,
            "int": int(x),
            "round0": round(x),
            "round1": round(x, 1),
            "round2": round(x, 2),
            "round3": round(x, 3),
            "repr": repr(x),
            "g": f"{x:g}",
            "g_plus": f"{x:+g}",
            "f0": f"{x:.0f}",
            "f1": f"{x:.1f}",
            "f1_plus": f"{x:+.1f}",
            "f2": f"{x:.2f}",
            "f2_plus": f"{x:+.2f}",
            "f3": f"{x:.3f}",
            "f4": f"{x:.4f}",
            "f2_w8": f"{x:8.2f}",
            "f2_right8": f"{x:>8.2f}",
            "f2_left8": f"{x:<8.2f}",
            "json": json.dumps(x),
        })
    return out


def json_cases():
    # Only values that survive JSON.parse unchanged: no integer-valued floats, no integer-like keys.
    values = [
        None, True, False, 0, -7, 12345678901, 0.5, -12.345, 1e-07, 3.141592653589793,
        "plain", "héllo wörld", "日本語のテキスト", "emoji 😀 and é", "quote \" back \\ slash", "line\nbreak\ttab\r\f\b",
        "ctl \u0001\u001f del \u007f", "sep   ",
        [], {}, [1, 2, 3], [[], {}], {"z": 1, "a": 2, "m": [1, {"k": None}]},
        {"b": [0.5, "x"], "a": {"d": [], "c": {}}, "ключ": "значение"},
        {"events": [{"id": "e1", "start": 1.4, "end": 2.2, "visual": None, "reason": "Clean “opening”"},
                    {"id": "e2", "start": 6.5, "end": 6.7, "visual": "bullseye target", "reason": "x"}]},
    ]
    out = []
    for v in values:
        out.append({
            "value": v,
            "default": json.dumps(v),
            "no_ascii": json.dumps(v, ensure_ascii=False),
            "indent1": json.dumps(v, indent=1),
            "indent1_no_ascii": json.dumps(v, indent=1, ensure_ascii=False),
            "sorted": json.dumps(v, sort_keys=True),
            "sorted_indent1_no_ascii": json.dumps(v, indent=1, ensure_ascii=False, sort_keys=True),
        })
    return out


def crc_vectors():
    strings = ["", "a", "abc", "hello world", "The quick brown fox jumps over the lazy dog", "20261202-231411-01-48-48-PM-2026-12-02-Face-haiku",
               "20261202-225917-10-34-01-PM-2026-11-27-Face-haiku", "héllo", "日本語", "😀 emoji é",
               "cmo1abc2d0000xyz123edit", "0123456789" * 20]
    return [{"s": s, "crc32": zlib.crc32(s.encode()), "seed": zlib.crc32(s.encode()) % 100000} for s in strings]


if __name__ == "__main__":
    doc = {
        "python": sys.version.split()[0],
        "random": random_vectors(),
        "bits": bits_vectors(),
        "shuffle": shuffle_vectors(),
        "choice": choice_vectors(),
        "sample": sample_vectors(),
        "floats": float_vectors(),
        "json": json_cases(),
        "crc32": crc_vectors(),
    }
    print(json.dumps(doc, indent=1))
