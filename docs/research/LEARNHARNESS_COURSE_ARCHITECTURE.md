# Palimpsest Course — LearnHarness plugin architecture (course architect map)

**Status:** implementation-binding architecture. Maps `../LEARNHARNESS_PLUGIN_DESIGN.md`
(binding) onto verified LearnHarness extension points.
**Date:** 2026-12-09. **Mode:** READ-ONLY research; this document is the writer's spec.

**Citation shorthand.** `LH` = `learnharness-src/` (host repo). `PX` = `readest-src/`
(Palimpsest repo). Every API claim carries `file:line`. Prose/boundary claims cite the
contract document and section. All line numbers were read directly from the listed files.

---

## 0. Conflict-resolution rules (applied everywhere below)

1. **Host-native wins.** Where the design sketch and a host contract disagree, the host
   contract wins. Examples applied here:
   - The plugin **cannot create native teaching sessions** — the only session navigation
     exposed to plugins is `ctx.app.openSession(id)` (`LH/src/core/plugins.ts:364`), and
     `ctx.agents` conversations are explicitly "Persistent plugin conversations, not
     native data/chats sessions" (`LH/src/core/plugins.ts:157`). Therefore the lesson
     runs in a **host-native teaching session**; the plugin contributes instructions, one
     question type, and teacher tools. It never forks the conversation loop.
   - Plugins **cannot write core learning data**: `ctx.learning` is read-only
     (`LH/src/core/plugins.ts:154`; authoring guide: "Write derived feature data to
     plugin state, never core learning files", `LH/docs/plugin-authoring.md:536-539`).
     Therefore "Palimpsest's evidence supports progression decisions" is realized as
     *evidence surfaced to the host's teacher agent*, not as a second policy engine.
   - Native `confidence` exists only on builtin **quiz** answers
     (`LH/src/core/plugin-submissions.ts:37`, `:175`). Our check is a plugin question, so
     confidence is carried **inside the plugin answer payload** (§5.2), not as a host field.
   - Only the host's existing `conclude` tool records a practice problem's final
     assessment (`LH/docs/plugin-problem-contract.md`, "Shared lifecycle"). The plugin's
     `processSubmission` returns **observations only** (`LH/src/core/plugin-problems.ts:47`).
2. **No upfront quiz (owner rule #6).** There is no diagnostic phase, no placement test,
   and no settings ceremony at import or first open. The first confidence-tagged attempt
   is a single in-flow **lesson beat** posed by the host teacher inside a normal lesson
   (predict-before-explain, or after explanation when the host's global style says so).
   The plugin ships no "assessment mode" code path at all.
3. **No second settings universe (owner rule #2, brief "What stays with LearnHarness").**
   The plugin registers exactly one Settings page (`registerSettings`,
   `LH/src/core/plugins.ts:309-316`) containing only *book/local* toggles (discovery
   folder, telemetry opt-in). Teaching style, model/provider, and progression are never
   exposed.

---

## 1. The plugin at a glance

Community package `palimpsest-course` (id reserved in plugin manifest; not a core-plugin
id — those four are reserved, `LH/docs/plugin-authoring.md:157`).

```text
<learning data>/plugins/palimpsest-course/
  dist/
    manifest.json        # apiVersion:1, id, name, version, minAppVersion (LH/src/core/plugins.ts:30-35)
    main.js              # browser ES module (frontend activate)
    backend.cjs          # Node CommonJS module (backend activate; Node built-ins stay external)
    assets/              # cover thumbnails, icons
  data/                  # plugin-owned, persistent; never distributed (LH/docs/plugin-authoring.md:140-144)
    books/<bookHash>/    # unpacked hpub: book.pdf, content.md, manifest.json, assets/
    events.jsonl         # additive, versioned event stream (append-only)
    ledger.json          # misconception hypotheses + FSRS state + capability ledger (derived)
    route.json           # per-book TOC route + undoable skip records
    settings.json        # plugin-local settings (discovery folder, flags)
    # data/agents/, data/tasks/, data/usage.jsonl are RESERVED for the host
```

Manifest facts: `apiVersion: 1`, lowercase-hyphen `id`, `name`, numeric `version`,
`minAppVersion`; at least one of `main`/`backend` required; entry filenames are bare
`dist/` filenames (`LH/docs/plugin-authoring.md:121-137`; enforced at
`LH/src/core/plugins.ts:394-408`). We ship **both** `main.js` and `backend.cjs` because
hpub unpacking and Palimpsest-library discovery need Node `fs` in the backend
("leave Node built-ins external in the CommonJS backend",
`LH/docs/plugin-authoring.md:136`).

## 2. Design element → real host extension point map

| # | Design element (DESIGN.md) | Host mechanism (verified) |
|---|---|---|
| 1 | Standalone hpub import | Backend `ctx.handle("importHpub", …)` (`LH/src/core/plugins.ts:184`) called from frontend via `ctx.call` (`:337`); backend validates/unpacks with Node fs into `ctx.dataDirectory` (`:146`). File picked with a native `<input type="file">` in the plugin view (no host file-picker API exists — `LH/docs/plugin-authoring.md:494-498`). |
| 2 | Palimpsest discovery | Backend `ctx.handle("discoverPalimpsest", …)` scans a user-configured folder (Settings text row) for `*.hpub`; Palimpsest is **optional** — same import code path as #1. No Palimpsest process, API, or install is required. |
| 3 | Book-ordered course + undoable smart skips | Plugin-owned route in `data/route.json`; rendered with `ctx.ui.mountTree` (`LH/src/core/plugin-ui.ts:209`; tree contract `LH/docs/plugin-tree-contract.md`). Skips are route records with an undo action per row; the plugin supplies a **recommendation**; host progression decides. |
| 4 | One lesson beat (predict/explain/diagnose) | Host-native teaching session + `ctx.registerInstructions({agents:["teacher"], text})` (`LH/src/core/plugins.ts:168`) + one teacher tool `course_state` via `ctx.registerTools` (`:172`) + one question type via `ctx.registerQuestionType` (`:176`). The host builds the native posing tool; the teacher model poses it with `{type:"predict"\|"check", nodeId}` (`LH/src/core/plugin-questions.ts:13`). |
| 5 | Confidence-tagged attempt | Part of the plugin question `answerSchema` (§5.2): one tap sure/think-so/guessing stored in the saved answer JSON. The renderer is `ctx.registerQuestionRenderer` (`LH/src/core/plugins.ts:328`; editor contract `LH/src/core/plugin-questions.ts:59-70`). |
| 6 | Misconception diagnosis + page-cited repair | `gradeAnswer` (`LH/src/core/plugin-questions.ts:41`) runs **after validation, before save**, returns finite JSON observations (contract §6). The repair *prose* is written by the host teacher from plugin-supplied instructions + the page anchor returned in observations; the plugin never writes tutor text into the chat. |
| 7 | Host-owned progression | No plugin code. The plugin exposes evidence via `course_state` tool output and teacher instructions; LearnHarness's plan/progression decides advancement. Plugin contributes nothing to practice enrollment or mastery math. |
| 8 | Provenance labels | Three labels (book-anchored / derived / beyond-book) enforced two ways: (a) teacher instructions require the label prefix and the anchor whitelist check; (b) `course_state` returns the anchor whitelist (valid `(page, md_char_start, md_char_end)` spans from the hpub manifest) and the renderer badge-labels saved outcomes (`ctx.ui.mountBadge`, `LH/src/core/plugin-ui.ts:197`). A citation that fails the whitelist is omitted by construction: the tool only returns whitelisted spans. |
| 9 | Deep link back to Palimpsest | Frontend builds `readest://book/{bookHash}?cfi=…` links — the app's custom scheme form is `readest://book/{bookHash}/…` (`PX/apps/readest-app/src/utils/deeplink.ts:41-45`); the reader already honors `?cfi=` and `?ids=` query params (`PX/apps/readest-app/src/app/reader/components/FoliateViewer.tsx:810-812`). `window.open` / anchor with `noopener noreferrer` from plugin UI (links in `mountMarkdown` keep native new-tab behavior, `LH/docs/plugin-authoring.md:~434` "Markdown"). |
| 10 | Additive event log | Plugin-owned append-only `data/events.jsonl` under `ctx.dataDirectory` (atomic writes per `LH/docs/plugin-authoring.md:527`). Host events (`turn-settled`) are *hints, not durable replay* (`LH/src/core/plugins.ts:186-194`), so durability is the plugin's job. Palimpsest **imports** this file (read-only); two apps never write each other's derived state. |
| 11 | Offline-only simulator restriction | A separate `eval/` module run manually (never registered in `activate`) that replays `events.jsonl` against a policy and compares predicted next-attempt outcomes. It may use `ctx.inference.complete` (`LH/src/core/plugins.ts:119`) in an *offline lint* run. DESIGN.md §5 "Not built": sims never run in the lesson path and never certify learning. |

### What is deliberately NOT used

- **`ctx.documents.toMarkdown`** (`LH/src/core/plugins.ts:340-347`) — for ad-hoc PDF→MD
  conversion (25 MiB / 1,000-page caps, `LH/docs/plugin-authoring.md:507`). An hpub
  already ships `content.md` + `manifest.json`; converting its PDF would destroy the
  page alignment that is the entire point. v1 does not touch it.
- **`ctx.registerSubmissionInterceptor`** (`LH/src/core/plugins.ts:304`) — no learner-input
  transformation is needed for the first version. Revisit only if reading-telemetry
  probes (experimental) need pending-input handling.
- **`ctx.registerProblemType`** (`LH/src/core/plugins.ts:180`) — deferred (§8). The first
  beat is a teaching *question* (predict/check), not a practice problem; practice
  problems join only when verify-use composition beats need multi-submission problems
  with host `conclude`.
- **`openSurface`** (`LH/src/core/plugin-ui.ts:226,231`) — deferred; the route lives in
  the plugin view, not an overlay.
- **Views/actions on sessions**: `placeAction` with `sessions:["teaching"]`
  (`LH/src/core/plugins.ts:240`) for a "Course: section N" top-bar action on teaching
  sessions is *optional polish*; v1 uses the view + teacher tool instead.

## 3. Minimal module set (Karpathy: no speculative abstractions)

Backend (`src/backend/*.ts`, bundled to `dist/backend.cjs`):

| Module | Exports | Why it exists |
|---|---|---|
| `hpub.ts` | `validateHpub(dir)`, `unpackHpub(filePath\|buffer, dest)` | Validates required entries `book.pdf`, `content.md`, `manifest.json` (PX convention: `PX/apps/readest-app/src/utils/hpub.ts:18-21`; sample: `PX/apps/readest-app/src-tauri/resources/sample-book.hpub`) and unpacks to `data/books/<hash>/`. |
| `import.ts` | `registerImportHandlers(ctx)` → `ctx.handle("importHpub"…)`, `ctx.handle("discoverPalimpsest"…)` | Single entry for both standalone and discovery flows (same code path — brief rule #3). Computes `bookHash` = SHA-256 of `book.pdf` bytes (book identity = existing book hash, DESIGN.md §7). |
| `manifest.ts` | `loadBook(bookHash)`, `sectionIndex(book)`, `pageSpansFor(book, mdStart, mdEnd)`, `passage(book, anchor)` | **Lexical/page retrieval only** (DESIGN.md §7): sections = heading-delimited spans of `content.md`; page anchors = intersection with `manifest.alignment[]`. No embeddings, no vector DB. |
| `route.ts` | `buildRoute(book)`, `firstUnfinished(bookHash)`, `recordSkip(bookHash, sectionId, reason)`, `undoSkip(bookHash, skipId)` | TOC-ordered route + undoable skip records in `data/route.json`. Skip *recommendations* are computed here from `ledger.json`; the decision stays with the host. |
| `events.ts` | `appendEvent(event)`, `foldEvents()` | Append-only `events.jsonl` (stable idempotent event IDs: `<bookHash>:<uuid>` with content-hash dedupe); `foldEvents` rebuilds `ledger.json`. |
| `ledger.ts` | `recordAttempt`, `hypothesesFor(conceptSlug)`, `recordCapability`, fsrs stub | Graded events, confidence, misconception hypotheses ("likely believes X" + supporting events + confidence), capability ledger, FSRS card state. One JSON file, versioned schema. |
| `question.ts` | `registerCheckType(ctx)` → `ctx.registerQuestionType` | The single question type `palimpsest-check` (§5). |
| `teachertools.ts` | `registerCourseTools(ctx)` → `ctx.registerTools({agents:["teacher"], …})` | One read-only tool `course_state` (§4). Plus `registerInstructions({agents:["teacher"], text})` with the behavior contract (§6). |
| `activate.ts` | `activate(ctx)` | Wires the above; `ctx.cleanup` (`LH/src/core/plugins.ts:152`). No other backend modules. |

Frontend (`src/frontend/*.ts`, bundled to `dist/main.js`):

| Module | Exports | Why it exists |
|---|---|---|
| `library.ts` | view `library` via `ctx.registerView` (`LH/src/core/plugins.ts:291`) | Import button (native file input), discovery list, book cards with `mountMarkdown` excerpts and `mountTree` route, "Continue course" → `ctx.app.openSession` (`:364`) of the course's teaching session, source-page links (`deeplink.ts`). |
| `check-renderer.ts` | `ctx.registerQuestionRenderer` for `palimpsest-check` | Question card, answer editor, confidence control, answered view with provenance badge (`mountBadge`) and source-page link. |
| `deeplink.ts` | `sourceLink(bookHash, anchor)` | Builds `readest://book/{bookHash}?cfi={cfi}` (`PX/.../deeplink.ts:41-45`; reader honors `?cfi=`, `PX/.../FoliateViewer.tsx:810-812`). |
| `settings.ts` | `ctx.registerSettings({rows})` | Three rows: Palimpsest books folder (text), telemetry flag (toggle, default off), experiments (toggle, default off). |
| `activate.ts` | `activate(ctx)` | Wires the above. |

That is 17 files total including manifests. Anything not listed (surfaces, interceptors,
problems, workers, agents) is deferred or excluded.

## 4. Exact host calls in the lesson path

1. **Frontend**: learner picks an `.hpub` (native `<input type="file">`) or hits
   "Discover" → `await ctx.call("importHpub", {file})` / `ctx.call("discoverPalimpsest")`
   (`LH/src/core/plugins.ts:337`, backend handler at `:184`). Backend unpacks into
   `data/books/<hash>/`, appends `book.imported` event, returns `{bookHash, title, sectionCount}`.
2. **Frontend**: `library` view calls (via `ctx.call("courseRoute", {bookHash})`) and
   renders `mountTree` (`LH/src/core/plugin-ui.ts:209`) with one row per section:
   status cell (unfinished/settled/skipped), undo action on skipped rows
   (tree rows support plugin-owned action content; `LH/docs/plugin-tree-contract.md`,
   "Controlled configuration").
3. **Learner starts a native teaching session** (host UI; plugins cannot create one —
   `LH/src/core/plugins.ts:364` is navigation-only). The plugin's teacher instructions
   (`registerInstructions`, `:168`) tell the teacher: begin at `course_state`'s current
   section; open with at most one predict beat; never run a diagnostic batch.
4. **Teacher model** calls native tool `course_state` (registered via `registerTools`,
   `:172`, contributed to the **teacher** agent only; tool naming rules
   `LH/docs/plugin-authoring.md:551`). Handler returns frozen JSON:
   `{bookHash, title, section: {id, heading, mdSpan, pages:[…], passage}, evidence:
   {hypotheses, settledConcepts, routeNote}, anchorWhitelist: [{page, md_char_start,
   md_char_end}]}`.
5. **Teacher model** poses the beat with the host-built teach tool for
   `palimpsest-check`: parameters `{type:"predict"|"check", nodeId, question, payload}`
   (`LH/src/core/plugin-questions.ts:13`; `nodeId` must be a live plan node per the
   question contract §2). Payload = `{conceptSlug, sectionId, anchor, prompt}` where
   `anchor` is whitelisted. `showThinking: true` (plugin policy field,
   `LH/src/core/plugin-questions.ts:34`).
6. **Learner answers** in the plugin renderer editor (`mountAnswerEditor`,
   `LH/src/core/plugin-questions.ts:75`; handle contract `:59-70`). The editor publishes
   `{status:"ready", value:{answer, confidence}}` via `onChange` (`:56`).
7. **Host** validates (`validateAnswer`, `:40`), runs `gradeAnswer` (`:41`) — plugin-side
   synchronous misconception match returning `{matchedHypothesisId|null, confidence,
   conceptSlug, anchor}` — then saves the native answer envelope (question contract §6).
   Grading runs inline; no extra LLM pass (question contract §6).
8. **Host teacher** reads the saved grading JSON (it reaches the model per contract §6)
   and writes the page-cited repair per the instructions protocol. **Host progression**
   advances the plan. Plugin appends a `lesson.attempt` event (via the same backend,
   triggered from `gradeAnswer`).
9. **Session end**: teacher's closing turn produces the capabilities report from
   `course_state` output (capabilities gained, uncertainties, updated route). Plugin
   appends `lesson.session_ended` with capability records. The report is prose from the
   host model, not a plugin scorecard.

## 5. Contracts the plugin defines

### 5.1 `palimpsest-check` question type (`contractVersion: 1`)

Registered with `ctx.registerQuestionType` (`LH/src/core/plugins.ts:176`); definition
shape at `LH/src/core/plugin-questions.ts:29-41`.

```ts
{
  id: "palimpsest-check",             // [A-Za-z0-9_-], 1-128 (question contract §2)
  label: "Palimpsest check",
  contractVersion: 1,
  showThinking: true,
  questionSchema: Type.Object({
    conceptSlug: Type.String(),
    sectionId: Type.String(),
    anchor: Type.Object({ page: Type.Integer(), md_char_start: Type.Integer(), md_char_end: Type.Integer() }),
    prompt: Type.String(),
  }),
  answerSchema: Type.Object({
    answer: Type.String(),
    confidence: Type.Union([Type.Literal("sure"), Type.Literal("think-so"), Type.Literal("guessing")]),
  }),
  teach: { toolName: "palimpsest_check", description: "Pose one page-anchored check for the current course section." },
  // probe: intentionally omitted v1 (question contract §2: at least one variant required)
  validateQuestion: ({input}) => whitelistAnchor(input.anchor) ? undefined : ["anchor is not in the book manifest"],
  validateAnswer: ({answer}) => answer.answer.trim() ? undefined : ["answer is empty"],
  gradeAnswer: ({input, answer}) => diagnose(input, answer),   // sync, finite JSON, §5.3
}
```

Schema hygiene follows the bounded finite-JSON/local-reference policy (question
contract §3). `validateQuestion`/`validateAnswer` are synchronous refinements returning
`undefined | string[]` (`LH/src/core/plugin-questions.ts:39-40`).

### 5.2 Confidence inside the payload — why

`PluginBuiltinSubmissionAnswer.confidence` is a **native quiz-only** field
(`LH/src/core/plugin-submissions.ts:37`, enforced at `:175`). Plugin-question answers
are opaque JSON (`LH/src/core/plugin-submissions.ts:43`,
`LH/docs/plugin-session-extension-contract.md` §2), so the sure/think-so/guessing tap is
part of `answerSchema`. It persists verbatim in the saved answer envelope (question
contract §6) and flows into `gradeAnswer` context (`LH/src/core/plugin-questions.ts:41`).

### 5.3 `diagnose(input, answer)` — misconception diagnosis without an LLM

Pure function, unit-testable, deterministic:

1. Load live hypotheses for `input.conceptSlug` from `data/ledger.json`
   (shape: `{hypothesisId, statement, discriminatingChecks:[{pattern, weight}], confidence, events:[eventId]}`).
2. Match `answer.answer` against each hypothesis' `discriminatingChecks` (lexical
   patterns authored per book section at import time; import derives *candidate*
   hypotheses from the section's worked examples and known error patterns — labeled
   `derived`, never book-anchored as quotes).
3. Return `{matchedHypothesisId | null, confidence: answer.confidence, conceptSlug,
   anchor: input.anchor, highConfidenceError: confidence==="sure" && matched!==null}`.
   High-confidence errors are flagged for priority repair and later scheduling
   (DESIGN.md §5.1) — as evidence for the host, not as plugin policy.

The repair *text* ("the model, not the person"; page-cited counterexample) is composed by
the host teacher using the returned `anchor` + whitelist passage. The plugin supplies the
counterexample **passage text** in `course_state` output for the matched anchor, so the
teacher quotes a real page, never an invented citation.

### 5.4 Provenance labels (enforced)

- `course_state` only returns anchors from the manifest whitelist; the renderer and
  instructions require every book-anchored claim to carry one.
- Label taxonomy enforced in teacher instructions (`registerInstructions`, `:168`):
  every professor statement begins with one of `⟦book p.N⟧`, `⟦derived⟧`, `⟦beyond⟧`;
  unanchored text must render as `⟦derived⟧` or `⟦beyond⟧`, never as book-anchored
  (DESIGN.md §6). Citation validation = the whitelist itself; a failed citation cannot
  be constructed because anchors outside the whitelist are rejected by `validateQuestion`.

## 6. Teacher instruction contract (the "professor behavior")

One `registerInstructions({agents:["teacher"], text})` contribution (`:168`), additive
to the host prompt (authoring guide: "Instruction text composes into the system prompt",
`LH/docs/plugin-authoring.md:556-558`). Content (binding behaviors from DESIGN.md §2-3):

1. Open at the section given by `course_state`; no quiz wall; no assessment phase.
2. At most one predict beat per concept; if the host's global style is
   explanation-first, pose the check after the explanation (follow host settings — the
   plugin reads no style state itself).
3. On `palimpsest-check` grading JSON: name the wrong reading, cite the counterexample
   passage at its page anchor; process-language only ("this concept isn't stable yet");
   a high-confidence error is valuable evidence; offer a consequence-free retry once.
4. Verify use with a fresh variation, never verbatim repetition (guslar test).
5. Do not re-drill a settled concept; the host scheduler owns later review.
6. Every claim carries a provenance label (§5.4).
7. Session end: report capabilities gained, uncertainties, updated route; no scores,
   streaks, comparisons.

## 7. State and data ownership

| State | Owner | Storage |
|---|---|---|
| Sessions, question/problem identity, answer persistence, grading timing, reveal, progression/mastery, model/provider config, global learning settings | **LearnHarness (host)** | host learning data; plugin reads only via `ctx.learning` (`LH/src/core/plugins.ts:154`: `listSessions` `:80`, `getSession` `:83`, `graph` `:86`, `readGraphFile` `:89`) |
| Unpacked hpub copies, event log, ledger, route, plugin settings | **Plugin** | `ctx.dataDirectory` (`:146`): `data/books/`, `data/events.jsonl`, `data/ledger.json`, `data/route.json`, `data/settings.json`; atomic writes (`LH/docs/plugin-authoring.md:527`); host-reserved: `data/agents/`, `data/tasks/`, `data/usage.jsonl` (`:144`) |
| Book source files (Palimpsest library) | **Palimpsest** | plugin reads (discovery scan) and copies; never mutates |
| Derived learner state shown in Palimpsest | **Palimpsest, derived from plugin events** | Palimpsest imports `events.jsonl` read-only; no cross-writes (DESIGN.md §7) |

Identity: book = SHA-256 of `book.pdf` (matches "existing book hash"); concept =
normalized slug + source anchor; event IDs stable/idempotent (append is deduped by
content hash; `foldEvents` is a pure rebuild, so `ledger.json` is disposable).

## 8. First-lesson state machine

States (plugin-side where applicable; host transitions marked ◆HOST):

```text
IMPORTED ──buildRoute──▶ ROUTE_READY ──firstUnfinished──▶ SECTION_OPENED
     (standalone file pick or Palimpsest discovery; events: book.imported)

SECTION_OPENED ◆HOST▶ BEAT_POSED
     (learner starts native teaching session; teacher calls course_state;
      teacher poses palimpsest-check via native teach tool; validateQuestion
      gates anchor whitelist; host pose ledger attests, question card mounts)

BEAT_POSED ◆HOST▶ ANSWERED
     (editor publishes {answer, confidence}; host validateAnswer → gradeAnswer
      [diagnose(), sync] → save envelope; plugin appends lesson.attempt)

ANSWERED ─┬─ matchedHypothesis ≠ null ─▶ DIAGNOSED (repair beat: teacher cites
          │     counterexample passage at anchor; consequence-free retry offered once)
          └─ null ─▶ OUTCOME_RECORDED (honest "not stable yet" + hint per one-corner rule)

DIAGNOSED ◆HOST▶ OUTCOME_RECORDED   (host teacher turn; process-language only)

OUTCOME_RECORDED ◆HOST▶ HOST_ADVANCES   (host progression/mastery decides; plugin
     records only a skip/exit *recommendation* in route.json; never an exit rule)

HOST_ADVANCES ─┬─ section settled ─▶ NEXT_SECTION ─▶ SECTION_OPENED
               └─ session close ─▶ SESSION_ENDED (capabilities report; events:
                    lesson.session_ended, capability.gained; route.json updated)

Any state ──undo skip──▶ SECTION_UNSKIPPED (route note reversed; no content deleted)
```

Failure branches: `validateQuestion` reject → host does not pose (question contract §2);
grader throw → accepted answer with `grading.error` (question contract §6) → teacher
falls back to a generic hint and the event is logged with `diagnosis:"error"`;
question unavailable/missing renderer → host fallback card, pending input preserved
(question contract §5, §7) — the plugin renders both slots so this should not occur.

## 9. Synthetic hpub fixture contract (for tests)

`fixtures/tiny-book.hpub` — a normal zip (`.hpub` = renamed zip, `PX/apps/readest-app/src/utils/hpub.ts:4`)
with exactly:

```text
tiny-book.hpub
  book.pdf        # 3 pages, any minimal valid PDF
  content.md      # UTF-8, ≤ 2 KiB
  manifest.json   # per the schema below
  cover.png       # optional
```

`content.md` (sections are `#`/`##` heading-delimited; body must be plain paragraphs
so page spans are deterministic):

```markdown
# Tiny Book
## Section 1: The Claim
Alpha beta gamma. Delta epsilon zeta.
## Section 2: The Method
Eta theta iota. Kappa lambda mu.
## Section 3: The Consequence
Nu xi omicron. Pi rho sigma.
```

`manifest.json` (keys and types verified against the shipped sample,
`PX/apps/readest-app/src-tauri/resources/sample-book.hpub`; schema documented in
`PX/docs/research/HPUB_DESIGN.md:27-35` and `:163-170`):

```json
{
  "format": "hpub/0.1",
  "title": "Tiny Book",
  "view_layer": "book.pdf",
  "text_layer": "content.md",
  "page_count": 3,
  "alignment": [
    {"page": 1, "md_char_start": 0,  "md_char_end": 90,  "confidence": 0.95, "method": "anchored", "blocks": []},
    {"page": 2, "md_char_start": 90, "md_char_end": 178, "confidence": 0.95, "method": "anchored", "blocks": []},
    {"page": 3, "md_char_start": 178, "md_char_end": 270, "confidence": 0.95, "method": "anchored", "blocks": []}
  ],
  "gate": {"anchored": 3, "anchored_fraction": 1.0, "equation_regions": [], "md_math_spans": [], "containment": true}
}
```

Fixture invariants asserted by tests: (a) required entries present
(`PX/apps/readest-app/src/utils/hpub.ts:18-21`); (b) alignment is monotonic —
`start_i ≤ start_j` for `i < j` (HPUB_DESIGN.md §4); (c) every section's md span
intersects ≥ 1 page; (d) malformed packages (missing `manifest.json`, non-monotonic
alignment) are **refused**, not degraded ("a failed import, not a degraded book",
`PX/apps/readest-app/src/utils/hpub.ts:50,61`).

## 10. End-to-end acceptance test (no live LLM where possible)

`tests/e2e/first-lesson.spec.ts` in an isolated app profile with a loopback/controlled
provider (`LH/docs/plugin-architecture.md` testing seams; question contract §9: "exercise
the plugin in an isolated app profile"):

1. **Install & enable** `palimpsest-course` in a disposable profile; verify it appears
   disabled-by-default then enable (authoring: "Newly discovered plugins default to
   disabled", `LH/docs/plugin-authoring.md:142`).
2. **Import** `fixtures/tiny-book.hpub` via the view's file input → `ctx.call("importHpub")`
   → assert backend returns `{bookHash, title:"Tiny Book", sectionCount:3}`; assert
   `data/books/<hash>/{book.pdf,content.md,manifest.json}` exist.
3. **Route** → `courseRoute` returns 3 sections in book order, all `unfinished`;
   assert no quiz/setup UI exists anywhere in the view (owner rule #6: open and begin).
4. **First unfinished section** = Section 1 (no prior evidence).
5. **Begin** (learner starts a native teaching session; controlled provider scripted).
   Teacher calls `course_state` → assert response carries section 1 + whitelist.
6. **One host-native question**: scripted teacher turn poses `palimpsest-check`
   (teach/predict) with a whitelisted anchor; assert host pose ledger attests and the
   plugin editor mounts with the confidence control.
7. **Submission**: fill answer, tap "guessing", submit → assert saved answer envelope
   contains exact `{answer, confidence:"guessing"}` (no coercion), grading JSON present,
   `lesson.attempt` event appended with stable id (resubmit of same content is a
   no-op dedupe).
8. **Diagnosis/outcome**: with a scripted wrong answer matching the seeded hypothesis
   pattern, assert grading JSON names the hypothesis; assert the teacher's next turn
   (scripted) cites the page anchor; assert process-language (no trait words) per the
   identity-safe audit rules; assert the rendered answer card shows the provenance badge
   and the **source-page deep link** `readest://book/<hash>?cfi=…`.
9. **Host progression**: assert the plugin wrote *no* progression state and the host
   advanced the plan on its own; assert route shows section 1 settled (or the host's
   decision reflected via `course_state`), skip undo action present and functional.
10. **Session end**: assert `lesson.session_ended` + `capability.gained` events; assert
    the capabilities report renders from host prose without scores.

**What runs without any live LLM** (unit/component level): hpub validation and fixture
invariants; `buildRoute`/`firstUnfinished`/`recordSkip`/`undoSkip`; event log append +
idempotent dedupe + `foldEvents` rebuild; `diagnose()` against seeded hypotheses;
`validateQuestion` whitelist accept/reject; `validateAnswer`; schema compilation against
the type-only SDK (`LH/docs/plugin-question-contract.md` §9: "Typecheck against the
portable SDK"); editor state machine (`empty/unready/ready` transitions,
`LH/src/core/plugin-questions.ts:42,56`); deep-link builder; the §10 steps 1-4, 7's
persistence assertions, and 9's no-progression-state check.

**What needs a controlled/scripted provider**: steps 5-6, 8's teacher prose, 10's report.
No step requires a paid or uncontrolled model.

## 11. Deferred (explicit non-goals for v1)

- Practice problems (`registerProblemType`) and host `conclude` — join when
  composition/verify-use beats need multi-submission problems.
- Probe variant of the check, `openSurface` overlays, submission interceptors.
- Spatial-anchor reviews (E3), teach-back voice (E5), analogical side-by-side,
  telemetry probes, perceptual sprints — all behind the experiments toggle, after E1.
- `ctx.workers` background jobs; any in-lesson simulator (banned, DESIGN.md §5 "Not built").
- Embedding/vector retrieval (lexical/page only, DESIGN.md §7).
- `ctx.documents.toMarkdown` PDF import (would break page alignment; §2 above).
- Automatic Palimpsest catalog sync beyond folder scan; two-way state sync of any kind.

## 12. Writer's ordered implementation steps + verification gates

1. **Scaffold** — manifest (`apiVersion:1`, id `palimpsest-course`, both entries), build
   to `dist/`, install into a disposable profile. *Gate: plugin listed, disabled by
   default; `dist/` layout passes host structural validation (`LH/src/core/plugins.ts:394`).*
2. **Backend `hpub.ts` + `import.ts`** with fixture from §9. *Gate: unit tests for
   fixture invariants (a)-(d); import returns correct hash/title/sectionCount; atomic
   write leaves no partial `data/books/` dir on injected fs failure.*
3. **Backend `manifest.ts` + `route.ts`.** *Gate: route order == TOC order; skip +
   undo round-trip; first-unfinished with pre-settled sections; recommendation never
   mutates host state (nothing to assert against — prove by code review: no host write
   API exists).*
4. **Backend `events.ts` + `ledger.ts`.** *Gate: append idempotency (same content → one
   event); kill/restart then `foldEvents` reproduces identical `ledger.json`.*
5. **Frontend `library.ts` view** (file input, discovery, `mountTree` route,
   `mountMarkdown` excerpt, deep links). *Gate: component fixtures; tree rows have
   globally unique occurrence keys and survive collapse/remount with drafts in plugin
   state (tree contract "Lifecycle and updates").*
6. **`palimpsest-check` backend registration + `check-renderer.ts`.** *Gate: SDK
   typecheck; editor `onChange` contract (`LH/src/core/plugin-questions.ts:56,59-70`);
   validate reject paths keep pending input with readable errors (question contract §2).*
7. **`diagnose()` + `teachertools.ts` (instructions + `course_state`).** *Gate: pure
   function table tests; instructions text passes the identity-safe audit checklist
   (no trait language, no scores); `course_state` returns only whitelisted anchors —
   property test over random anchors.*
8. **Wire the lesson path end-to-end** and run the §10 acceptance test with a scripted
   provider. *Gate: all 10 steps pass; host-native fallback states exercised
   (renderer missing → readable saved fallback; grader throw → `grading.error` saved,
   question contract §6).*
9. **Polish pass**: provenance badges (`mountBadge`), capability report rendering,
   settings rows. *Gate: no new API surface introduced; diff shows only view code.*
10. **Hardening**: disable/enable preserves `data/` (authoring: "Disabling does not
    delete data", `LH/docs/plugin-authoring.md:142`); update preserves sibling `data/`;
    restart recovery. *Gate: full §10 suite re-run after each lifecycle event.*

---

### Residual risks

- **Deep-link page precision**: the reader honors `?cfi=` (`PX/.../FoliateViewer.tsx:810-812`),
  but mapping an hpub *page number* to a foliate CFI needs a small Palimpsest-side helper
  (one function: page → CFI for the PDF view layer). Until it lands, links open the book
  at its last location — acceptable degradation, flagged in UI.
- **Section derivation from `content.md` headings** assumes Palimpsest books use
  heading-per-section structure; books without headings get a single-section route
  (correct but coarse). Confirmed acceptable for v1 (lexical retrieval only).
- **Hypothesis seeding** at import is rule-based; quality varies by book. Mitigation:
  the teacher falls back to a generic hint when no hypothesis matches (already in the
  state machine), and E1 measures whether diagnosis beats direct teaching at all
  before more investment.
- **`course_state` tool freshness**: teacher tool output is a point-in-time read; the
  host's plan may advance between read and pose. Harmless: `nodeId` must be a live plan
  node or the host rejects the pose (question contract §2).
