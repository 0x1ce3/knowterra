"""Offline checks for the single-variable compiler, using independent numeric examples."""

from fractions import Fraction
import unittest

from backend.knowterra.lab_math import compile_range, parse_number


OPERATIONS = frozenset({"add", "sub", "mul", "div", "min", "max"})


def points(expression, *, lower="0", upper="2", step="1", precision=2, operations=OPERATIONS):
    return compile_range(expression, lower=lower, upper=upper, step=step, precision=precision,
                         operations=operations)


class LabMathTests(unittest.TestCase):
    def test_each_binary_operator_can_be_enabled_and_revoked_independently(self):
        for op, outputs in {
            "add": ["2.00", "3.00", "4.00", "5.00"],
            "sub": ["-2.00", "-1.00", "0.00", "1.00"],
            "mul": ["0.00", "2.00", "4.00", "6.00"],
            "div": ["0.00", "0.50", "1.00", "1.50"],
            "min": ["0.00", "1.00", "2.00", "2.00"],
            "max": ["2.00", "2.00", "2.00", "3.00"],
        }.items():
            with self.subTest(op=op):
                expression = [op, "x", 2]
                with self.assertRaises(ValueError):
                    points(expression, upper="3", operations=OPERATIONS - {op})
                self.assertEqual(points(expression, upper="3", operations=frozenset({op})),
                                 list(zip(["0", "1", "2", "3"], outputs)))

    def test_changed_tariff_boundary_and_rates_match_integer_cents_on_both_sides(self):
        for boundary, low, high, upper in [(100, 50, 80, 300), (30, 40, 60, 90)]:
            with self.subTest(boundary=boundary):
                bill = ["add", ["mul", low / 100, ["min", "x", boundary]],
                        ["mul", high / 100, ["max", 0, ["sub", "x", boundary]]]]
                for missing in ("min", "max"):
                    with self.assertRaises(ValueError):
                        points(bill, upper=str(upper), operations=OPERATIONS - {missing})
                expected = []
                for x in range(upper + 1):
                    cents = x * low if x <= boundary else boundary * low + (x - boundary) * high
                    expected.append((str(x), f"{cents // 100}.{cents % 100:02d}"))
                self.assertEqual(points(bill, upper=str(upper)), expected)

    def test_window_probability_is_the_area_between_squared_endpoints(self):
        # Compare the integral of 2t with width times the average endpoint height.
        end = ["add", "x", 0.25]
        area = ["sub", ["mul", end, end], ["mul", "x", "x"]]
        values = points(area, upper="0.75", step="0.001", precision=4)
        self.assertEqual(len(values), 751)
        self.assertEqual([y for _, y in values], [f"0.{625 + 5 * i:04d}" for i in range(751)])
        self.assertEqual(values[375], ("0.375", "0.2500"))
        self.assertEqual(values[-1], ("0.75", "0.4375"))

    def test_zero_divisor_at_either_endpoint_or_an_interior_tick_rejects_the_range(self):
        for root in (0, 0.2, 0.5):
            with self.subTest(root=root), self.assertRaises(ValueError) as error:
                points(["div", 1, ["sub", "x", root]], upper="0.5", step="0.1")
            self.assertIn(f"x={root} ", str(error.exception))
        self.assertEqual(points(["div", 1, ["sub", "x", 0.2]], upper="0.4", step="0.4"),
                         [("0", "-5.00"), ("0.4", "5.00")])

    def test_round_half_up_only_once_and_suppress_negative_zero(self):
        self.assertEqual(points("x", lower="-1.005", upper="1.005", step="1.005"),
                         [("-1.005", "-1.01"), ("0", "0.00"), ("1.005", "1.01")])
        self.assertEqual(points("x", lower="-0.5", upper="0.5", step="1", precision=0),
                         [("-0.5", "-1"), ("0.5", "1")])
        self.assertEqual(points(["div", "x", 3], lower="-0.001", upper="0.999"),
                         [("-0.001", "0.00"), ("0.999", "0.33")])
        self.assertEqual(points(["mul", ["div", "x", 3], 3], precision=8),
                         [("0", "0.00000000"), ("1", "1.00000000"), ("2", "2.00000000")])

    def test_labels_preserve_adjacent_ticks_beyond_binary_float_precision(self):
        lower, upper = "999999999999.000000000001", "999999999999.000000000002"
        expr = ["div", ["sub", "x", 999999999999], 1e-12]
        self.assertEqual(points(expr, lower=lower, upper=upper, step="0.000000000001"),
                         [(lower, "1.00"), (upper, "2.00")])
        self.assertEqual(parse_number("-999999999999.999999999999"), Fraction(1 - 10**24, 10**12))

    def test_reject_malformed_numbers_constants_and_expressions(self):
        for raw in (None, False, 1, 0.25, "", " 1", "1\n", "01", "+1", ".5", "1.", "１", "NaN",
                    "1e3", "1000000000000", "-0.0000000000001"):
            with self.subTest(raw=raw), self.assertRaises(ValueError):
                parse_number(raw)
        for expr in (None, True, {}, "1", "y", "x + 1", 10**12, -10**12, 1e-13, float("inf"), float("nan"),
                     [], ["add", "x"], ["min", "x", 1, 2], [[], 1, 2], ["pow", "x", 2], ["add", 1, "y"]):
            with self.subTest(expr=expr), self.assertRaises(ValueError):
                points(expr)
        for ops in (None, {"add"}, frozenset({"pow"}), frozenset({False}), OPERATIONS | {"pow"}):
            with self.subTest(operations=ops), self.assertRaises(ValueError):
                points("x", operations=ops)

    def test_grid_must_land_exactly_on_the_upper_bound_in_at_most_1001_points(self):
        values = points("x", lower="-0.500", upper="0.500", step="0.001", precision=3)
        self.assertEqual(len(values), 1001)
        self.assertEqual((values[0], values[500], values[-1]),
                         (("-0.5", "-0.500"), ("0", "0.000"), ("0.5", "0.500")))
        for settings in ({"lower": "2"}, {"upper": "-1"}, {"step": "0"}, {"step": "-1"},
                         {"step": "0.3"}, {"upper": "1001"}, {"step": "0.000000000001"},
                         {"precision": -1}, {"precision": 9}, {"precision": True}, {"precision": 2.0}):
            with self.subTest(settings=settings), self.assertRaises(ValueError):
                points("x", **settings)

    def test_display_limit_is_checked_after_rounding_in_both_directions(self):
        for sign in (-1, 1):
            base = sign * 999999999999
            self.assertEqual(points(["add", base, sign * 0.994])[0], ("0", f"{base}.99"))
            with self.assertRaises(ValueError):
                points(["add", base, sign * 0.995])

    def test_long_valid_programs_at_both_structural_limits(self):
        deep = wide = "x"
        for _ in range(15):
            deep = ["add", deep, 1]
        for _ in range(6):
            wide = ["add", wide, wide]
        for expr, expected in [(deep, "17.00"), (wide, "128.00")]:
            with self.subTest(expected=expected):
                self.assertEqual(points(expr)[-1], ("2", expected))
                with self.assertRaises(ValueError):
                    points(["add", expr, 1])

    def test_intermediate_numerator_and_denominator_must_fit_even_if_they_cancel(self):
        for op in ("mul", "div"):
            for bits in (256, 257):
                value = 1
                for exponent in [38] * 6 + [bits - 1 - 6 * 38]:
                    value = [op, value, 2**exponent]
                ratio = ["div", value, value]
                with self.subTest(op=op, bits=bits):
                    if bits == 256:
                        self.assertEqual(points(ratio)[0], ("0", "1.00"))
                    else:
                        with self.assertRaises(ValueError):
                            points(ratio)
