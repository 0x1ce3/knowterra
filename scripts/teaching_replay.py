"""Reproduce previously observed teaching errors offline. No app, DB or model imports."""

import argparse
from collections import Counter
from hashlib import sha256
import json
from pathlib import Path
import statistics
import subprocess
import sys
from time import perf_counter

ROOT = Path(__file__).resolve().parents[1]
if __name__ == "__main__":
    sys.path.insert(0, str(ROOT))

from scripts.fixtures import teaching_sources as sources

DIRECTORY = ROOT / "scripts/fixtures/teaching_interview"
ARCHIVE_HASH = "134c014c4e2802e97b7d4c6fb42c39b8fdcdcf622bc7cfe04b20421138b17bb9"

# Expected outcomes are used only after the observations have been computed.
BASELINE = {
    "q02": "wrong_direction", "q03": "wrong_direction", "q04": "abstain",
    "q05": "pass", "q06": "wrong_maximum", "q07": "wrong_calculation",
    "q08": "missing_conditions", "q09/q02": "wrong_direction", "q09/q03": "wrong_direction",
    "q10/q06": "pass", "q11": "pass",
    "caller-active": "pass", "caller-passive": "pass", "before-ask": "pass",
    "window-explained": "pass", "two-rates": "pass",
}


def archive(directory=DIRECTORY):
    text = (directory / "responses.json").read_text(encoding="utf-8")
    if sha256(text.encode()).hexdigest() != ARCHIVE_HASH:
        raise ValueError("访谈记录与已冻结样本不符")
    packet = json.loads(text)
    for item in packet["samples"].values():
        if "image" in item and sha256((directory / item["image"]).read_bytes()).hexdigest() != item["sha256"]:
            raise ValueError("原图与已冻结样本不符")
    return packet


def replay(drafts):
    """Run the same probes across originals, actual repairs and labeled, offline controls."""
    cases = []

    def record(group, key, observation):
        cases.append({"group": group, "case": key, **observation})

    for second, key in enumerate(("q02", "q03")):
        record("initial", key, sources.trace(drafts[key], second=second))
    record("initial", "q04", sources.trace(drafts["q04"], image=False))
    record("initial", "q05", sources.scale(drafts["q05"]))
    record("initial", "q06", sources.window(drafts["q06"]))
    record("initial", "q07", sources.tariff(drafts["q07"], sources.BASIC))
    record("initial", "q08", sources.observe(drafts["q08"]))

    # q09 is one revision for both diagrams, not two model calls. q10 is text-only.
    for key, fields in (("q09", {"ask", "answer_key"}), ("q10", {"feedback"})):
        if set(drafts[key]) != fields:
            raise ValueError(f"{key} 修改了修订范围外的字段")
    for second, key in enumerate(("q02", "q03")):
        record("revision", f"q09/{key}", sources.trace(drafts[key] | drafts["q09"], second=second))
    record("revision", "q10/q06", sources.window(drafts["q06"] | drafts["q10"]))
    record("revision", "q11", sources.tariff(drafts["q11"], sources.PIECEWISE))

    # Controls test the same failure locations; no changes to the archived replies.
    record("control", "caller-active", sources.trace(drafts["q02"] | {
        "ask": "想象你要在每张递归便签上标出它的直接来源。刚刚输出 K，等输出 P 的时候，谁直接调用 P？"}))
    record("control", "caller-passive", sources.trace(drafts["q03"] | {
        "ask": "先把手指放在刚刚输出的 K 上。沿图追踪调用栈，P 被哪个结点直接调用？"}, second=True))
    record("control", "before-ask", sources.observe(drafts["q08"], before=[
        {"kind": "context", "text": drafts["q08"]["steps"][1]["action"]}]))
    record("control", "window-explained", sources.window(drafts["q06"] | {
        "feedback": "别把窗口宽度 0.25 和曲线下的面积混在一起。窗口右移时，覆盖范围不变，但高度越来越大。"
                    "窗口概率最大值为0.4375。密度在右端等于 2，它是曲线的高度。"}))
    charge = drafts["q07"]
    var = charge["controls"][0]["id"]
    # Entire charge at the lower rate plus the surcharge on excess usage.
    corrected = ["add", ["mul", var, 0.5], ["mul", 0.3, ["max", 0, ["sub", var, 100]]]]
    record("control", "two-rates", sources.tariff(charge | {
        "outputs": [charge["outputs"][0] | {"expr": corrected}]}, sources.PIECEWISE))
    return cases


def summarize(cases):
    observed = {row["case"]: row["status"] for row in cases}
    diff = {k: [BASELINE.get(k), observed.get(k)] for k in sorted(observed.keys() | BASELINE.keys())
            if BASELINE.get(k) != observed.get(k)}
    if len(cases) != len(observed):
        raise ValueError("重复的回放编号")
    groups = {group: dict(Counter(c["status"] for c in cases if c["group"] == group))
              for group in ("initial", "revision", "control")}
    return {"groups": groups, "drift": diff}


def report(repeat):
    packet = archive()
    samples = packet["samples"]
    drafts = {k: json.loads(v["response"]) for k, v in samples.items()}
    timings = []
    for _ in range(repeat):
        started = perf_counter()
        cases = replay(drafts)
        timings.append((perf_counter() - started) * 1000)
        if len(timings) == 1:
            first = cases
        elif cases != first:
            raise ValueError("重复回放结果发生变化")
    revision = subprocess.run(["git", "rev-parse", "HEAD"], cwd=ROOT, capture_output=True, text=True)
    return {
        "source_commit": packet["commit"], "source_sha256": ARCHIVE_HASH,
        "checkout": revision.stdout.strip() if revision.returncode == 0 else None,
        "model": packet["model"], "archived_calls": len(samples),
        "archived_tokens": sum(x["total_tokens"] for x in samples.values()),
        "archived_seconds": round(sum(x["seconds"] for x in samples.values()), 2),
        "live_calls": 0, "runs": repeat, "local_replay_ms": {
            "median": round(statistics.median(timings), 3), "max": round(max(timings), 3),
            "samples": [round(value, 3) for value in timings]},
        "cases": cases, **summarize(cases),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, help="可选的 JSON 回放报告路径")
    parser.add_argument("--repeat", type=int, default=1)
    args = parser.parse_args()
    if not 1 <= args.repeat <= 100:
        parser.error("--repeat 取 1 至 100")
    result = report(args.repeat)
    for row in result["cases"]:
        grid = f"  grid={row['passed']}/{row['tested']}" if "tested" in row else ""
        print(f"{row['group']:8} {row['case']:16} {row['status']}{grid}")
    timings = result["local_replay_ms"]
    print("offline replay (ms)", result["runs"], "run(s)", "median", timings["median"],
          "max", timings["max"], "live calls:", result["live_calls"])
    print("baseline drift:", result["drift"])
    if args.out:
        if args.out.suffix.lower() != ".json" or args.out.resolve().is_relative_to(DIRECTORY.resolve()):
            parser.error("请选择样本目录以外的 JSON 报告路径")
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return int(bool(result["drift"]))


if __name__ == "__main__":
    sys.exit(main())
