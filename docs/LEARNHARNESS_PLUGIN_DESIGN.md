# Palimpsest Course — the refined LearnHarness plugin

**Status:** design specification from the owner probe + the complete research corpus.
**Binding inputs:** `LEARNHARNESS_PLUGIN_BRIEF.md`, `THE_FORM.md`, `ARCHITECTURE.md`,
`AXIOM_SYNTHESIS.md`, `AXIOM_{PHILOSOPHY,PSYCHOLOGY,CONTEMPLATIVE,FICTION,HIDDEN}.md`,
`FRONTIER_LEARNING_AND_PDF.md`, `LEARNING_AUDIT.md`.

## 1. The plugin in one sentence

**A book becomes a course: you open it, the professor meets you where you are,
and every explanation, error, and return is anchored to a real page.**

The plugin is a trusted local LearnHarness extension, not a fork. It supplies
books, evidence, and learning mechanisms; LearnHarness supplies its global
learning settings, conversation loop, progression/mastery policy, and provider
configuration. Upstream updates are not patched over.

## 2. The non-negotiable learning contract

1. **Open and begin.** No upfront quiz, onboarding wall, or configuration ceremony.
2. **The book's order, with smart skips.** The TOC is the initial curriculum;
   mastery evidence compresses it. Nothing becomes a goal-route detour unless
   the learner explicitly asks for one.
3. **Answers are free; attempts are not stolen.** Direct learner questions get
   complete answers immediately. Professor-posed practice keeps the attempt with
   the learner; help scaffolds rather than replaces the work.
4. **Error is evidence, never a verdict on the person.** The repair names the
   wrong reading and its page evidence. No trait language, scores, comparison,
   streaks, or imagined audience.
5. **LearnHarness owns progression.** The plugin never imposes a competing 80%
   exit rule or a second settings universe. It supplies evidence and a skip/exit
   recommendation; the host's policy decides.
6. **Everything important returns to the book.** Every claim, question, repair,
   and review carries a page anchor when one exists. Beyond-book knowledge says so.
7. **The professor plans to become unnecessary.** Fewer scaffolds as evidence
   accumulates; no repeated drilling after demonstrated understanding; sessions
   end rather than sustain engagement for its own sake.

## 3. The experience

### First open

- Standalone: choose an `.hpub` file or unpacked hpub directory.
- With Palimpsest installed: the plugin lists discovered hpub books by title and
  offers the same import without file hunting.
- The first lesson opens immediately at the first unfinished section. Existing
  evidence may pre-settle earlier sections; an undoable route note records skips.
- The opening is a conversation, not a dashboard: a short orientation, the first
  concept, and the first meaningful question or explanation. No quiz wall.

### A lesson beat

1. **Read the room, quietly.** Recent answers, explicit frustration, repeated
   avoidance, and (only if enabled) local reading telemetry inform the first move.
   Rushed/defended/bored learners get a smaller step or a change of situation,
   not more content.
2. **Open with the right kind of attempt.** For an unobserved concept, one
   in-flow prediction or generation prompt; confidence is one tap:
   **sure / think so / guessing**. This is a lesson beat, not a pretest phase.
   If the host's current global style calls for explanation-first, the attempt
   follows the explanation instead.
3. **Teach from the page.** The host tutor explains with the relevant hpub
   passage available, using its global style. Figures and worked examples are
   used when they carry the claim, not as decoration.
4. **Diagnose the model, not merely the answer.** A wrong answer is compared to
   the live misconception hypotheses for that concept. The check aims to
   discriminate among the two or three plausible wrong models, and the repair
   supplies the page-cited counterexample that breaks the named one.
5. **Make error cheap.** The response is process-language: "this concept isn't
   stable yet," never "you're bad at this." A high-confidence error is especially
   valuable evidence; a consequence-free retry is available without shame.
6. **Verify use, not recitation.** Prefer a fresh variation, an application to
   the learner's own example, or a teach-back over verbatim repetition. The
   guslar test: can the learner compose with the idea, not replay the wording?
7. **Move on.** The host progression/mastery policy decides. The plugin does not
   keep asking the same shape because it is easy to generate. Later reviews are
   scheduled; the current lesson ends.

### The session ends

A short report names **capabilities gained**, not coverage: "you can now do X,
explain Y, and spot Z." It records remaining uncertainties, the updated book
route, and the next natural return. It never turns the report into a scorecard.

## 4. What the esoteric research changes concretely

| Tradition | Plugin mechanism |
|---|---|
| Socratic/erotetic teaching | Questions and trials for professor-posed beats; direct answers remain free for learner questions. |
| Mentor doctrine | Trials over lectures; readiness-gated withholding; belief before evidence; respect for agency; exit when ready. |
| Apprenticeship | Model → coach → scaffold → fade → apply to the learner's own material. |
| Guslar/formula learning | Checks ask for fresh composition under variation, not memorized text. |
| Lectio divina | Optional slow-reading beat on one dense passage: read → dwell → restate → apply. Never mandatory. |
| Memory palace | Each concept has a page-region home; later review may restore that spatial context (experimental, E3). |
| Beginner's mind | The ledger does not turn prior success into a permanent identity; every new context is allowed to be new. |
| Non-attachment | Attempts are consequence-free; errors do not threaten the learner's standing. |
| One-corner hinting | One small cue; if it does not unlock a productive next step, change approach rather than repeat louder. |
| Mastery exit | The professor leaves a settled concept; the scheduler, not boredom, owns further practice. |
| Readiness/station diagnosis | State-repair before content-repair; a session may shorten or end gracefully. |
| Structure as teacher | The visible book route teaches that learning is cumulative and finite, not an infinite feed. |

The contradictions are held, not resolved: answers are free while practice
requires attempts; the professor exits concepts while the relationship persists;
the product feels calm while the work remains honestly difficult; the ledger is
truthful while the tutor still expresses justified belief in capacity.

## 5. The frontier mechanisms, in priority order

### Now (small, evidence-backed, differentiating)

1. **Confidence-tagged, error-first beats** when appropriate to the host style.
   Prediction before explanation; confidence before answering; high-confidence
   errors get priority diagnosis and later scheduling.
2. **The misconception hypothesis ledger.** Store "likely believes X" with
   supporting graded events and confidence—not just concept accuracy. Select
   checks that discriminate hypotheses; repair with page-cited counterexamples.
3. **Capability/win ledger.** Record what the learner can now do, with source
   and evidence. This powers belief-before-evidence honestly and the optional
   teach-your-past-self beat.
4. **Identity-safe output audit.** Every professor response is checked for
   trait/essence language, shame, false reassurance, and generic feedback where
   a named repair exists. Process-language is the contract.
5. **The stage controller.** Story/romance → precision → application/generalization,
   with the one-corner hint rule and a real exit. This is a recommendation layer
   under LearnHarness's progression, not a second policy.

### Experimental (feature-flagged and measured)

- **Spatial-anchor reviews:** restore the page region before the prompt; compare
  against identical text-only reviews at 7/30 days.
- **Teach-back by voice:** optional low-friction monologue; the lever is
  generative explanation, not voice modality itself.
- **Analogical side-by-side:** two structurally related passages; the learner
  names what is the same underneath, and that answer is checked.
- **Reading telemetry as hypotheses:** local dwell/rereading may suggest a probe;
  it never becomes a grade and never substitutes for one.
- **Perceptual-learning sprints:** brief classification of novel figure/equation
  exemplars only where the book's domain supports them.

### Not built

No learning styles, speed-reading promises, highlight-as-studying, decorative
"engagement" visuals, gamification/coercion, public comparison, heavy proposition
graph, BKT/IRT before the audit's evidence gate, runtime student simulator, or
LLM-simulated students treated as validation. Sims may lint a policy offline for
answer leakage; they never certify learning.

## 6. Provenance and trust

Every generated statement has one of three types:

- **Book-anchored** — carries an hpub page/span anchor and is styled as such.
- **Derived** — the professor's inference from anchored content, labeled derived.
- **Beyond the book** — world knowledge, labeled as outside the book.

Unanchored text cannot render as book-anchored. Citation validation uses the
hpub anchor whitelist; a failed citation is omitted or honestly corrected, never
invented. The learner can always open the exact source page in Palimpsest.

## 7. Technical architecture inside LearnHarness

```text
Palimpsest Course plugin
  import/      hpub validation + standalone import + local discovery
  course/      TOC skeleton + section route + undoable smart skips
  evidence/    graded events + confidence + misconception hypotheses + FSRS
  host/        LearnHarness question/practice/submission/view adapter
  views/       the full-screen course conversation + route + source link
  eval/        offline judge/telemetry and experiment flags
```

- No upstream source is vendored or patched.
- Host-specific behavior lives behind `host/`; everything else is host-neutral.
- LearnHarness owns its session and progression state. The plugin owns a
  versioned, additive event stream; Palimpsest imports those events rather than
  having two apps rewrite each other's derived learner state.
- Book identity is the existing book hash; concept identity is the normalized
  concept slug plus source anchor; event IDs are stable and idempotent.
- The first implementation needs lexical/page retrieval only. No embedding
  service or vector database is required.

## 8. Smallest complete first version

1. Import or discover one hpub.
2. Build the TOC-ordered route and open the first unfinished section.
3. Run one lesson through LearnHarness's question/practice/submission contracts,
   following its global settings and progression behavior.
4. Capture one confidence-tagged attempt and one honest outcome.
5. Diagnose a known wrong reading with page evidence, or fall back to a hint.
6. Let the host advance; never generate a duplicate-shape drill by default.
7. Record the event and capability gained; show the exact source-page link.
8. End the session cleanly.

That is the proof of the plugin. Everything spatial, vocal, simulated, or
telemetry-based comes after this path works without fighting the host.

## 9. Experiments that decide whether the refinements work

- **E1:** error-first/confidence-tagged beats vs direct teaching on the same
  sections; measure delayed accuracy, not immediate fluency.
- **E2:** Palimpsest Course + LearnHarness vs ChatGPT with the same PDF; blind-
  graded delayed transfer and calibration. The answer-quality baseline matters.
- **E3:** spatially restored page-region review vs text-only review at 7/30 days.
- **E5:** teach-back vs ordinary recheck on delayed transfer, controlling time.
- **Telemetry:** dwell/reread flags must predict failed checks above a simple
  recency baseline or the feature is dropped.
- **Simulator calibration:** offline sim predictions must agree with real next-
  attempt outcomes before the sim can influence even an offline policy change.

## 10. The final shape

**Palimpsest Reader** remains the calm, grounded reading instrument.
**Palimpsest Course** inside LearnHarness is where the book becomes a mentor-led
journey: question by question, error by error, page by page, until the professor
can leave and the learner can go on alone.
