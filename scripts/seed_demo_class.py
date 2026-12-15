"""Seed or clear a project's simulated classroom in SQLite or PostgreSQL/GaussDB."""

import argparse
import json
import os
from pathlib import Path
from random import Random
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from backend.knowterra.model import Settings
from backend.knowterra.schema import Node, ProjectDefinition
from backend.knowterra.store import Store


DEMO_LEARNERS_LIKE = "demo-stu-%"


def demo_answers(node: Node, passed: bool, rng: Random) -> list[dict]:
    questions = node.lesson.practice[0] if node.lesson and node.lesson.practice else []
    if not questions:
        if node.quiz:
            questions = [node.quiz]
        else:
            return [{
                "correct": passed, "selected_option": 0 if passed else 1, "answer_index": 0,
                "review_page": node.lesson.pages[0].id if node.lesson else None,
                "hint": None if passed else f"模拟错因：还没有辨清「{node.title}」的适用条件。",
            }]
    missed = rng.randrange(len(questions)) if not passed else None
    answers = []
    for index, question in enumerate(questions):
        correct = index != missed
        answer = question.answer_index
        selected = answer if correct else (answer + 1) % len(question.options)
        feedback = getattr(question, "feedback", [])
        answers.append({
            "correct": correct, "selected_option": selected, "answer_index": answer,
            "review_page": getattr(question, "review_page", None), "explanation": question.explanation,
            "hint": feedback[selected] if feedback else None,
        })
    return answers


def seed_demo_class(store: Store, project_id: str, count: int, *, reset: bool = False) -> None:
    with store.connection() as db:
        if store.backend == "sqlite":
            db.execute("BEGIN IMMEDIATE")
        row = db.execute("SELECT definition FROM projects WHERE id = ?", (project_id,)).fetchone()
        if row is None:
            raise ValueError(f"找不到项目 {project_id}")
        db.execute("DELETE FROM learner_progress WHERE project_id = ? AND learner_id LIKE ?",
                   (project_id, DEMO_LEARNERS_LIKE))
        db.execute("DELETE FROM lesson_attempts WHERE project_id = ? AND learner_id LIKE ?",
                   (project_id, DEMO_LEARNERS_LIKE))
        if reset:
            return

        definition = ProjectDefinition.model_validate_json(row["definition"])
        nodes = [node for region in definition.regions for node in region.nodes]
        rng = Random(project_id)
        for student in range(count):
            learner_id = f"demo-stu-{student + 1:02}"
            activity = 0.35 + (student % 7) * 0.09
            for index, node in enumerate(nodes):
                if index != student % len(nodes) and rng.random() >= activity:
                    continue
                tried = index == student % len(nodes) or rng.random() < 0.8
                mastered = tried and rng.random() < activity
                attempts = 1 + rng.randrange(3) if tried else 0
                last_option = None
                for attempt in range(attempts):
                    answers = demo_answers(node, mastered and attempt == attempts - 1, rng)
                    last_option = answers[0]["selected_option"]
                    revision = node.lesson.first_practice_revision if node.lesson else 0
                    db.execute("""
                        INSERT INTO lesson_attempts (project_id, node_id, set_index, learner_id, result)
                        VALUES (?, ?, 0, ?, ?)
                        """, (project_id, node.id, learner_id,
                              json.dumps({"revision": revision, "answers": answers}, ensure_ascii=False)))
                db.execute("""
                    INSERT INTO learner_progress (project_id, node_id, learner_id, explored, mastered, attempts, selected_option)
                    VALUES (?, ?, ?, 1, ?, ?, ?)
                    """, (project_id, node.id, learner_id, int(mastered), attempts, last_option))


def main(argv: list[str] | None = None) -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--project", required=True)
    parser.add_argument("--count", type=int, default=30)
    parser.add_argument("--reset", action="store_true")
    parser.add_argument("--db", type=Path, help="SQLite path (defaults to KNOWTERRA_DB_PATH)")
    parser.add_argument("--database-url", help="PostgreSQL/GaussDB URL (defaults to KNOWTERRA_DATABASE_URL)")
    args = parser.parse_args(argv)
    if not args.reset and args.count < 1:
        parser.error("--count must be positive")
    database_url = (args.database_url if args.database_url is not None
                    else "" if args.db is not None
                    else os.environ.get("KNOWTERRA_DATABASE_URL", "")).strip()
    database = args.db if args.db is not None else Settings.from_environment().database
    if not database_url and not database.is_file():
        parser.error(f"SQLite database does not exist: {database}")
    store = Store(database, database_url=database_url)
    store.initialize()
    try:
        seed_demo_class(store, args.project, args.count, reset=args.reset)
    except ValueError as error:
        parser.error(str(error))
    print(f"{args.project} removed demo learners" if args.reset else f"{args.project} seeded {args.count} demo learners")


if __name__ == "__main__":
    main()
