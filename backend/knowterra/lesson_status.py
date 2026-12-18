"""Read-only delivery state shared by the API, chapter scheduler and offline inventory.

The queue may have finished returning a readable draft while the content is
still partial. Never rewrite historical generation metrics to express this.
"""

from typing import Literal

from .schema import Lesson, LessonStatus, Node


def effective_status(lesson: Lesson) -> LessonStatus:
    if lesson.status == LessonStatus.failed:
        return LessonStatus.failed
    if (lesson.status == LessonStatus.partial or lesson.generation_stats.withheld_pages
            or any(p.placeholder or p.degraded for p in lesson.pages)):
        return LessonStatus.partial
    return LessonStatus.ready


def content_status(node: Node) -> Literal["ready", "partial", "missing"]:
    """For teachable nodes only. Old block-only lessons require no generation."""
    if node.lesson is None:
        return "ready" if node.blocks else "missing"
    return "ready" if effective_status(node.lesson) == LessonStatus.ready else "partial"


PRACTICE_INCOMPLETE = "练习生成未完成，已保留全部讲解。"


def practice_only(lesson: Lesson | None) -> bool:
    """Recognize the legacy inline quiz failure only, never an ordinary deferred quiz."""
    return bool(lesson and lesson.source == "scripted" and lesson.status == LessonStatus.partial
                and not lesson.practice and not lesson.practice_pending
                and PRACTICE_INCOMPLETE in lesson.review_flags
                and not lesson.generation_stats.withheld_pages
                and not any(p.placeholder or p.degraded for p in lesson.pages))


def publication_issue(lesson: Lesson) -> str | None:
    if practice_only(lesson):
        return "本节测验组装失败，请先补全测验。"
    if lesson.generation_stats.withheld_pages:
        return "本节仍有正文推理待核对，请先补全讲解。"
    if effective_status(lesson) != LessonStatus.ready:
        return "本节尚未完整生成，请先补全讲解。"
    return None


def protected_lesson(lesson: Lesson | None) -> bool:
    return bool(lesson and (lesson.published_at or lesson.reviewed_by_teacher))


def quality_status(lesson: Lesson | None) -> Literal["unscored", "stale", "incomplete", "scored"]:
    if not lesson or not lesson.quality:
        return "unscored"
    # Quality uses the generator, which imports the chapter scheduler.
    from .quality import has_current_score
    if not has_current_score(lesson):
        return "stale"
    return "scored" if lesson.quality.total is not None else "incomplete"
