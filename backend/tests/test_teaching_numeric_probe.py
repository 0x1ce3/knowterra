"""The offline numerical probes accept only whitelisted, bounded JSON expressions."""
import math
import unittest

from scripts.teaching_numeric_probe import check_samples, evaluate

OPS = frozenset({"add", "sub", "mul", "div"})


class TeachingNumericProbeTests(unittest.TestCase):
    def test_valid_expression_and_out_of_catalog_operations(self):
        expr = ["max", 0, ["sub", "seconds", 60]]
        for value in (0, 59.99, 60, 60.01, 160):
            with self.subTest(value=value):
                self.assertAlmostEqual(evaluate(expr, {"seconds": value}, ops=OPS | {"max"}),
                                       value - 60 if value > 60 else 0)
        with self.assertRaises(ValueError):
            evaluate(expr, {"seconds": 50}, ops=OPS)
        with self.assertRaises(ValueError):
            evaluate(["unknown", 2, 3], {}, ops=OPS | {"unknown"})

    def test_invalid_or_unsafe_input_never_runs_as_code(self):
        self.assertEqual(evaluate(["div", ["mul", "x", 3], -2], {"x": 4}, ops=OPS), -6)
        for expr in (None, True, "x + 1", "input()", "unbound", {"id": "x"}, ["div", 1, 0],
                     ["add", 1], ["sub", 0, 1, 2], [["add"], 1, 2], ["mul", 1e308, 1e308],
                     math.inf, math.nan, 10**400, ["add", "x", False]):
            with self.subTest(expr=expr), self.assertRaises(ValueError):
                evaluate(expr, {"x": 1}, ops=OPS)

    def test_limits_permit_long_valid_inputs(self):
        expr = "temperature"
        for _ in range(15):
            expr = ["add", 1, expr]
        self.assertEqual(evaluate(expr, {"temperature": 2}, ops=OPS), 17)
        with self.assertRaises(ValueError):
            evaluate(["sub", expr, 2], {"temperature": 2}, ops=OPS)
        balanced = 1
        for _ in range(8):
            balanced = ["add", balanced, balanced]
        self.assertEqual(evaluate(balanced, {}, ops=OPS), 256)
        with self.assertRaises(ValueError):
            evaluate(["add", balanced, balanced], {}, ops=OPS)

    def test_empty_grids_missing_outputs_duplicates_and_dimension_mismatch(self):
        good = {"controls": [{"id": "time"}], "outputs": [{"expr": "time"}]}

        def check(draft, grid):
            return check_samples(draft, grid, lambda x: [x], ops=OPS)

        result = check(good, [(-2,), (-1,)])
        self.assertEqual(result["passed"], 2)
        self.assertEqual(result["maxima"], [-1])
        for draft, grid in [(good, []), (good, [(1, 2)]), (good | {"outputs": []}, [(1,)]),
                            (good | {"outputs": good["outputs"] * 2}, [(1,)]),
                            (good | {"controls": good["controls"] * 2}, [(1, 2)]),
                            (good | {"controls": [{"id": ""}]}, [(1,)]),
                            (good, [(math.inf,)])]:
            with self.subTest(draft=draft, grid=grid), self.assertRaises(ValueError):
                check(draft, grid)
