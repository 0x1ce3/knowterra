"""scripts/cloud_healthcheck.py 的完全离线单元测试。

通过 patch ``urllib.request.urlopen`` 模拟 HTTP 响应，不发起任何真实网络请求。
覆盖：全栈正常、数据库/存储回落、模型未配置（含 --no-require-model）、
网络超时 / HTTP 500 / 非法 JSON 的优雅降级，以及 markdown / json 输出格式。
"""

import contextlib
import importlib.util
import io
import json
import sys
import unittest
import urllib.error
from pathlib import Path
from unittest import mock

# 从仓库根定位被测脚本，避免依赖 scripts 是否为包。
# 必须先注册到 sys.modules：dataclasses 在处理 @dataclass 时会读取
# sys.modules[cls.__module__]，未注册会导致 AttributeError。
_MODULE_PATH = Path(__file__).resolve().parents[2] / "scripts" / "cloud_healthcheck.py"
_spec = importlib.util.spec_from_file_location("cloud_healthcheck", _MODULE_PATH)
healthcheck = importlib.util.module_from_spec(_spec)
sys.modules[_spec.name] = healthcheck
_spec.loader.exec_module(healthcheck)

HOME_HTML = b"<!DOCTYPE html><html><body>KnowTerra</body></html>"
DEFAULT_STATUS = {
    "database_backend": "postgresql",
    "asset_storage_backend": "obs",
    "model_configured": True,
    "model_name": "test-model",
}


def make_response(status, body):
    """构造一个支持上下文管理器与 read()/status/getcode() 的假响应对象。"""

    response = mock.MagicMock()
    response.status = status
    response.getcode.return_value = status
    response.read.return_value = body
    response.__enter__.return_value = response
    response.__exit__.return_value = False
    return response


def make_urlopen(status_payload=None, homepage_body=HOME_HTML, status_body=None,
                 homepage_status=200, status_status=200):
    """返回一个假的 urlopen：按 URL 区分首页与 /api/status。"""

    def _fake(request, timeout=None):
        url = getattr(request, "full_url", str(request))
        if url.endswith("/api/status"):
            body = status_body if status_body is not None else json.dumps(
                status_payload if status_payload is not None else DEFAULT_STATUS
            ).encode("utf-8")
            return make_response(status_status, body)
        return make_response(homepage_status, homepage_body)

    return _fake


def raiser(exc):
    def _fake(request, timeout=None):
        raise exc

    return _fake


def run_main(args):
    """运行 main 并捕获退出码与标准输出。"""

    buffer = io.StringIO()
    with contextlib.redirect_stdout(buffer):
        code = healthcheck.main(args)
    return code, buffer.getvalue()


class CloudHealthcheckTest(unittest.TestCase):
    def test_all_healthy_passes_with_exit_zero(self):
        with mock.patch.object(
            healthcheck.urllib.request, "urlopen", make_urlopen()
        ):
            report = healthcheck.run_healthcheck("http://svc", expect_db="postgresql",
                                                 expect_storage="obs", require_model=True)
            self.assertTrue(report.ok)
            self.assertTrue(all(check.passed for check in report.checks))
            code, _ = run_main(["--url", "http://svc", "--format", "json"])
        self.assertEqual(code, 0)

    def test_database_fallback_to_sqlite_fails(self):
        payload = dict(DEFAULT_STATUS, database_backend="sqlite")
        with mock.patch.object(
            healthcheck.urllib.request, "urlopen", make_urlopen(status_payload=payload)
        ):
            report = healthcheck.run_healthcheck("http://svc", expect_db="postgresql")
            db_check = next(c for c in report.checks if c.name == "数据库后端")
            self.assertFalse(db_check.passed)
            self.assertFalse(report.ok)
            code, _ = run_main(["--url", "http://svc", "--expect-db", "postgresql"])
        self.assertEqual(code, 1)

    def test_storage_fallback_to_local_fails(self):
        payload = dict(DEFAULT_STATUS, asset_storage_backend="local")
        with mock.patch.object(
            healthcheck.urllib.request, "urlopen", make_urlopen(status_payload=payload)
        ):
            report = healthcheck.run_healthcheck("http://svc", expect_storage="obs")
            storage_check = next(c for c in report.checks if c.name == "资源存储后端")
            self.assertFalse(storage_check.passed)
            self.assertFalse(report.ok)
            code, _ = run_main(["--url", "http://svc", "--expect-storage", "obs"])
        self.assertEqual(code, 1)

    def test_model_not_configured_fails_unless_not_required(self):
        payload = dict(DEFAULT_STATUS, model_configured=False)
        with mock.patch.object(
            healthcheck.urllib.request, "urlopen", make_urlopen(status_payload=payload)
        ):
            report = healthcheck.run_healthcheck("http://svc", require_model=True)
            model_check = next(c for c in report.checks if c.name == "模型配置")
            self.assertFalse(model_check.passed)
            self.assertFalse(report.ok)
            code_required, _ = run_main(["--url", "http://svc"])

            report_off = healthcheck.run_healthcheck("http://svc", require_model=False)
            self.assertTrue(report_off.ok)
            code_optional, _ = run_main(["--url", "http://svc", "--no-require-model"])
        self.assertEqual(code_required, 1)
        self.assertEqual(code_optional, 0)

    def test_timeout_is_graceful(self):
        with mock.patch.object(
            healthcheck.urllib.request, "urlopen", raiser(TimeoutError("timed out"))
        ):
            report = healthcheck.run_healthcheck("http://svc")
            self.assertFalse(report.ok)
            for check in report.checks:
                self.assertFalse(check.passed)
            code, _ = run_main(["--url", "http://svc"])
        self.assertEqual(code, 1)

    def test_http_500_is_graceful(self):
        error = urllib.error.HTTPError("http://svc/api/status", 500, "Server Error", {}, None)
        with mock.patch.object(
            healthcheck.urllib.request, "urlopen", raiser(error)
        ):
            report = healthcheck.run_healthcheck("http://svc")
            self.assertFalse(report.ok)
            code, _ = run_main(["--url", "http://svc"])
        self.assertEqual(code, 1)

    def test_invalid_json_is_graceful(self):
        with mock.patch.object(
            healthcheck.urllib.request,
            "urlopen",
            make_urlopen(status_body=b"this-is-not-json"),
        ):
            report = healthcheck.run_healthcheck("http://svc")
            status_check = next(c for c in report.checks if c.name == "状态接口")
            self.assertFalse(status_check.passed)
            self.assertIn("JSON", status_check.detail)
            self.assertFalse(report.ok)
            code, _ = run_main(["--url", "http://svc"])
        self.assertEqual(code, 1)

    def test_markdown_and_json_render(self):
        report = healthcheck.HealthReport(
            base_url="http://svc",
            checks=[
                healthcheck.CheckResult("首页可访问", True, 12.0, "HTTP 200"),
                healthcheck.CheckResult("状态接口", True, 3.0, "JSON"),
                healthcheck.CheckResult("数据库后端", False, None, "实际 sqlite"),
            ],
        )
        markdown = healthcheck.render_markdown(report)
        self.assertIn("| 检查项 | 状态 | 耗时/详情 |", markdown)
        self.assertIn("| 首页可访问 | PASS |", markdown)
        self.assertIn("| 数据库后端 | FAIL |", markdown)

        payload = json.loads(healthcheck.render_json(report))
        self.assertFalse(payload["ok"])
        self.assertEqual(payload["total"], 3)
        self.assertEqual(payload["passed"], 2)
        self.assertEqual(payload["failed"], 1)
        self.assertEqual(payload["checks"][0]["status"], "PASS")
        self.assertEqual(payload["checks"][2]["status"], "FAIL")

    def test_homepage_without_html_marker_fails(self):
        with mock.patch.object(
            healthcheck.urllib.request,
            "urlopen",
            make_urlopen(homepage_body=b"plain text only"),
        ):
            result = healthcheck.check_homepage("http://svc")
        self.assertFalse(result.passed)
        self.assertIn("HTML", result.detail)


if __name__ == "__main__":
    unittest.main()