#!/usr/bin/env python3
"""KnowTerra 云端全栈健康巡检脚本。

仅依赖 Python 3.11+ 标准库，用于在华为云线上部署（ECS / CCE）验收时快速巡检：
  1) 首页静态资源是否可访问（HTTP 200 且返回 HTML）；
  2) ``/api/status`` 是否可访问且返回合法 JSON，并校验数据库后端、资源存储后端与模型配置。

设计原则：
  * 所有网络 / 解析异常都被捕获并转成清晰的失败原因，绝不抛出未捕获异常堆栈；
  * 输出不包含任何密钥或环境变量值；
  * 全部通过返回退出码 0，任一失败返回退出码 1，可直接接入 CodeArts Build 作为发布门禁。
"""

from __future__ import annotations

import argparse
import json
import sys
import time
import urllib.error
import urllib.request
from dataclasses import dataclass, field
from typing import Optional

USER_AGENT = "knowterra-cloud-healthcheck/1.0"
DEFAULT_URL = "http://127.0.0.1:8765"
HTML_MARKERS = ("<html", "<!doctype html")


@dataclass
class CheckResult:
    """单个巡检项的结果。"""

    name: str
    passed: bool
    elapsed_ms: Optional[float] = None
    detail: str = ""

    @property
    def status(self) -> str:
        return "PASS" if self.passed else "FAIL"

    def to_dict(self) -> dict:
        return {
            "name": self.name,
            "status": self.status,
            "passed": self.passed,
            "elapsed_ms": None if self.elapsed_ms is None else round(self.elapsed_ms, 1),
            "detail": self.detail,
        }


@dataclass
class HealthReport:
    """整份巡检报告。"""

    base_url: str
    checks: list[CheckResult] = field(default_factory=list)
    status_data: Optional[dict] = None

    @property
    def ok(self) -> bool:
        return bool(self.checks) and all(check.passed for check in self.checks)

    @property
    def status(self) -> str:
        return "PASS" if self.ok else "FAIL"

    @property
    def total(self) -> int:
        return len(self.checks)

    @property
    def passed(self) -> int:
        return sum(1 for check in self.checks if check.passed)

    @property
    def failed(self) -> int:
        return self.total - self.passed


def normalize_url(url: str) -> str:
    """去除首尾空白与末尾斜杠，保留内部路径。"""

    cleaned = (url or "").strip().rstrip("/")
    if not cleaned:
        raise ValueError("目标服务地址不能为空")
    return cleaned


def _elapsed_ms(start: float) -> float:
    return (time.perf_counter() - start) * 1000.0


def _decode_body(body: bytes) -> str:
    if isinstance(body, bytes):
        return body.decode("utf-8", errors="replace")
    return str(body)


def _error_detail(exc: BaseException) -> str:
    """把网络 / 超时异常转成不含敏感信息的中文说明。"""

    if isinstance(exc, urllib.error.HTTPError):
        return f"HTTP {exc.code}"
    if isinstance(exc, urllib.error.URLError):
        reason = exc.reason
        text = str(reason)
        if isinstance(reason, TimeoutError) or "timed out" in text.lower():
            return "请求超时"
        return f"网络错误: {text}"
    if isinstance(exc, TimeoutError):
        return "请求超时"
    return f"请求失败: {type(exc).__name__}"


def _http_get(url: str, timeout: float) -> tuple[int, bytes]:
    """执行一次 GET，返回 (状态码, 响应体字节)。异常向上抛出由调用方处理。"""

    request = urllib.request.Request(url, method="GET", headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        status = getattr(response, "status", None)
        if status is None:
            status = response.getcode()
        body = response.read()
    return int(status), body


def check_homepage(base_url: str, timeout: float = 5.0) -> CheckResult:
    """检查 1：首页可访问且返回 HTML 特征。"""

    url = f"{base_url}/"
    start = time.perf_counter()
    try:
        status, body = _http_get(url, timeout)
    except Exception as exc:  # noqa: BLE001 - 巡检不得抛出未捕获异常
        return CheckResult("首页可访问", False, _elapsed_ms(start), _error_detail(exc))
    elapsed = _elapsed_ms(start)
    if status != 200:
        return CheckResult("首页可访问", False, elapsed, f"HTTP {status}")
    text = _decode_body(body).lower()
    if any(marker in text for marker in HTML_MARKERS):
        return CheckResult("首页可访问", True, elapsed, "HTTP 200，含 HTML 特征")
    return CheckResult("首页可访问", False, elapsed, "HTTP 200，但响应体缺少 HTML 特征")


def check_status_endpoint(
    base_url: str, timeout: float = 5.0
) -> tuple[CheckResult, Optional[dict]]:
    """检查 2 的传输层：GET /api/status 并解析 JSON。返回 (结果, 数据或 None)。"""

    url = f"{base_url}/api/status"
    start = time.perf_counter()
    try:
        status, body = _http_get(url, timeout)
    except Exception as exc:  # noqa: BLE001
        return CheckResult("状态接口", False, _elapsed_ms(start), _error_detail(exc)), None
    elapsed = _elapsed_ms(start)
    if status != 200:
        return CheckResult("状态接口", False, elapsed, f"HTTP {status}"), None
    try:
        data = json.loads(_decode_body(body))
    except (json.JSONDecodeError, UnicodeDecodeError):
        return CheckResult("状态接口", False, elapsed, "响应不是合法 JSON"), None
    if not isinstance(data, dict):
        return CheckResult("状态接口", False, elapsed, "JSON 顶层不是对象"), None
    return CheckResult("状态接口", True, elapsed, "HTTP 200，JSON 解析成功"), data


def evaluate_backend(actual: object, expected: str) -> tuple[bool, str]:
    """校验某个后端标识是否符合期望（any 表示不作限制）。"""

    shown = actual if actual not in (None, "") else "缺失"
    if expected == "any":
        return True, f"实际 {shown}（不作限制）"
    return actual == expected, f"实际 {shown}｜期望 {expected}"


def evaluate_model(data: dict, require_model: bool) -> tuple[bool, str]:
    """校验 model_configured（及展示 model_name）。"""

    configured = data.get("model_configured")
    name = data.get("model_name") or "（未提供）"
    if not require_model:
        return True, f"model_configured={configured}（未强制）｜model_name={name}"
    if configured is True:
        return True, f"model_configured=True｜model_name={name}"
    return False, f"model_configured={configured}｜model_name={name}"


def run_healthcheck(
    base_url: str,
    timeout: float = 5.0,
    expect_db: str = "postgresql",
    expect_storage: str = "obs",
    require_model: bool = True,
) -> HealthReport:
    """执行全部巡检项并返回结构化报告。"""

    base_url = normalize_url(base_url)
    report = HealthReport(base_url=base_url)

    report.checks.append(check_homepage(base_url, timeout))

    status_check, data = check_status_endpoint(base_url, timeout)
    report.checks.append(status_check)

    if data is None:
        reason = "无法读取 /api/status"
        report.checks.append(CheckResult("数据库后端", False, None, reason))
        report.checks.append(CheckResult("资源存储后端", False, None, reason))
        report.checks.append(CheckResult("模型配置", False, None, reason))
    else:
        report.status_data = data
        db_ok, db_detail = evaluate_backend(data.get("database_backend"), expect_db)
        report.checks.append(CheckResult("数据库后端", db_ok, None, db_detail))
        storage_ok, storage_detail = evaluate_backend(
            data.get("asset_storage_backend"), expect_storage
        )
        report.checks.append(CheckResult("资源存储后端", storage_ok, None, storage_detail))
        model_ok, model_detail = evaluate_model(data, require_model)
        report.checks.append(CheckResult("模型配置", model_ok, None, model_detail))

    return report


def _format_cell_time_detail(check: CheckResult) -> str:
    if check.elapsed_ms is None:
        return check.detail
    return f"{check.elapsed_ms:.1f} ms ｜ {check.detail}"


def render_markdown(report: HealthReport) -> str:
    lines = [
        "### KnowTerra 云端全栈健康巡检",
        "",
        f"- 目标地址：{report.base_url}",
        f"- 总体结果：{report.status}（{report.passed}/{report.total} 通过）",
        "",
        "| 检查项 | 状态 | 耗时/详情 |",
        "| --- | --- | --- |",
    ]
    for check in report.checks:
        lines.append(
            f"| {check.name} | {check.status} | {_format_cell_time_detail(check)} |"
        )
    return "\n".join(lines)


def render_json(report: HealthReport) -> str:
    payload = {
        "base_url": report.base_url,
        "ok": report.ok,
        "status": report.status,
        "total": report.total,
        "passed": report.passed,
        "failed": report.failed,
        "checks": [check.to_dict() for check in report.checks],
    }
    return json.dumps(payload, ensure_ascii=False, indent=2)


def render_text(report: HealthReport) -> str:
    lines = [f"KnowTerra 云端全栈健康巡检：{report.base_url}"]
    for check in report.checks:
        lines.append(f"[{check.status}] {check.name} — {_format_cell_time_detail(check)}")
    lines.append(f"总体结果：{report.status}（{report.passed}/{report.total} 通过）")
    return "\n".join(lines)


def render(report: HealthReport, fmt: str) -> str:
    if fmt == "json":
        return render_json(report)
    if fmt == "text":
        return render_text(report)
    return render_markdown(report)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="cloud_healthcheck.py",
        description="KnowTerra 云端全栈健康巡检（标准库实现，可用于发布门禁）。",
    )
    parser.add_argument(
        "--url",
        default=DEFAULT_URL,
        help=f"待检测的 KnowTerra 服务根地址（默认 {DEFAULT_URL}，自动去除末尾斜杠）。",
    )
    parser.add_argument(
        "--timeout",
        type=float,
        default=5.0,
        help="单次 HTTP 请求超时秒数（默认 5.0）。",
    )
    parser.add_argument(
        "--expect-db",
        choices=["sqlite", "postgresql", "any"],
        default="postgresql",
        help="期望的 database_backend（默认 postgresql）。",
    )
    parser.add_argument(
        "--expect-storage",
        choices=["local", "obs", "any"],
        default="obs",
        help="期望的 asset_storage_backend（默认 obs）。",
    )
    model_group = parser.add_mutually_exclusive_group()
    model_group.add_argument(
        "--require-model",
        dest="require_model",
        action="store_true",
        default=True,
        help="要求 model_configured 为 True（默认开启）。",
    )
    model_group.add_argument(
        "--no-require-model",
        dest="require_model",
        action="store_false",
        help="不要求 model_configured 为 True。",
    )
    parser.add_argument(
        "--format",
        choices=["text", "markdown", "json"],
        default="markdown",
        help="输出格式（默认 markdown）。",
    )
    return parser


def main(argv: Optional[list[str]] = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        report = run_healthcheck(
            base_url=args.url,
            timeout=args.timeout,
            expect_db=args.expect_db,
            expect_storage=args.expect_storage,
            require_model=args.require_model,
        )
    except Exception as exc:  # noqa: BLE001 - 兜底，避免未捕获堆栈
        print(f"巡检失败：{type(exc).__name__}: {exc}", file=sys.stderr)
        return 1
    print(render(report, args.format))
    return 0 if report.ok else 1


if __name__ == "__main__":
    raise SystemExit(main())