"""Source extraction tests. Only an independently compiled target may enable feedback."""
import json
import unittest

from knowterra.interaction import prepare_interaction, proposal_context
from knowterra.interaction_numeric import numeric_target


def case(quote="y=2*x+1；0≤x≤4", *, x=("x", ""), y=("y", ""), **patch):
    data = dict(kind="range", input=dict(label=x[0], unit=x[1]), output=dict(label=y[0], unit=y[1]),
                lower="0", upper="4", step="1", precision=2)
    data.update(patch)
    source = dict(material_id="sample", id="s1", page=3, quote=quote)
    spec = dict(id="goal", title="沿横轴移动", goal="比较每一步改变了多少。", sources=[source], evidence=data)
    return spec, {("sample", 3): "例题\n" + quote + "\n" + "观察每次变化。" * 50}


def action(expr, initial="0", target="2", observe="value"):
    return json.dumps(dict(kind="range", target_id="goal", expression=expr,
                           initial=initial, target=target, observe=observe))


class NumericEvidenceTests(unittest.TestCase):
    def test_rounding_cannot_change_the_verdict_or_mask_an_altered_formula(self):
        for divisor in (3, 4):
            formula = ["div", "x", divisor]
            spec, pages = case(f"y=x/{divisor}；0≤x≤4")
            target = numeric_target(spec, pages)
            self.assertTrue(prepare_interaction(action(formula), target, pages).check("increase"))
            for start in (0, 1):
                result = prepare_interaction(action(formula, str(start), str(start + 2), "increments"), target, pages)
                if divisor == 3:
                    self.assertIn("舍入", result.reason)
                    self.assertIsNone(result.lab)
                else:
                    self.assertTrue(result.check("equal"))
            altered = ["add", formula, 0.00001]
            self.assertIsNone(prepare_interaction(action(altered), target, pages).lab)

    def test_formula_and_proposal_agree_only_when_every_reading_matches(self):
        for quote in ("y=2*x+1；0≤x≤4", "y=2x+1，x∈[0,4]", "0 <= x <= 4\ny = 1 + 2 × x"):
            with self.subTest(quote=quote):
                spec, pages = case(quote)
                target = numeric_target(spec, pages)
                self.assertEqual(target.evidence.readings, dict(zip("01234", ["1.00", "3.00", "5.00", "7.00", "9.00"])))
                context = proposal_context(target)
                self.assertNotIn("readings", context["axis"])
                self.assertNotIn("reference", context["axis"])
                expr = ["add", 1, ["mul", 2, "x"]]
                self.assertTrue(prepare_interaction(action(expr), target, pages).check("increase"))
                self.assertTrue(prepare_interaction(action(expr, observe="increments"), target, pages).check("equal"))
                # Values at both ends and prediction points 0 and 2 still pass, but tick 3 is wrong.
                stale = ["add", expr, ["max", 0, ["min", ["sub", "x", 2], ["sub", 4, "x"]]]]
                failed = prepare_interaction(action(stale), target, pages)
                self.assertIn("刻度 3", failed.reason)
                self.assertIsNone(failed.check("increase"))

    def test_equation_with_bound_units_preserves_signed_decimals_and_operator_order(self):
        spec, pages = case("s(m) = -0.25 + 3 × (t(s) + 1) ÷ 2；-1≤t≤1", x=("t", "s"), y=("s", "m"),
                           lower="-1", upper="1", step="0.5")
        target = numeric_target(spec, pages)
        self.assertEqual(target.evidence.readings["-1"], "-0.25")
        self.assertEqual(target.evidence.readings["0.5"], "2.00")
        outcome = prepare_interaction(action(["add", 1.25, ["mul", "x", 1.5]], "-1", "1"), target, pages)
        self.assertTrue(outcome.check("increase"))
        self.assertIn("-0.25 m", outcome.lab.public_payload()["checkpoint"]["explanation"])
        for axis, wrong in (("input", "ms"), ("output", "km"), ("input", "")):
            with self.subTest(axis=axis, wrong=wrong):
                axes = spec["evidence"]
                previous = axes[axis]["unit"]
                axes[axis]["unit"] = wrong
                with self.assertRaises(ValueError):
                    numeric_target(spec, pages)
                axes[axis]["unit"] = previous

    def test_equation_breaks_are_derived_and_require_both_neighbors(self):
        quote = "y = 0.5*min(x,2) + 0.8*max(0,x-2)；0≤x≤4"
        target = numeric_target(*case(quote))
        self.assertEqual(target.evidence.breaks, ["2"])
        self.assertEqual(target.evidence.readings["3"], "1.80")
        self.assertEqual(numeric_target(*case(quote, breaks=["2.0"])), target)
        for bad in (case(quote, breaks=["3"]), case(quote, step="4"),
                    case(quote.replace(",2)", ",2.5)")), case(quote.replace("min(x", "min(2*x"))):
            with self.assertRaises(ValueError):
                numeric_target(*bad)

    def test_explicit_measurements_do_not_interpolate_or_guess_units(self):
        for table in ("|时间（s）|路程（m）|\n|---|---|\n|0|0|\n|1|3|\n|2|6|",
                      "时间[s]\t路程[m]\n0\t0\n1\t3\n2\t6", "时间(s) 路程(m)\n0 0\n1 3\n2 6"):
            spec, pages = case(table, x=("时间", "s"), y=("路程", "m"), upper="2")
            target = numeric_target(spec, pages)
            self.assertEqual(target.evidence.readings, {"0": "0", "1": "3", "2": "6"})
            result = prepare_interaction(action(["mul", 3, "x"]), target, pages)
            self.assertTrue(result.check("increase"))
            spec["evidence"]["output"]["unit"] = "km"
            with self.assertRaises(ValueError):
                numeric_target(spec, pages)

    def test_bad_rows_missing_ticks_outside_rows_and_unproved_breaks_are_not_graded(self):
        table = "x,y\n0,0\n1,0.125\n2,0.250"
        good = case(table, upper="2", precision=3)
        self.assertEqual(numeric_target(*good).evidence.readings["1"], "0.125")
        for altered in (table.replace("1,0.125\n", ""), table.replace("1,0.125", "0,0.125"),
                        table.replace("0.125", "NaN"), table.replace("0.125", "0.125,8")):
            with self.assertRaises(ValueError):
                numeric_target(*case(altered, upper="2", precision=3))
        for patch in (dict(precision=2), dict(step="0.5"), dict(breaks=["1"])):
            options = {"precision": 3, "upper": "2", **patch}
            with self.assertRaises(ValueError):
                numeric_target(*case(table, **options))
        with self.assertRaises(ValueError):
            numeric_target(good[0], {("sample", 3): table + "\n3,0.375"})

    def test_wrong_material_page_duplicate_source_or_conflicting_definition_is_rejected(self):
        spec, pages = case()
        right = pages["sample", 3]
        self.assertEqual(numeric_target(spec, pages).sources[0].page, 3)
        for invalid in ({("sample", 2): right}, {("other", 3): right},
                        {("sample", 3): right * 2}, {("sample", 3): right + "\ny=2*x-1；0≤x≤4"},
                        {("sample", 3): "实际并非" + spec["sources"][0]["quote"]},
                        {("sample", 3): spec["sources"][0]["quote"] + " 是错误公式"}):
            with self.assertRaises(ValueError):
                numeric_target(spec, invalid)

    def test_only_original_explicit_supported_expressions_are_executable(self):
        # The source contains the equation literally. The model cannot swap it for a reference program.
        self.assertEqual(numeric_target(*case("y=(x*x)/(2+2)；0≤x≤4")).evidence.readings["4"], "4.00")
        for quote in ("y=2*x+1", "y=3*x；0<x≤4", "y=x；0≤x≤6", "y=x；0≤a≤4",
                      "y=1/(x-2)；0≤x≤4", "y=2*x**2；0≤x≤4", "y=2*x+z；0≤x≤4",
                      "y=(2*x；0≤x≤4", "y=1/2x；0≤x≤4", "y=abs(x)；0≤x≤4",
                      "y=__import__('os')；0≤x≤4", "y=2-2；0≤x≤4", "y=x-x；0≤x≤4"):
            with self.subTest(quote=quote), self.assertRaises(ValueError):
                numeric_target(*case(quote))
        for extra in (dict(readings={"0": "1", "4": "9"}), dict(reference=["mul", 2, "x"]),
                      dict(step="0.001"), dict(lower="1"), dict(precision=9)):
            with self.assertRaises(ValueError):
                numeric_target(*case(**extra))
