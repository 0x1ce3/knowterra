"""Independent source annotations for the December teaching interview, never model input."""

from scripts.teaching_numeric_probe import check_samples
from scripts.teaching_observations import check_maximum, check_observation, check_trace


BASIC = frozenset({"add", "sub", "mul", "div"})
PIECEWISE = BASIC | {"min", "max"}


def tree(second: bool) -> dict:
    # Corresponds to the two archived images. Only the parent of the final leaf differs.
    return {"M": ["S", "V"], "S": ["K", None if second else "P"], "V": [None, None],
            "K": [None, "P" if second else None], "P": [None, None]}


def trace(draft: dict, *, second=False, image=True) -> dict:
    return check_trace(draft, tree(second) if image else None, "M", "K", "P")


def observe(draft: dict, before=()) -> dict:
    if draft.get("mode") != "sequence":
        return {"status": "review"}
    events = [*before, {"kind": "ask", "text": draft["ask"]}]
    for step in draft["steps"]:
        events.extend({"kind": key, "text": step[key]} for key in ("action", "observation"))
    conditions = {"保留叶片组": ("保留全部叶片", "保留叶片", "保留所有叶片"),
                  "摘叶组": ("摘除全部叶片", "摘除叶片", "去掉全部叶片")}
    return check_observation(events, conditions, ("保留叶片的那只袋内壁出现更多小水珠",))


def _numeric(draft, limits, units, grid, reference, ops):
    bounds = [(c["min"], c["max"], c["initial"]) for c in draft["controls"]]
    if (draft.get("mode") != "experiment" or bounds != limits
            or [o["unit"] for o in draft["outputs"]] != units):
        return {"status": "spec_mismatch"}
    samples = check_samples(draft, grid, reference, ops=ops)
    return {"status": "wrong_calculation" if samples["first_failure"] else "pass", **samples}


def scale(draft):
    grid = [(s, n) for s in range(1, 9) for n in (10000, 25000, 40000, 50000, 77777, 100000)]

    def reference(s, n):
        length = s * n / 100000
        return [length, length ** 2]

    return _numeric(draft, [(1, 8, 2), (10000, 100000, 25000)], ["千米", "平方千米"], grid, reference, BASIC)


def window(draft: dict, width: float = 0.25) -> dict:
    # An integral of a line is the width times the mean of its endpoint heights.
    # Strictly increasing in x for w > 0. The right endpoint is an analytic witness.
    if not 0 < width < 1:
        raise ValueError("窗口宽度必须介于 0 和 1 之间")
    endpoint = 1 - width

    def reference(x):
        return [2 * (x + width), width * (2 * x + width)]

    grid = [(endpoint * k / 750,) for k in range(751)]
    result = _numeric(draft, [(0, endpoint, 0)], ["", ""], grid, reference, BASIC)
    claim = check_maximum(draft["feedback"], ("窗口概率", "窗口内的概率", "区间概率"), reference(endpoint)[1])
    if result["status"] == "pass":
        result["status"] = claim["status"]
    return dict(result, bound=claim)


def tariff(draft: dict, ops, *, boundary=100, upper=300, initial=80, low_cents=50, high_cents=80):
    def reference(usage):
        if usage <= boundary:
            return [usage * low_cents / 100]
        return [(boundary * low_cents + (usage - boundary) * high_cents) / 100]

    return _numeric(draft, [(0, upper, initial)], ["元"], [(x,) for x in range(upper + 1)], reference, ops)
