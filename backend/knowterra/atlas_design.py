"""UI-9.1. Only local asset keys can cross the model / renderer boundary."""
from hashlib import sha256

EDITION = "atlas91-1"
TERRAIN = "grove fjord mesa crescent caldera lagoon spine bloom".split()
HERO = "mobius planet jelly chrono antlers scroll starflower droplet".split()
WARM = "ember autumn dune sakura meadow".split()
COOL = "aurora reef dream cloud astral".split()
# Each entry is a shipped mesh or palette, not a legacy A-G proxy.
PROMPT = """
可选美术字段 atlas_choices 是顶层数组。课程分类、先修关系和页码优先，不为美术改动课程。
根据知识含义每洲选零到三个短 ID，也可省略。单文件用上级节点或区域 ID，合图用目录里的 chapter ID。
例如 {"atlas_choices":[{"continent_id":"signals","design":{"terrain":"lagoon","wonder":"jelly","habitat":"reef"}}]}。
terrain：grove 山谷、fjord 峡湾、mesa 高原、crescent 月湾、caldera 火山、lagoon 水网、spine 山脊、bloom 星瓣。
wonder：mobius 循环、planet 天体与生成、jelly 网络与传递、chrono 时序、antlers 分支、scroll 叙事、starflower 聚合、droplet 对称与反转。
habitat：meadow 草甸、sakura 樱花、dream 梦林、aurora 冰雪、dune 沙海、ember 熔岩、reef 珊瑚、astral 星辉、autumn 金秋、cloud 云海。
同层优先不同。月湾和星瓣只搭配 planet 或 droplet。只用目录 ID，禁止脚本、模型文件、网址、坐标、着色器或变换矩阵。
"""
FIELDS = {"terrain": TERRAIN, "wonder": HERO, "habitat": WARM + COOL}
NARROW = {"crescent", "bloom"}
SMALL = {"droplet", "planet"}
AVOID = {"sakura": {"starflower"}, "ember": {"chrono"}, "reef": {"jelly", "droplet"},
         "aurora": {"droplet"}, "meadow": {"antlers"}, "dream": {"jelly"}}
WALL = dict.fromkeys(["ember", "dune"], "strata") | dict.fromkeys(["meadow", "autumn", "sakura", "dream"], "roots")


def read_designs(raw):
    out = {}
    for item in raw[:512] if isinstance(raw, list) else ():
        if not isinstance(item, dict):
            continue
        key = item.get("continent_id")
        design = item.get("design")
        if not isinstance(key, str) or not 0 < len(key) <= 64 or not isinstance(design, dict):
            continue
        valid = {k: design[k] for k, ids in FIELDS.items() if design.get(k) in ids}
        out[key] = {"requested": valid, "invalid": len(valid) != len(design)}
    return out


def _rank(seed, key, slot, value):
    return sha256(f"{EDITION}|{seed}|{key}|{slot}|{value}".encode()).digest()


def _compatible(t, w):
    return t not in NARROW or w in SMALL


def _usable(plan):
    if not isinstance(plan, dict) or not isinstance(plan.get("applied"), dict):
        return False
    a = plan["applied"]
    return (all(a.get(k) in ids for k, ids in FIELDS.items()) and _compatible(a["terrain"], a["wonder"])
            and a.get("wall") in ("geode", "roots", "strata", None)
            and a.get("flora") in FIELDS["habitat"] and a.get("air") in FIELDS["habitat"]
            and a.get("vista") in ("none", "stones", "falls", "gate"))


def install(world, old, proposals, members, capacity):
    """Restore stable keys first. A later chapter never re-rolls an existing continent."""
    world["edition"] = EDITION
    seed = world["seed"]
    prior = old.get("islands", {})
    used = {k: set() for k in FIELDS}
    pending = []
    waterfall = False
    for key, ids in members.items():
        row = world["islands"][key]
        saved = prior.get(key, {}).get("design")
        # Preserve each contributing chapter's decision, even under a merged domain.
        if _usable(saved):
            row["design"] = saved
            for k in FIELDS:
                used[k].add(saved["applied"][k])
            waterfall |= saved["applied"]["vista"] == "falls"
            continue
        hints = {i: proposals[i] for i in ids if i in proposals}
        requested = {}
        reasons = []
        for hint in hints.values():
            if hint["invalid"]:
                reasons.append("invalid-id")
            for k, value in hint["requested"].items():
                if requested.setdefault(k, value) != value:
                    reasons.append("chapter-conflict")
        pending.append((key, requested, hints, reasons))

    pending.sort(key=lambda x: (-len(x[1]), world["islands"][x[0]]["slot"]))
    for index, (key, requested, hints, reasons) in enumerate(pending):
        row = world["islands"][key]
        def order(slot):
            later = {r[slot] for _, r, _, _ in pending[index+1:] if slot in r}
            return sorted(FIELDS[slot], key=lambda v: (
                v in used[slot], v != requested.get(slot), v in later, _rank(seed, key, slot, v)))

        terrains, heroes = order("terrain"), order("wonder")
        left = min(7 - len(used["terrain"]), len(pending)-index-1)
        def fits(t, w):
            # Reserve small heroes if the remaining islands need a narrow coast.
            remaining = set(TERRAIN) - used["terrain"] - {t}
            small = SMALL - used["wonder"] - {w}
            return len(remaining - NARROW) + min(len(small), len(remaining & NARROW)) >= left
        pairs = [(t, w) for t in terrains for w in heroes if _compatible(t, w) and fits(t, w)]
        if not pairs:
            pairs = [("grove", "antlers")]
            reasons.append("native-fallback")
        t, w = min(pairs, key=lambda p: (
            int(p[0] in used["terrain"]) + int(p[1] in used["wonder"]),
            p[1] != requested.get("wonder"), p[0] != requested.get("terrain")))
        warm = row["slot"] % 2 == 0
        h = min(order("habitat"), key=lambda v: (
            v in used["habitat"], w in AVOID.get(v, ()), v != requested.get("habitat"), (v in WARM) != warm))
        applied = {"terrain": t, "wonder": w, "habitat": h}
        for k, v in applied.items():
            if k in requested and v != requested[k]:
                reasons.append(k + ("-duplicate" if requested[k] in used[k] else "-compatibility"))
            used[k].add(v)
        quiet = row["slot"] >= 4 or capacity[key] > 4
        vista = ("none", "gate", "stones", "falls")[_rank(seed, key, "vista", h)[0] % 4]
        if quiet or (vista == "falls" and (waterfall or w == "scroll" or h == "ember")):
            vista = "none"
        waterfall |= vista == "falls"
        applied.update(wall=None if quiet else WALL.get(h, "geode"), flora=h, air=h, vista=vista)
        row["design"] = {"requested": requested, "sources": hints, "applied": applied,
                         "reasons": list(dict.fromkeys(reasons)), "capacity": capacity[key]}
