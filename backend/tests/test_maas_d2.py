"""D.2 offline regressions distilled from provider responses."""
import json
from unittest import TestCase
from unittest.mock import patch

from backend.knowterra import model
from backend.knowterra.lesson_generation import _decode_evidence
from backend.knowterra.lesson_script import Beat, _normalize_beats
from test_semantic_outline import deck, draft, node


class LiveRegressions(TestCase):
    def test_rejoin_metadata_only(self):
        prefix = '{"facts":[{"id":"x"}]}'
        raw = prefix + ',"prerequisites":["a"],"likely_confusions":[]}'
        self.assertEqual(_decode_evidence(raw), dict(facts=[dict(id="x")], prerequisites=["a"], likely_confusions=[]))
        for tail in (',"facts":[]}', ',"prerequisites":[],"prerequisites":[]}', '\n修正说明', '{}'):
            with self.assertRaises(ValueError):
                _decode_evidence(prefix + tail)

    def test_five_beats_keep_both_goals_and_origins(self):
        def normalize(long):
            beats = [Beat(action=a, purpose=a if not long else a * 15, fact_ids=[a],
                          source_refs=[dict(material_id="book", page=i)])
                     for i, a in enumerate(["hook", "intuition", "formal", "demo", "counter", "close"], 1)]
            return _normalize_beats(beats, 5, verified_plan=True)
        short = normalize(False)
        self.assertEqual(len(short), 5)
        self.assertEqual(short[1].purpose, "intuition，formal")
        self.assertEqual(short[1].fact_ids, ["intuition", "formal"])
        self.assertEqual([r.page for r in short[1].source_refs], [2, 3])
        self.assertEqual(len(normalize(True)), 6)

    def test_bracketed_ids_must_still_belong_to_this_unit(self):
        unit = model.teaching_units(model._build_material_source_index([deck("压缩数据")])[0])[0]
        for label in ("[来源 1]", "[来源 2]", "来源 1 与 2", True):
            raw = draft(node("zip", "数据压缩", [label]))
            del raw["regions"][0]["summary"]
            with patch.object(model, "complete", return_value=json.dumps(raw)) as call:
                def generate():
                    return model._request_outline(model.Settings(), [], unit.pages, unit=unit, per_file=True)
                if label == "[来源 1]":
                    self.assertEqual(generate()._nodes_by_id()["zip"].source_pages, [1])
                    self.assertEqual(call.call_count, 1)
                else:
                    with self.assertRaises(model.ModelError):
                        generate()

    def test_long_unit_needs_a_real_owner_for_the_last_page(self):
        mat = deck("Chapter 4 Encoding", *[f"数据压缩练习 {i}" for i in range(12)])
        unit = model.teaching_units(model._build_material_source_index([mat])[0])[0]
        initial = draft(node("zip", "数据压缩", list(range(1, 14)), "section", "ch4"))
        followup = dict(region="r", id="check", title="解压验证", summary="验证数据", parent_id="zip")
        for page in (13, 99):
            correction = {"add": [dict(followup, source_pages=[page])]}
            with patch.object(model, "complete", side_effect=[json.dumps(initial), json.dumps(correction)]):
                def generate():
                    return model._request_outline(model.Settings(), [], unit.pages, unit=unit, per_file=True)
                if page == 13:
                    nodes = generate()._nodes_by_id()
                    self.assertEqual(nodes["check"].source_pages, [13])
                    self.assertEqual(nodes["zip"].parent_id, "ch4")
                else:
                    with self.assertRaises(model.ModelError):
                        generate()
