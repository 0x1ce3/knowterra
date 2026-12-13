"""Versioned, bounded island assembly. No model-supplied transforms or asset URLs."""
from hashlib import sha256
from .atlas_design import EDITION, PROMPT, install, read_designs

VERSION = "atlas-1"
SLOTS = {
    "shape": "新月海湾 双生岛 环形天井 风脊长洲 三峰岬 碎玉群岛 层阶高地 六瓣星洲",
    "wall": "玄武岩柱 倒悬峰 晶矿脉 沉积岩 古树根 机械遗迹 石拱廊 冰川",
    "ground": "晨风原野 极光雪境 樱霞山谷 琉金沙海 赤焰熔原 幻梦森林 碧海群屿 星辉遗境",
    "landmark": "晨风磨坊 观测台 藏书塔 流云阁 海角灯塔 知识树 传送门 机械城堡",
    "flora": "枫松林 雪松 垂樱 仙人掌 焰珊瑚 月光菇 椰林 星晶花",
    "feature": "瀑布 石桥 温泉 浮晶 遗迹 吊桥 齿轮 晶脉",
    "air": "云海 浮石 星轨 飞鸟 灯笼 星尘 花瓣 极光",
}
CATALOGUE = {key: {f"{letter}{i:02}": name for i, name in enumerate(names.split(), 1)}
             for letter, (key, names) in zip("ABCDEFG", SLOTS.items(), strict=True)}
# X,Z on the Blender cap and foreground shelf. Cross-checked against the
# shipped coasts, not inferred from the lengths/order of the chapter list.
PADS = [(-1.33, -1.04), (-1.98, -.17), (-1.94, -.35), (-.45, 0),
        (-.74, -.38), (-1.35, .12), (-1.95, .06), (-.78, -.25)]
DOCKS = [(-2.85, 1.34), (-3.12, 1.33), (.42, 2.52), (1.96, .92),
         (.55, 2.42), (-.18, 1.54), (.67, 1.16), (2.49, 1.19)]
BRIDGES = ("F02", "F06")


def valid_choices(value):
    if not isinstance(value, dict):
        return {}
    return {slot: value[slot] for slot, ids in CATALOGUE.items()
            if isinstance(value.get(slot), str) and value[slot] in ids}


def _number(seed, identity, key):
    return int.from_bytes(sha256(f"{VERSION}\0{seed}\0{identity}\0{key}".encode()).digest()[:8], "big")


def _pair(recipe):
    return recipe["shape"], recipe["landmark"]


def _square(n):
    """Fixed spiral in world units. Extending the list never recentres old positions."""
    if not n:
        return [0, 0]
    from math import isqrt
    ring = (isqrt(n) + 1) // 2
    side, step = divmod(n - (2 * ring - 1)**2, 2 * ring)
    x, z = [(ring, 1-ring+step), (ring-1-step, ring),
            (-ring, ring-1-step), (1-ring+step, -ring)][side]
    return [round(10.8*x + .75*(z % 2), 2), round(9.6*z + .42*(x % 2), 2)]


def assemble(seed, identity, choices, used, climates):
    selected = valid_choices(choices)
    def order(slot):
        ids = list(CATALOGUE[slot])
        start = _number(seed, identity, slot) % len(ids)
        ids = ids[start:] + ids[:start]
        if slot in selected:
            ids.remove(selected[slot])
            ids.insert(0, selected[slot])
        return ids

    recipe = {slot: order(slot)[0] for slot in SLOTS}
    if "ground" not in selected:
        recipe["ground"] = next((g for g in order("ground") if g not in climates), recipe["ground"])
    theme = int(recipe["ground"][-1])
    if "flora" not in selected:
        recipe["flora"] = f"E{theme:02}"
    if "wall" not in selected:
        recipe["wall"] = "B0" + "18542376"[theme-1]
    # At most 64 attempts. Honour an explicit landmark before a default shape.
    shapes = order("shape")
    if selected.get("feature") in BRIDGES and "shape" not in selected:
        shapes = ["A02"] + [s for s in shapes if s != "A02"]
    pairs = [(s, d) for s in shapes for d in order("landmark")]
    if "landmark" in selected and "shape" not in selected:
        pairs.sort(key=lambda pair: pair[1] != selected["landmark"])
    recipe["shape"], recipe["landmark"] = next((p for p in pairs if p not in used), pairs[0])
    if recipe["feature"] in BRIDGES and recipe["shape"] != "A02":
        recipe["feature"] = next(f for f in order("feature") if f not in BRIDGES)
    return recipe


def mounts(recipe):
    index = int(recipe["shape"][-1])-1
    feature = [[-.32, 0], [1.54, 0]] if recipe["feature"] in BRIDGES else [list(DOCKS[index])]
    return {"landmark": list(PADS[index]), "feature": feature}


def resolve_world(seed, scopes, selections=None, previous=None):
    """scopes maps each parent identity to ordered, stable island IDs."""
    saved = previous if isinstance(previous, dict) and previous.get("version") == VERSION else {}
    seed = saved.get("seed") or seed
    result = {"seed": seed, "version": VERSION, "islands": {}}
    prior = saved.get("islands", {})
    selections = selections if isinstance(selections, dict) else {}
    for parent, ids in scopes.items():
        used, climates, positions = set(), set(), set()
        ids = list(dict.fromkeys(ids))
        # Restore every existing choice before allocating anything new.
        for key in ids:
            old = prior.get(key) if isinstance(prior, dict) else None
            if not isinstance(old, dict):
                continue
            recipe = valid_choices(old.get("choices"))
            pos = old.get("slot")
            if (len(recipe) != len(SLOTS) or type(pos) is not int or not 0 <= pos < 100000
                    or pos in positions or old.get("parent") != parent
                    or (recipe["feature"] in BRIDGES and recipe["shape"] != "A02")):
                continue
            result["islands"][key] = dict(parent=parent, choices=recipe, slot=pos,
                                            position=_square(pos), mounts=mounts(recipe))
            used.add(_pair(recipe))
            climates.add(recipe["ground"])
            positions.add(pos)
        pos = 0
        for key in ids:
            if key in result["islands"]:
                continue
            while pos in positions:
                pos += 1
            recipe = assemble(seed, key, selections.get(key), used, climates)
            result["islands"][key] = dict(parent=parent, choices=recipe, slot=pos,
                                            position=_square(pos), mounts=mounts(recipe))
            positions.add(pos)
            climates.add(recipe["ground"])
            used.add(_pair(recipe))
    return result

GATES = tuple(f"G{i:02}" for i in range(1, 13))
ROOMS = {
    "region": "folio whale falls dial moon aurora engine tea".split(),
    "sanctuary": "loop seed altar mirror amber archive abyss paper".split(),
}
CATALOGUE_PROMPT = PROMPT + """
下级地图可在 atlas_choices 追加 {"continent_id":"已存在的章或节节点ID","gate":"G06","room":"seed"}。
gate 表示进入该地图的入口。按含义选择 G01 竖琴波动、G02 水滴传输、G03 风铃时序、G04 星镜观测、
G05 蝶翼变换、G06 树枝层级、G07 风帆路径、G08 钥匙查找、G09 气球升阶、G10 莲花聚合、G11 羽笔语言、G12 棱镜分解。
room 为可选主题。有子地图用 folio 书山、whale 星湾、falls 林泽、dial 时钟、moon 花海、aurora 冰窟、engine 机械、tea 茶庭；
直达知识点用 loop 回廊、seed 种子、altar 星坛、mirror 镜面、amber 琥珀、archive 书阁、abyss 深海、paper 折纸。勿为美术新增层级。
"""


def passage(item, kind=None):
    if not isinstance(item, dict):
        return {}
    allowed = ROOMS[kind] if kind else ROOMS["region"] + ROOMS["sanctuary"]
    return {k: item[k] for k, ids in (("gate", GATES), ("room", allowed))
            if isinstance(item.get(k), str) and item[k] in ids}



def outline_art(raw):
    result = {"suggestions": suggestions(raw), "designs": read_designs(raw)}
    requests = {}
    for item in raw[:512] if isinstance(raw, list) else ():
        if pick := passage(item):
            key = item.get("continent_id")
            if isinstance(key, str) and 0 < len(key) <= 96:
                requests.setdefault(key, {}).update(pick)
    if requests:
        result["passages"] = requests
    return result


def suggestions(raw):
    result = {}
    for item in raw[:512] if isinstance(raw, list) else ():
        if not isinstance(item, dict):
            continue
        identity = item.get("continent_id")
        if isinstance(identity, str) and 0 < len(identity) <= 64:
            choices = valid_choices(item.get("choices"))
            if choices:
                result[identity] = choices
    return result


# Only existing continuous meshes. Legacy A–G IDs keep their original meaning.
CONTINUOUS_VERSION = "coast-1"
GROUNDS = {"C01": "grove", "C02": "fjord", "C04": "mesa"}
COASTS = ("whale", "fjord", "mesa", "book", "grove")


def _coast(seed, key, island, requested, used):
    choices = island["choices"]
    ground = requested.get("ground")
    landmark = requested.get("landmark")
    reasons = []
    if ground and ground not in GROUNDS:
        reasons.append("unsupported-ground")
    if landmark and landmark != "D06":
        reasons.append("unsupported-landmark")
    if landmark == "D06" and ground in ("C02", "C04"):
        reasons.append("tree-requires-grove")
    if ground in GROUNDS:
        profile = GROUNDS[ground]
    elif landmark == "D06":
        profile = "grove"
    else:
        # Use the saved seven-slot fallback before selecting an independent
        # local sample. Never reinterpret an old tower ID as a whale or book.
        profile = GROUNDS.get(choices["ground"])
        if not profile or profile in used:
            start = _number(seed, key, "coast") % len(COASTS)
            order = COASTS[start:] + COASTS[:start]
            profile = next((p for p in order if p not in used), profile or order[0])
            reasons.append("seeded-sample")
    return {"profile": profile, "requested": requested, "reasons": reasons}


def project_world(definition, seed, previous=None):
    """Keep stable educational identities distinct from presentation map IDs."""
    scopes, aliases, proposals = {}, {}, {}
    requested = (definition.atlas_world or {}).get("suggestions", {})
    if not isinstance(requested, dict):
        requested = {}
    nodes = {n.id: n for region in definition.regions for n in region.nodes}

    def register(parent, key, map_id, candidates):
        scopes.setdefault(parent, []).append(key)
        aliases[map_id] = key
        for candidate in candidates:
            if candidate in requested:
                proposals[key] = requested[candidate]
                break
        else:
            if any(n in nodes and "树" in nodes[n].title and "遍历" in nodes[n].title for n in candidates):
                proposals[key] = {"landmark": "D06"}

    if definition.exploration_map:
        stack = [(definition.exploration_map, "root")]
        while stack:
            current, parent = stack.pop()
            for child in current.children:
                higher = [n for n in child.node_ids if nodes[n].level != "leaf"]
                key = "node:" + higher[0] if higher else "map:" + child.id
                register(parent, key, child.id, [*higher, child.id, *child.node_ids])
                stack.append((child, key))
    else:
        for number, region in enumerate(definition.regions, 1):
            register("root", "region:" + region.id, f"section-{number}", [region.id, *[n.id for n in region.nodes]])
    resolved = resolve_world(seed, scopes, proposals, previous)
    # Only a newly generated outline opts in. Reading a legacy project,
    # including an unsaved built-in, must never change its scenery.
    old = previous if isinstance(previous, dict) else {}
    fresh = previous is None and "suggestions" in (definition.atlas_world or {})
    if fresh or old.get("layout") == CONTINUOUS_VERSION:
        resolved["layout"] = CONTINUOUS_VERSION
        prior = old.get("islands", {})
        pending = []
        used = set()
        for key in scopes.get("root", ()):
            island = resolved["islands"][key]
            saved = prior.get(key, {})
            coast = saved.get("coast") if isinstance(saved, dict) else None
            if (isinstance(coast, dict) and coast.get("profile") in COASTS
                    and saved.get("choices") == island["choices"]):
                island["coast"] = coast
            else:
                pending.append(key)
                continue
            used.add(coast["profile"])
        # Reserve explicit choices first so an earlier unassigned chapter
        # cannot unnecessarily duplicate a later model-selected climate.
        def priority(key):
            requested = valid_choices(proposals.get(key))
            return (requested.get("ground") not in GROUNDS and requested.get("landmark") != "D06",
                    resolved["islands"][key]["slot"])

        for key in sorted(pending, key=priority):
            island = resolved["islands"][key]
            requested = valid_choices(proposals.get(key))
            island["coast"] = _coast(resolved["seed"], key, island, requested, used)
            used.add(island["coast"]["profile"])
    if (fresh and "designs" in definition.atlas_world) or old.get("edition") == EDITION:
        designs = (definition.atlas_world or {}).get("designs", {})
        members, capacity = {}, {}
        if definition.exploration_map:
            for child in definition.exploration_map.children:
                key = aliases[child.id]
                ids = members[key] = []
                pending_maps = [child]
                while pending_maps:
                    part = pending_maps.pop()
                    ids.extend([*part.node_ids, part.id])
                    pending_maps.extend(reversed(part.children))
                owned = set(ids)
                ids.extend(r.id for r in definition.regions if any(n.id in owned for n in r.nodes))
                capacity[key] = len(owned.intersection(nodes))
        else:
            for region in definition.regions:
                key = "region:" + region.id
                members[key] = [region.id, *[n.id for n in region.nodes]]
                capacity[key] = len(region.nodes)
        install(resolved, old, designs, members, capacity)
    # Bind only to actual descendants. Prefer stable node IDs to presentation IDs.
    requests = (definition.atlas_world or {}).get("passages") if fresh else None
    saved = old.get("islands")
    if definition.exploration_map:
        todo = list(definition.exploration_map.children)
        while todo:
            ancestor = todo.pop()
            for child in ancestor.children:
                todo.append(child)
                key = aliases[child.id]
                kind = "region" if child.children else "sanctuary"
                prior = saved.get(key) if isinstance(saved, dict) else None
                choice = passage(prior, kind)
                if isinstance(requests, dict):
                    for candidate in [key.removeprefix("node:"), child.id, *child.node_ids]:
                        choice = passage(requests.get(candidate), kind)
                        if choice:
                            break
                resolved["islands"][key].update(choice)
    resolved["by_map"] = aliases
    return resolved
