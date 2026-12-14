import json
import unittest
from unittest.mock import patch

from knowterra.lesson_checks import inspect_page
from knowterra.lesson_derivations import topology_error
from knowterra.lesson_transfer import validate_links, review_errors
from knowterra.lesson_verification import Verification
from knowterra.schema import GenerationStats, LessonPage
from knowterra.model import Settings


class SubjectReview(unittest.TestCase):
    def test_explicit_claims(self):
        for valid, invalid in [
            ("取 a=(0,0,xy)，rot rot a=(0,0,0)", "取 a=(0,0,xy)，rot rot a=(0,0,−2y)"),
            ("取 F=(0,yz,x²)，curl curl F=(0,0,-1)", "取 F=(0,yz,x²)，curl curl F=(0,0,-2)"),
            ("f 只要求连续，因此可以对其原函数求导", "f 只要求连续，因此可以对 f 求导"),
            ("位于原点的点电荷在原点以外旋度为零", "位于原点的点电荷在原点处旋度为零"),
        ]:
            for text, expected in ((valid, False), (invalid, True)):
                page = LessonPage(id="demo", kind="demo", title="推导", introduction=text)
                self.assertEqual(any(x.rule == "学科推导" for x in inspect_page(page, {})), expected, text)
        stem = "贯穿管道能否阻止闭曲面收缩？"
        self.assertTrue(topology_error(stem, "管道相当于一个空洞。"))
        self.assertFalse(topology_error(stem, "贯通孔与封闭内腔不同。"))

    def test_assess_real_decision(self):
        stem = "风速仪贴围栏测量，探头全部朝外，哪一份通量报告可信？"
        links = [dict(fact="贴围栏测量", means="整个边界"), dict(fact="朝外", means="外法向")]
        proof = dict(links=links, change="全部反向，通量符号相反")
        validate_links(proof, stem)
        for invalid in [[], links[:1]*2, [links[0], dict(fact="朝内", means="负方向")]]:
            with self.assertRaises(ValueError):
                validate_links(dict(proof, links=invalid), stem)
        row = dict(valid=True, reason="边界方向一致")
        self.assertEqual(review_errors(dict(reviews=[row]), 1), [])
        self.assertEqual(review_errors(dict(reviews=[dict(row, valid=False)]), 1), [(0, row["reason"])])
        with self.assertRaises(ValueError):
            review_errors(dict(reviews=[]), 1)

    def test_borrow_only_allowed_definition_and_attach_it(self):
        page = LessonPage(id="close", kind="close", title="节拍", introduction="两个八分音符合计必然为一拍。",
                          sources=[dict(material_id="a", page=2)])
        raw = dict(decision="pass", basis="两个半拍合为一拍", evidence="八分音符合计",
                   checks=[dict(case="两个半拍", result="合计为一拍", supported=True)], replacement="")
        for material, expected in [("b", False), ("a", True)]:
            sample = page.model_copy(deep=True)
            with patch("knowterra.lesson_verification.supports_maas_lesson_streaming", return_value=True), \
                    patch("knowterra.lesson_verification.complete", return_value=json.dumps(raw)):
                v = Verification(Settings(model="m", url="https://example.com", key="secret"), GenerationStats(), [])
                result = v.verify_application([sample], {("a", 2): "节奏组合", (material, 3): "两个八分音符合计一拍"}, "节拍")
            self.assertEqual(result, expected)
            self.assertEqual([ref.page for ref in sample.sources], [2, 3] if expected else [2])
