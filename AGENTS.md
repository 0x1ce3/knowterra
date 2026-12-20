# Repository Guidelines (`AGENTS.md`)

## Project Overview

KnowTerra transforms courseware (`PDF` / `PPTX`) and structured knowledge graphs into an interactive document-canvas and tech-tree learning workspace.

- **Backend (`backend/knowterra/`)**: Python 3.11+ FastAPI application serving REST endpoints (`/api/status`, `/api/worlds`, `/api/worlds/:id`, `/api/worlds/:id/sources/:number`, `/api/worlds/:id/nodes/:node_id/progress`, `/api/worlds/:id/chat`) and static frontend assets from `frontend/dist/`. Backed by SQLite (`.data/knowterra.sqlite3` by default), `pypdf`, `python-pptx`, `httpx` (OpenAI-compatible chat/generation endpoint), and built-in Data Structures example curriculum (`example.py`, `example_lessons.py`).
- **Frontend (`frontend/`)**: Vite 7 + React 19 + TypeScript (strict) + Tailwind CSS v4 + Shadcn UI (`new-york`, Neutral palette) + `@xyflow/react` + `@dagrejs/dagre` + `recharts` + `katex`.

---

## Architecture & UI Rules

1. **Strict Shadcn UI Only**
   - All UI controls, containers, forms, navigation chrome, buttons, badges, tables, charts, dialogs, sheets, and sliders must use Shadcn UI primitives from `frontend/src/components/ui/` (and `@/components/ui/chart` for Recharts).
   - Do not create hand-rolled custom controls or custom component stylesheets outside `frontend/src/styles.css` theme tokens and React Flow CSS variable bindings.
   - Note: `npx shadcn@latest add ...` may emit `import { cn } from "cn"` in this repo setup; always replace `"cn"` with `"@/lib/utils"` after adding primitives.

2. **Two-View Main Workspace**
   - **`看文档` (`DocumentCanvas.tsx`)**: Default view. Renders all knowledge nodes in the active world simultaneously as connected, full-content Word-style `DocumentCard` components on a single infinite `@xyflow/react` canvas laid out with `@dagrejs/dagre` using measured card heights to prevent overlap. Interactive card regions (`Button`, `ToggleGroup`, `RadioGroup`, `Slider`, `BuiltInLab`, embedded flow diagrams) use `nodrag` / `nowheel` where needed so interactions do not conflict with canvas navigation.
   - **`总览` (`OverviewAtlas.tsx`)**: Tech-tree dependency DAG displaying compact node cards (region badge, title, completion icon). Clicking any node switches back to `看文档` and centers the viewport on that document card.
   - Do not reintroduce extra top-level workspace tabs beyond these two views.

3. **Zero Descriptive Fluff / Zero AI-Slop Styling**
   - Keep UI chrome utilitarian and terse. Do not add decorative `Sparkles` icons, hero taglines, instructional hint bars, `DialogDescription` copy, empty-state helper paragraphs, preset AI prompt pills, or redundant descriptive labels.
   - The right-hand `问答` drawer (`Tutor.tsx`) stays collapsed by default and opens on user toggle.

4. **Known Library Constraints**
   - `react-resizable-panels` v4 (`ResizablePanel`) treats numeric `defaultSize` / `minSize` / `maxSize` values as **pixels**, not percentages. Always pass percentage strings (`"70%"`, `"30%"`, `"45%"`).
   - Nested `@xyflow/react` diagrams inside canvas nodes must isolate pointer/wheel handling (`nodrag nowheel`) and call `fitView` with `ResizeObserver` + low `minZoom` (`0.25`) so containers scale cleanly inside resizable panels.

---

## Development & Verification Commands

Run all commands from the repository root (`KnowTerra/`):

```powershell
# Initialize .venv and install backend & frontend dependencies
python scripts/setup.py

# Interactive TUI to configure .env
python scripts/configure_env.py

# Start both backend (8765) and frontend (5173) dev servers
python scripts/start_dev.py

# Or install / start manually:
python -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
npm --prefix frontend ci
.\.venv\Scripts\python -m uvicorn knowterra.main:app --app-dir backend --host 127.0.0.1 --port 8765 --reload --reload-dir backend
npm --prefix frontend run dev

# Type-check and build production bundle (also served directly by FastAPI on /)
npm --prefix frontend run build

# Run backend unit tests
.\.venv\Scripts\python -m unittest discover -s backend/tests
```

Optional environment variables (configured via root `.env`, copied from `.env.example`):
- `KNOWTERRA_MODEL_URL`: OpenAI-compatible base URL or full `/chat/completions` URL.
- `KNOWTERRA_MODEL_NAME`: Chat model identifier.
- `KNOWTERRA_API_KEY`: API key (optional for unauthenticated local models).
- `KNOWTERRA_DB_PATH`: Override SQLite database path (defaults to `.data/knowterra.sqlite3`).

---

## Lesson validation

**Never sacrifice teaching depth or completeness to fit a word, page or stage count.** Knowledge complexity determines how much to teach. Cognitive load determines how much appears at once. Keep the teaching plan, semantic pages, screen layout and model request boundaries independent. A teaching action may span several pages and a stage may recur. Use additional pages, stepwise disclosure, scrolling and experiments alongside explanations to manage density. Preserve necessary reasoning, conditions, examples, citations and corrective feedback in order. Never truncate, merge distinct goals, hide required material as optional or reject correct work solely to meet layout targets.

When a technical budget is exhausted, preserve verified progress and explicitly track unfinished work for continuation. Test long valid examples alongside invalid ones, including persistence, practice, foreground requests and background generation. Measure time to readable content and total calls separately. A structurally accepted draft still requires independent subject-matter checks.

**Teaching quality and correctness take precedence over every other objective.** Keep source coverage, applicable conditions, derivations, the student's visible evidence, feedback and grading consistent. Verify each critical claim against the original or an independent derivation. If a claim cannot be established, keep the verified material readable, flag the gap, and withhold affected grading and mastery credit. A verified error that could misteach or misgrade blocks release of the affected capability until it is fixed and retested. Never trade these requirements for speed, cost, visual complexity, more interactions or a higher ready rate.

Check whether a student can explain the decisive step and solve a changed example without hints. Report missing targets and wrong explanations independently of feature availability. Distinguish a software test or an expert review from evidence of actual student learning. See the [teaching plan](docs/知洲_陌生课件交互教学开发规划.md#quality-first).

Task-book hard constraint 8 applies to every lesson-generation BLOCK rule. When adding or tightening a rule, add a paired positive regression test that executes the rule on a known-valid sample and asserts it passes. Keep the invalid-sample test to verify that the rule still blocks the intended case.

Freeze a clean Git commit before online lesson acceptance. Record the commit in every draft and report, and leave tracked code unchanged until the batch ends. Any subsequent code change requires a new acceptance round. Report how many nodes entered writing, terminal failures by stage, and the rejected-draft numerator and readable-response denominator.

## Frontend performance checks

For changes affecting the interactive world, compare the same course, viewport and rendering resolution before and after. Count actual WebGL renders, not animation callbacks or video frames. Report idle, drag and release FPS, p95 frame intervals, geometry and texture counts, and any long frames. Target 60 FPS on the reference desktop and 30 FPS on constrained hardware. Identify emulated viewports separately from physical devices. Check that orbiting keeps the same resolution and models, that repeated navigation releases assets and that reduced motion, hidden tabs and dialogs suspend ambient work.

## Completion reports

At the end of every task, briefly evaluate the result against the user's goal. State what was delivered, what remains incomplete or falls short, and what has and has not been verified. Distinguish offline fixtures from live results. If no known gaps remain, say so within the scope of the checks performed.

Include a candid retrospective every time. Lead with the most consequential shortfall for a student, teacher or maintainer. Explain the decision or assumption behind it, what the earlier checks missed, the observed impact, and how the next check will catch it. Distinguish confirmed causes from hypotheses. Give a concrete counterexample or comparison where available. Even after acceptance, identify the limits of the evidence and the trade-off made. Never invent a defect to fill this section.

Own follow-through on known issues. Fix what fits the current task. Record unresolved issues in the project plan with the affected behavior, a named follow-up stage and a concrete verification criterion. Review these entries when starting that stage, and close them only with evidence. Preserve autonomous on-demand generation and track coverage, explanation quality and latency together.

Before implementation, read the relevant open items in the [project plan](docs/知洲_UI7-UI10_生成式知识世界前端总规划.md) and reproduce applicable failures. At handoff, distinguish fixed and retested, mitigated, open, and unverified items. For each unresolved item record its priority, next action, target stage, and a reproducible check with a pass condition. If an item slips, explain why and keep its original baseline. Acceptance of a stage does not close its open issues. Keep the chat summary concise and put supporting details in the plan or report.

For teaching changes, distinguish source coverage, correct explanations, first-attempt success, retries and transfer to unfamiliar examples. For speed or cost claims, include both successful and failure paths, the comparison baseline, sample size and measurement boundaries. Keep model requests, character counts, token usage, billed cost and user-visible time separate. Verify that optimizations preserve evidence, feedback, assessment quality, prior progress and published content.

## Git Workflow

- Active initial v1 development is currently consolidated on `main`.
- For subsequent features after v1, create a dedicated feature branch off `main` and merge cleanly once tests and builds pass.
- Commit after completing each step, following [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `chore:`, `docs:`, `refactor:`, `test:`, etc.).
