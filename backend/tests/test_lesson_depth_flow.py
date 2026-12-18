"""A joint plan can drive more writing beats than the old leaf limit, plus local continuations."""
import json
from unittest import TestCase
from unittest.mock import patch

from backend.knowterra import lesson_generation, model
from backend.knowterra.schema import Node, SourcePage, SourceRef
from backend.knowterra.store import MaterialRecord


def text(title, body):
    return dict(type="text", title=title, text=body)


def steps(title, first, second):
    return dict(type="steps", title=title, steps=[dict(title="先看", text=first), dict(title="再看", text=second)])


def draft(title, introduction, claim, *blocks):
    return dict(title=title, introduction=introduction, claim=claim, blocks=list(blocks))


DEQUEUE = [
    text("从队首找到这次的返回值",
         "把还在等待的任务按到达时间从左往右排开，左端表示队首。最早提交而且尚未处理的任务就在这个位置。"
         "遇到一次出队，先在纸上圈住左端的任务，把它的编号写进返回值一栏。这里问的是这次交给处理器哪件任务，"
         "所以要在划掉它之前就记下编号。若先划掉再读左端，读到的会是后面那件任务，交接单便比实际处理进度提前了一步。"
         "队列里原本只有一项时，先划掉再读还会丢失本次出队的结果。"),
    text("区分返回值和新的队首",
         "在等待名单上划掉刚刚交出去的那一项，剩余名单就是出队后的队列。若名单仍有内容，原来排在第二位的任务现在成为队首，"
         "但它仍处于等待状态。把返回栏和等待栏并排放好，前者记录已经交出去的编号，后者的左端记录下一次可交出去的编号。"
         "例如当前顺序为甲、乙、丙，交出甲后，乙和丙留在队中。看到队首已经变成乙，只能说明乙现在排在最前面，"
         "并不表示处理器刚拿到的任务是乙。"),
    text("检查留下的任务有没有换序",
         "出队只拿走原队首。选取任意两个留下的任务，沿原名单从左往右读它们的编号，再在新名单里读一次。"
         "两个编号的先后关系没有改变，因为删除发生在它们的左边，没有把其中一个移到另一个的前面。"
         "因此画新名单时可以把剩余项作为一个整体向左抄写，也可以保留原位置并把队首标记移到下一项。"
         "两种记录方法给出的逻辑顺序相同。若把留下的任务按编号重新排序，交接顺序就可能偏离到达顺序。"),
    text("用任务身份核对重复内容",
         "打印队列中可能有两份文件同名。给每次提交分配各自的编号，在纸上同时记文件名和提交编号。"
         "若先后提交两份同名报告，再提交一份表格，出队一次后，队首显示的文件名仍然是报告。"
         "检查编号就能看出，第一份报告已经交给打印机，第二份还在等，表格仍排在它后面。"
         "对照返回值和剩余名单，原先的每个提交编号都恰好出现一次。按文件名划掉所有同名项，会误删仍在等待的第二份报告。"),
    text("取走最后一项",
         "如果队中只剩一份表格，出队前它同时位于队首和队尾。取出后返回栏写下表格的提交编号，等待栏变空。"
         "这次取出仍然成功，因为判断时表格还留在队中。若此时再发出一次取出请求，先检查的就是空名单了。"),
]


class LessonDepthFlowTests(TestCase):
    def test_extraction_keeps_the_entire_large_proposal_for_script_validation(self):
        fact = dict(id="fifo", detail="任务从队尾加入，从队首取出。", text_lines=[1],
                    source=dict(material_id="queue", page=1))
        plan = dict(claim="任务按到达顺序依次离队。", hook="队首是哪一件任务？", exit_hook="复核每轮返回值。",
                    steps=[dict(action="formal", purpose="说明先进先出规则", fact_ids=["fifo"])])
        plan["steps"].extend(
            dict(action="demo", fact_ids=["fifo"],
                 purpose=f"起初队列中只有任务 {i}，将任务 {i + 1} 加入队尾，再出队一次。记录本轮出队的编号和下一轮开始时等待的编号。")
            for i in range(1, 65)
        )
        self.assertGreater(len(str(plan)), 6000)
        evidence = lesson_generation.EvidencePlan.model_validate_json(json.dumps(dict(facts=[fact], proposal=plan)))
        self.assertEqual(evidence.proposal, plan)

    def test_joint_leaf_keeps_each_goal_and_previews_both_screens_without_extra_calls(self):
        cfg = model.Settings(url="https://api.modelarts-maas.com/openai/v1", model="OpenPangu-2.1-pro",
                             scripted_lessons=True)
        rules = {
            "append": "新任务从队尾加入，已有任务的相对顺序不变。",
            "take": "非空队列从队首取出并返回最早入队的剩余任务，其他任务保持原顺序。",
            "empty": "空队列没有可取出的任务，出队操作报告队空。",
        }
        pages = [SourcePage(number=i, text=rule) for i, rule in enumerate(rules.values(), 1)]
        refs = {key: SourceRef(material_id="queue", page=i) for i, key in enumerate(rules, 1)}
        material = MaterialRecord("queue", "queue.pptx", "pptx", pages)
        node = Node(id="fifo", title="队列的先进先出", level="leaf", summary="按入队顺序判断出队结果。",
                    source_refs=list(refs.values()))
        facts = [dict(id=key, kind="boundary" if key == "empty" else "concept", detail=rule,
                      source=refs[key].model_dump(), text_lines=[1]) for key, rule in rules.items()]
        take_goal = (
            "解释从非空队列取出任务时，怎样区分操作的返回值和操作结束后的队首。"
            "让学生在纸上分两栏记录，左栏写下刚刚交出去的任务，右栏保留还在等待的任务。"
            "先由到达顺序确定最早还在等的任务，再说明为什么其余任务在删除队首后保持相对次序，"
            "并核对新队首与本次返回的任务各自出现在哪一栏。"
            "遇到两份同名文件时，改用提交编号核对，排除误删第二份的可能。"
            "最后讨论队中仅余一项的情况，区分本次返回最后一项与下一次对空队列发出取出请求。"
        )
        self.assertGreater(len(take_goal), 200)
        plan = dict(
            claim="队尾加入、队首取出，队空时报告没有任务。", hook="打印机先处理谁？",
            steps=[
                dict(action="intuition", purpose="把等待打印的文件按提交顺序排成一队", fact_ids=["append"]),
                dict(action="formal", purpose="确定入队位置", fact_ids=["append"]),
                dict(action="formal", purpose=take_goal, fact_ids=["take"]),
                dict(action="formal", purpose="检查队空条件", fact_ids=["empty"]),
                dict(action="demo", purpose="记录两次入队", fact_ids=["append"]),
                dict(action="demo", purpose="按刚才的次序出队", fact_ids=["take"]),
                dict(action="counter", purpose="纠正队空后重复返回旧任务的错法", fact_ids=["empty"]),
            ],
            exit_hook="独立跟踪新一组任务的进出顺序。",
        )
        drafts = [
            draft("打印顺序", "打印机正忙，老师先提交十页试卷，随后又提交一页答题卡。两份文件都在等待打印。",
                  "决定打印顺序需要明确取件规则。", text("下一个任务", "按提交先后取件时，哪份文件会先交给打印机？")),
            draft("等待名单", "把任务写在纸条上，按提交顺序从左往右摆好。", "左端的纸条等得最久。",
                  text("新纸条的位置", "把后来交的答题卡放在试卷右侧，就能看出谁先提交。")),
            draft("入队", "等待名单的末端叫队尾。", rules["append"],
                  text("在队尾追加", "入队是把新任务放在队尾的操作。这样做能让原来等待的任务保留先后次序。")),
            draft("出队", "出队时，交出去的任务和留下的任务要分开记录。", rules["take"], *DEQUEUE),
            draft("队空", "取出前先看名单是否为空。", rules["empty"],
                  text("队首不存在", "队空是指队列中没有任何待处理的任务。此时没有可返回的任务编号。")),
            draft("依次加入", "记录两次入队后的名单。", "甲先入队，乙在甲后面。",
                  text("输入", "从空队开始，依次提交甲、乙。"), steps("加入任务", "甲进入空队。", "乙排在甲后面。")),
            draft("连续取出", "接着跟踪前面两件任务的去向。", "先交出甲，再交出乙。",
                  text("输入", "甲、乙依次等待。"), steps("连续出队", "交出甲，乙成为队首。", "交出乙，队列变空。")),
            draft("再取一次", "甲和乙已经交给打印机，此后没有新任务。", "队空时再取会报告队空。",
                  steps("检查第三次出队", "误把上次交出的乙再交一次。", "乙已离队，等待名单为空，应报告队空。")),
            draft("回看等待名单", "复核每次取出时的队首。", "取出前的等待名单决定本次结果。",
                  text("核对顺序", "当队列非空时，按入队次序取出任务，队空时停止取出。"),
                  text("换个输入", "将乙改成先到，再核对两次出队的结果。")),
        ]
        beats = [dict(purpose=plan["hook"], fact_ids=[]), *plan["steps"], dict(purpose=plan["exit_hook"], fact_ids=[])]
        previews = []

        def respond(settings, messages, remaining=None):
            payload = json.loads(messages[1]["content"])
            if "课件依据" in payload:
                self.assertIn("proposal", messages[0]["content"])
                return json.dumps(dict(facts=facts, proposal=plan))
            index = send.call_count - 2
            beat = beats[index]
            self.assertEqual(payload.get("本拍目标"), beat["purpose"])
            self.assertEqual([f["id"] for f in payload["本拍核对事实"]], beat["fact_ids"])
            if beat["purpose"] == take_goal:
                self.assertEqual(payload["同环节相邻目标"], {"上一步": "确定入队位置", "下一步": "检查队空条件"})
            return json.dumps(dict(drafts[index], fact_ids=beat["fact_ids"]))

        def preview(page, number, total):
            previews.append((page.model_copy(deep=True), number, total, send.call_count))

        with patch.object(model, "_send_completion", side_effect=respond) as send:
            lesson = lesson_generation.generate_lesson(cfg, "course", node, [material], {}, separate_practice=True,
                                                       on_page_ready=preview)

        self.assertEqual(lesson.status, "ready", lesson.review_flags)
        self.assertTrue(lesson.practice_pending)
        self.assertEqual(lesson.goal, plan["claim"])
        self.assertEqual([p.id for p in lesson.pages], [
            "hook-1", "intuition-2", "formal-3", "formal-4", "formal-4-continued", "formal-5",
            "demo-6", "demo-7", "counter-8", "close-9",
        ])
        self.assertFalse(any(p.degraded or p.placeholder for p in lesson.pages))
        sources = ["append", "append", "append", "take", "take", "empty", "append", "take", "empty", "empty"]
        self.assertEqual([p.sources for p in lesson.pages], [[refs[key]] for key in sources])
        self.assertEqual([b.model_dump() for p in lesson.pages for b in p.blocks], [b for d in drafts for b in d["blocks"]])
        self.assertEqual([p.introduction for p in lesson.pages if not p.id.endswith("-continued")],
                         [d["introduction"] for d in drafts])
        numbers = [1, 2, 3, 4, 4, 5, 6, 7, 8, 9]
        self.assertEqual(previews, [(p, n, len(beats), n + 1) for p, n in zip(lesson.pages, numbers, strict=True)])
        stats = lesson.generation_stats
        self.assertEqual((stats.page_count, stats.split_pages, stats.oversized_pages), (10, 1, 0))
        self.assertEqual((stats.script_attempts, stats.page_retries), (0, 0))
        self.assertEqual(send.call_count, 1 + len(beats))
        self.assertEqual(stats.strong_model_calls + stats.fast_model_calls, send.call_count)
