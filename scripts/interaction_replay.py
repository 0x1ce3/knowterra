"""Compile approved development fixtures. No application startup, model, network or student data."""

import argparse
import json
from math import ceil
from pathlib import Path
from statistics import median
import sys
from time import perf_counter_ns

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path[:0] = [str(ROOT), str(ROOT / "backend")]

from knowterra.interaction import prepare_interaction
from scripts.fixtures.interaction_cases import CASES, bill, contrast


def replay(repeat):
    broken = contrast()
    broken[2].pop(("group-b", 4))
    inputs = [(case.__name__, case(), None) for case in CASES]
    inputs.extend([("q07", bill("q07"), "刻度 0"), ("missing", broken, "来源页")])
    blocks = []
    records = []
    for label, (draft, target, pages), failure in inputs:
        raw = json.dumps(draft)
        elapsed = []
        for _ in range(repeat):
            start = perf_counter_ns()
            outcome = prepare_interaction(raw, target, pages)
            elapsed.append((perf_counter_ns() - start) / 1_000_000)
            if failure:
                if outcome.lab or failure not in (outcome.reason or ""):
                    raise RuntimeError(f"{label}: expected {failure}, got {outcome.reason}")
            elif not outcome.lab:
                raise RuntimeError(f"{label}: {outcome.reason}")
        size = 0
        if outcome.lab:
            blocks.append(outcome.lab.public_payload())
            size = len(json.dumps(blocks[-1], ensure_ascii=False, separators=(",", ":")).encode())
        records.append(dict(case=label, reason=outcome.reason, payload_bytes=size,
                            median_ms=round(median(elapsed), 3),
                            p95_ms=round(sorted(elapsed)[ceil(0.95 * repeat) - 1], 3)))
    return dict(repeat=repeat, measurements=records, blocks=blocks)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repeat", default=20, type=int)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    if args.repeat < 1:
        parser.error("--repeat must be positive")
    report = replay(args.repeat)
    print(f"Offline compilation (n={args.repeat} per input) | median ms | p95 ms | public bytes | result")
    for row in report["measurements"]:
        print(f"{row['case']} | {row['median_ms']} | {row['p95_ms']} | {row['payload_bytes']} | {row['reason'] or 'ok'}")
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
