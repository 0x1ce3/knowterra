"""Replay C.6 retry costs and cross-group progress offline with a temporary database."""

import json
import os
from pathlib import Path
import subprocess
import sys
from tempfile import TemporaryDirectory
from unittest.mock import patch

from fastapi.testclient import TestClient


ROOT = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(ROOT / "backend"), str(ROOT / "backend/tests")]


def measure(gen, responder, settings, lesson, *, replace_fourth):
    drafts, audits = [], []

    def reply(config, messages):
        replacement = "仅补一道情境迁移题" in messages[0]["content"]
        if replacement:
            # The fixture contains the four original responses. Only return the requested one.
            raw = json.loads(responder(config, [{"role": "system", "content": "生成 2 组迁移测验"}, *messages[1:]]))
        else:
            raw = json.loads(responder(config, messages))
        size = sum(len(m["content"]) for m in messages)
        if "practice" in raw:
            if replace_fourth and not drafts:
                # Valid on its own, but leaves the set without any transfer question.
                raw["practice"][1][1]["question"] = (
                    "慢开始时拥塞窗口为 4、门限为 8，下一轮无拥塞时窗口将变成多少？"
                )
            drafts.append((size, raw["practice"]))
        else:
            if "verdicts" not in raw:
                raise AssertionError("Unexpected practice call")
            body = json.loads(messages[1]["content"]).get("本页讲解", "")
            audits.append((size, json.dumps(messages, sort_keys=True), len(body)))
        return json.dumps(raw["practice"][1][1] if replacement else raw, ensure_ascii=False)

    with patch.object(gen, "complete", side_effect=reply):
        result = gen.generate_lesson_practice(settings, lesson.model_copy(deep=True), lesson.goal)
    if replace_fourth:
        if len(drafts) != 2:
            raise AssertionError("Expected an initial draft and one replacement")
        changes = [a != b for first, second in zip(drafts[0][1], drafts[1][1], strict=True)
                   for a, b in zip(first, second, strict=True)]
        if changes != [False, False, False, True]:
            raise AssertionError("The comparison requires three identical questions")
    signatures = {request for _, request, _ in audits}
    return result, {
        "assembly": len(drafts), "audits": len(audits),
        "repeated_audits": len(audits) - len(signatures),
        "calls": len(drafts) + len(audits),
        "input_characters": sum(row[0] for row in drafts + audits),
        "included_body": sum(row[2] for row in audits),
        "skills": [[question.skill for question in group] for group in result.practice],
    }


def attempts(client, path):
    def submit(learner, group, answers):
        headers = {"X-Learner-Id": learner}
        response = client.post(f"{path}/practice/{group}", headers=headers, json={"options": answers})
        response.raise_for_status()
        review = client.get(f"{path}/lesson-review", headers=headers)
        review.raise_for_status()
        data = response.json()
        return {"group": group + 1, "correct": sum(item["correct"] for item in data["result"]),
                "mastered": data["progress"]["mastered"], "review": review.json()["state"]}

    return {
        "first_then_transfer_error": [submit("a", 0, [0, 0]), submit("a", 1, [0, 1])],
        "second_only": [submit("b", 1, [0, 0])],
        "retry_first": [submit("c", 0, [0, 1]), submit("c", 0, [0, 0])],
    }


def replay(database):
    # Import the app after isolating cloud and database configuration.
    from knowterra import lesson_generation as gen
    from knowterra.main import create_app
    from knowterra.model import Settings
    from knowterra.schema import ProjectDefinition
    from knowterra.store import Store
    from test_maas_routing_and_cache import _make_mock_responder, _sample_material, _sample_node

    settings = Settings(database=database, scripted_lessons=True)
    node, materials = _sample_node("m"), _sample_material("m")
    responder = _make_mock_responder("m", 1, [])
    with (patch.object(gen, "complete", side_effect=responder),
          patch("knowterra.lesson_script.complete", side_effect=responder)):
        lesson = gen.generate_lesson(settings, "offline", node, materials, {}, separate_practice=True)
    if not lesson.practice_pending:
        raise AssertionError("Expected the lesson to be readable before exercise generation")
    node.lesson, regular = measure(gen, responder, settings, lesson, replace_fourth=False)
    retried, replacement = measure(gen, responder, settings, lesson, replace_fourth=True)
    if node.lesson.practice != retried.practice or regular["skills"][1][1] != "情境迁移":
        raise AssertionError("Final questions, feedback, evidence or transfer position changed")
    if [[q.answer_index for q in group] for group in node.lesson.practice] != [[0, 0], [0, 0]]:
        raise AssertionError("Fixture keys changed, update the learner scenarios before comparison")

    store = Store(database)
    store.initialize()
    definition = ProjectDefinition.model_validate(dict(
        title="练习回放", description="离线样例",
        regions=[dict(id="net", title="网络", summary="拥塞控制", nodes=[node])],
    ))
    pid = store.create_project(definition, materials)
    with TestClient(create_app(settings)) as client:
        progress = attempts(client, f"/api/projects/{pid}/nodes/{node.id}")
    return {
        "regular": regular,
        "one_replacement": replacement,
        "c8_request_target_met": (
            regular["calls"] <= 5 and replacement["calls"] <= 7
            and regular["repeated_audits"] == replacement["repeated_audits"] == 0
        ),
        "learners": progress,
    }


if __name__ == "__main__":
    revision = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    with TemporaryDirectory() as directory:
        db = Path(directory) / "replay.sqlite3"
        overrides = {"KNOWTERRA_" + key: "" for key in (
            "DATABASE_URL", "OBS_ENDPOINT", "OBS_BUCKET", "OBS_ACCESS_KEY", "OBS_SECRET_KEY",
            "MODEL_URL", "MODEL_NAME", "API_KEY",
        )}
        with patch.dict(os.environ, {**overrides, "KNOWTERRA_DB_PATH": str(db)}):
            report = replay(db)
    print(json.dumps({"commit": revision, "mode": "offline-fixture", **report}, ensure_ascii=False, indent=2))
