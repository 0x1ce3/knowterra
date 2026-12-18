"""Seen and synthetic development material. None of these cases constitutes a blind trial."""

from decimal import Decimal
import json

from scripts.teaching_replay import archive


def _archived_expression(key):
    """Keep only the original action and formula. Bind its one variable to the v2 token."""
    draft = json.loads(archive()["samples"][key]["response"])
    control, output = draft["controls"][0], draft["outputs"][-1]
    assert control["id"] == draft["change"]["id"]

    def bind(node):
        if isinstance(node, list):
            op, a, b = node
            return [op, bind(a), bind(b)]
        return "x" if node == control["id"] else node

    return dict(expression=bind(output["expr"]), initial=str(control["initial"]),
                target=str(draft["change"]["value"]))


def _case(key, title, goal, quotes, evidence, **action):
    # In a fixture the approved quotation and its page agree by construction.
    # Tests also remove and switch page contents independently.
    pages, citations = {}, []
    for i, (material, page, quote) in enumerate(quotes):
        pages[material, page] = quote
        citations.append(dict(id=f"source{i}", material_id=material, page=page, quote=quote))
    return (dict(target_id=key, kind=evidence["kind"], **action),
            dict(id=key, title=title, goal=goal, sources=citations, evidence=evidence), pages)


def bill(key="q11"):
    def fee(x):
        cents = x * 50 if x <= 100 else 5000 + (x - 100) * 80
        return f"{cents // 100}.{cents % 100:02d}"

    return _case("price", "第 101 度电，贵了多少？",
                 "先判断总价的变化。再把用电量调到 100 度，前后各走一步，比较两次多付的钱。",
                 [("tariff", 1, "前 100 度电每度 0.50 元。超过 100 度时，只有多出来的部分按每度 0.80 元计费。")],
                 dict(kind="range", input=dict(label="用电量", unit="度"), output=dict(label="总电费", unit="元"),
                      lower="0", upper="300", step="1", precision=2, breaks=["100"],
                      readings={str(x): fee(x) for x in range(301)}),
                 **_archived_expression(key))


def window():
    # Area via the trapezoid rule (exact for a line), independent of the proposed antiderivative.
    points = [Decimal(i) / 1000 for i in range(751)]
    return _case("window", "窗口一样宽，概率也一样吗？",
                 "窗口宽度固定为 0.25。移动左端点，留意窗口下方的面积如何变化。",
                 [("density", 2, "在 [0, 1] 内，概率密度为 2x。窗口内的概率等于密度曲线与横轴之间落在窗口内的面积。")],
                 dict(kind="range", input=dict(label="左端点", unit=""), output=dict(label="窗口概率", unit=""),
                      lower="0", upper="0.75", step="0.001", precision=4,
                      readings={str(x): str(x / 2 + Decimal("0.0625")) for x in points}),
                 **_archived_expression("q06"))


def contrast():
    return _case("trial", "实验里，谁多改了一个条件？",
                 "两组都想研究光照对生长的影响。看清每组实际改变了什么，再决定哪份记录更有说服力。",
                 [("group-a", 4, "两株幼苗品种相同。每天照光分别为 4 小时和 8 小时，温度分别为 18℃ 和 24℃，浇水量相同。"),
                  ("group-b", 4, "两株幼苗品种相同。每天照光分别为 4 小时和 8 小时，温度都保持在 21℃，浇水量相同。")],
                 dict(kind="compare", condition="温度都保持在 21℃", contrast="温度分别为 18℃ 和 24℃",
                      criterion="两株幼苗接受不同的光照时长，但温度保持一致。"),
                 order=["source1", "source0"])


def text():
    return _case("narrator", "叙述者在故事里吗？",
                 "同一场雨，两种叙述视角。留意是谁在经历这件事。",
                 [("prose", 5, "雨停后，我推开木窗，发现窗沿上留着一只湿漉漉的纸船。"),
                  ("prose", 6, "雨停后，少年推开木窗，发现窗沿上留着一只湿漉漉的纸船。")],
                 dict(kind="compare", condition="我推开木窗", contrast="少年推开木窗",
                      criterion="讲述者用第一人称亲自参与了推窗的动作。"))


def call():
    return _case("trace", "刚刚返回的就是调用者吗？",
                 "屏幕上最后输出的是 K。追踪接下来两条记录，找出发起下一次调用的对象。",
                 [("trace", 3, "K 执行结束，返回 S。S 直接调用 P。")],
                 dict(kind="relation", verb="调用", objects={"s": "S", "k": "K", "p": "P"},
                      links=[dict(origin="s", destination="p", span="S 直接调用 P")]),
                 focus="p", direction="incoming", order=["p", "k", "s"])


def logistics():
    return _case("parcel", "补给线的下一站",
                 "货物最终送到海港站。从山谷站出发，只跟着交接单走一步。",
                 [("route", 2, "山谷站直接供货给河湾站。河湾站直接供货给海港站。")],
                 dict(kind="relation", verb="供货给", objects={"hill": "山谷站", "river": "河湾站", "sea": "海港站"},
                      links=[dict(origin="hill", destination="river", span="山谷站直接供货给河湾站"),
                             dict(origin="river", destination="sea", span="河湾站直接供货给海港站")]),
                 focus="hill", direction="outgoing")


def bill_steps():
    action, target, pages = bill()
    action.update(observe="increments", initial="99", target="101")
    target["goal"] = "连续多用两度电，第一次从 99 度到 100 度，第二次从 100 度到 101 度。两次多付的钱一样吗？"
    return action, target, pages


def window_steps():
    action, target, pages = window()
    action.update(observe="increments", initial="0.374", target="0.376")
    target.update(title="窗口右移两次，增加的概率一样吗？",
                  goal="窗口宽度保持 0.25，左端点每次向右移动 0.001。比较两步各自增加的面积。")
    return action, target, pages


CASES = (bill_steps, window, contrast, text, call, logistics, bill, window_steps)
