# e2 — The Spatial Professor: clusters, layout, streaming (PENECHO PIVOT)

**Campaign:** The Desk — PENECHO PIVOT (`docs/PENECHO_PIVOT.md`, owner decision 2026-09-16).
**Scout:** e2 · **Date:** 2026-09-16 · **Status:** spec for writer; the e4 audit arbitrates overlaps
with e1 (ink/placement-anywhere + papercuts) and e3 (canvas layout + legacy fallback + document model).

Constitution clauses this spec implements: **Professor output** (a reply is a *cluster* anchored to
the user's box), **Sheet layout** (vertical endless scroll kept; horizontal free within inner
margins; v1 clamps clusters apart vertically), **"He draws"** (figures are SVG artifacts inside the
cluster; pen-down guard counted **per cluster**), and the **folded papercut** that the transcript
model stays the document (TRANSCRIPT_VERSION stays 1; placement stays additive; rendering becomes
spatial, order stays for threading/voice/replay).

Binding law (standing): librarian `_()` voice, no mid-session buttons (learner-invoked controls
only), protocol tags never displayed, light mode, **additive-only prompts**, old transcripts load
unchanged, no test weakened.

Design world: `--stamp: #8C3B22` sole accent; `--sage: #5b6b4f` secondary; corners ≤ 2px;
unlayered CSS, existing vars only; Special Elite over Newsreader. New markup reuses the `.wb-chip`
composite face.

Every file cited was read in full on 2026-09-16; line anchors are to the current tree.

---

## 1. The CLUSTER model — protocol level

### 1.1 Definition

A **cluster** is a *derived, render-time view* over the flat transcript — never a persisted
structure, never a new field:

> **The cluster of a user block U** = the maximal run of professor blocks that follow U in
> document order and precede the next user block (or end of transcript). U is the cluster's
> **anchor**. A leading run of professor blocks before any user block (the session greeting from
> `startSession`, `useDeskStreaming.ts:212–226`) is a **greeting cluster** with a null anchor.

Consequences, each verified against the code:

- **No protocol change.** `commitProfessorBlock` (`workbenchChat.ts:402`) commits one professor
  block at a time via `appendBlock` (`useDeskStreaming.ts:223, 403`); blocks accumulate in the flat
  list in commit order. Multi-block professor replies are simply several consecutive professor
  blocks between two user blocks — exactly what an honest-paper partial commit
  (`commitPartialIfAny`, `useDeskStreaming.ts:190–199`) or an error-mid-stream commit
  (`useDeskStreaming.ts:169–176`) already produces. The cluster is how the *renderer* groups what
  the *commit seam* already sequences.
- **The exchange boundary IS the cluster boundary — already true in the guards.**
  `professorArtifactCount` (`workbenchChat.ts:326–335`) resets its count on `b.author === 'user'`
  and counts every block carrying `derivation`, `diagram`, or `artifactMuted` since that point.
  That is precisely the cluster definition above. The pen-down guard (C2.i, cap 3,
  `MAX_ARTIFACT_BLOCKS_PER_EXCHANGE` at `workbenchChat.ts:318`) is therefore **already per
  cluster**; §3 below adds only the proof.
- **Order is preserved for threading/voice/replay.** Clusters never reorder the document;
  `latestConceptMap` (`workbenchChat.ts:257`), `resolveConceptThreads`, voice playback
  (`useDeskVoice` via `voicePropsFor`, consumed at `DeskCanvas.tsx:404+`), and the folio replay all
  read block order and are untouched.
- **Anchor placement already exists.** `buildUserBlock` (`workbenchChat.ts`) copies `{x, y, width}`
  onto the user block additively; `sendTurn` passes placement through (`useDeskStreaming.ts:411,
  427`); `sanitizePlacement` keeps the round-trip honest; legacy files lack the fields and load
  unchanged (`parseTranscript`, `workbenchChat.ts`; d3 test case 10 / `desk-canvas.test.ts` §1).

### 1.2 New pure helper — `clusterRuns`

One new pure function in `workbenchChat.ts`, next to `professorArtifactCount` (same boundary law,
one file owns both):

```ts
/** A derived render-time view: the cluster anchored at each user block.
 *  Professor blocks are members of the PRECEDING user block's cluster; a
 *  leading professor run (the session greeting) forms a cluster with
 *  anchorId null. Never persisted; document order is untouched. */
export interface ClusterRun {
  /** The anchor user block's id, or null for the greeting cluster. */
  anchorId: string | null;
  memberIds: string[];
}

export function clusterRuns(blocks: TranscriptBlock[]): ClusterRun[];
```

Implementation: single forward scan; on `author === 'user'` open a new run (emit the previous one);
on `author === 'professor'` append to the open run (opening a greeting run if none is open). A
transcript that begins with a user block produces no greeting run. Empty transcript → `[]`.

### 1.3 Spatial vs column mode — the per-cluster decision

- A cluster is **spatial** iff its anchor user block carries placement (`x !== undefined &&
  y !== undefined && width !== undefined` after `sanitizePlacement`). The greeting cluster is never
  spatial — it renders in the fluid column at the head, exactly as today.
- A **spatial cluster** lays its members in a local region beside or below the anchor (§2).
Professor blocks in a spatial cluster do **not** receive persisted placement of their own — their
positions are **derived per render** by the pure layout function from the anchor's persisted
placement plus measured heights. This keeps the document model untouched (constitution: "pure
document-layout change") and keeps `commitProfessorBlock` free of geometry.
- A **column cluster** (anchor without placement — tail sends, probe picks, bridge seeds) renders
its members in the fluid column in document order — byte-identical to today's output. This is the
legacy fallback per cluster, finer-grained than e3's whole-sheet rule and compatible with it:
e3's whole-sheet legacy check (no block carries placement → render exactly today's single column)
is the all-column-clusters case of this rule.

---

## 2. Spatial layout algorithm v1 — a pure function

New pure module: **`apps/readest-app/src/app/reader/components/desk/deskClusters.ts`** (no DOM, no
React — the `deskGeometry.ts` idiom; every function testable without a renderer).

### 2.1 Inputs, outputs, constants

```ts
/** Sheet inner box, content coordinates (px). The canvas pads 24px all
 *  around (desk.css .desk-canvas) and the rail steps the column aside by
 *  120px at ≥560px (desk.css @container) — the host computes these two
 *  numbers and the pure function consumes them. */
export interface SheetInnerBox {
  left: number;   // inner-left margin in content coords
  width: number;  // usable width between inner margins (always > 0)
}

export interface AnchorRect {
  x: number; y: number; width: number; height: number;
}

export interface ClusterMemberSpec {
  id: string;
  /** Estimated or measured height in px (>= 0). */
  height: number;
}

export interface ClusterPlacement {
  id: string;
  x: number; y: number; width: number;
}

/** Vertical breathing room between the anchor and its cluster, and between
 *  members. (The .desk-column is 720px at desktop; 16px reads as a paragraph
 *  break, not a gutter.) */
export const DESK_CLUSTER_GAP = 16;

export interface ClusterLayout {
  /** 'beside' | 'below' — frozen at cluster open; never re-decided mid-cluster. */
  mode: 'beside' | 'below';
  placements: ClusterPlacement[];
  /** Bottom edge of the laid-out cluster (max placement bottom). */
  extent: number;
}

/** v1 layout: beside the anchor when the sheet is wide enough for a second
 *  column beside the anchor's box; otherwise below it. Members stack in
 *  commit order with DESK_CLUSTER_GAP; every placement sits inside the
 *  sheet's inner margins; heights < MIN are clamped so a mis-measure can
 *  never collapse the stack. */
export const DESK_CLUSTER_MIN_MEMBER_HEIGHT = 24;

export function layoutCluster(opts: {
  anchor: AnchorRect;
  members: ClusterMemberSpec[];
  sheet: SheetInnerBox;
}): ClusterLayout;
```

### 2.2 The algorithm (normative)

1. **Clamp the anchor to the inner box** first: `ax = clamp(anchor.x, sheet.left, sheet.left +
   sheet.width - anchor.width)`; `aw = clamp(anchor.width, DESK_CLUSTER_MIN_MEMBER_HEIGHT,
   sheet.width)`. (Anchors are written by the composer already inside the sheet, but the function
   is pure and must be total on garbage — this is the same honesty posture as
   `sanitizePlacement`.)
2. **Beside test.** Let `besideWidth = min(aw, floor((sheet.width - aw - 3 * DESK_CLUSTER_GAP) / 1))
   ` — i.e. a beside column the width of the anchor's own box. Beside is available iff
   `aw + 3 * GAP + besideWidth <= sheet.width`. If yes: candidate beside-x = `ax + aw + GAP`
   (to the anchor's right in LTR). If the anchor hugs the right inner margin so its right-hand
   region is narrower than `besideWidth`, mirror to the left: `ax - GAP - besideWidth >= sheet.left`
   must hold, else fall through to below.
3. **Below.** Members take `x = ax`, `width = aw`, first member top = `anchor.y + anchor.height +
   GAP`.
4. **Stack.** Member `i` top = `i === 0 ? start : placements[i-1].y + h_{i-1} + GAP`, with
   `h_i = max(member.height, DESK_CLUSTER_MIN_MEMBER_HEIGHT)`. Beside members take
   `x = besideX, width = besideWidth`, same vertical stack from `anchor.y` (the cluster begins
   level with the anchor, not below it — "he writes beside your ink").
5. **Inner-margin clamp (horizontal, per member):** `x = clamp(x, sheet.left, sheet.left +
   sheet.width - width)`.
6. **extent** = max over members of `y + h`, or `anchor.y + anchor.height` when `members` is empty.
7. **Vertical clamping rule (the constitution's audit item, now specified):** the caller lays
   clusters out **in document order** and clamps each spatial cluster's top:
   `clusterTop = max(desiredTop, previousClusterExtent + GAP)`. Since v1 placement is tail-only
   (`isTailPoint`, `deskGeometry.ts` — mid-paper insertion is a freeform-x-era feature), the desired
   top of cluster *k* is naturally ≥ the previous extent and the clamp is a **no-op invariant
   guard**, not a mover: it guarantees non-overlap even if (a) a resumed transcript's anchors were
   written under a narrower sheet, or (b) estimated heights mid-stream undershoot. The clamp NEVER
   moves a member of an already-laid-out cluster; it may only push a *later* cluster's anchor
   region down (which, tail-only, means the column simply grows).
8. **Frozen geometry.** `mode` (beside/below), member `x`, and member `width` are decided from the
   anchor + inner box **once, at cluster open** (when the first member mounts) and recorded in the
   host's component-local state. Later members and later height corrections change only `y` values
   of not-yet-committed members. A committed member's `y` never changes again — **no ink ever
   jumps** (the same no-yank law as the scroll policy).

### 2.3 What happens when the cluster would overflow

- **Vertical overflow is not an error — the sheet is endless.** The laid-out `extent` feeds the
  column's content height; the `.desk-tail` (`min-height: 45vh`, desk.css) follows the last
  cluster; the pinned-follow policy (`shouldFollow`, `deskGeometry.ts`; the 24px threshold) glides
  to new ink when pinned, and the `wb-scroll-chip` `_('New writing below')` offers the way back
  when not (`DeskCanvas.tsx` scroll effect + chip). No change to any of this: spatial layout only
  changes *where within the column* members sit.
- **Horizontal overflow cannot happen by construction**: the beside test (step 2) and the
  per-member clamp (step 5) are the entire horizontal policy; there is no third state. A too-wide
  request degrades to the below mode at the anchor's clamped width.
- **A single member taller than the viewport** (a long folio) is ordinary paper — it scrolls. The
  layout function has no viewport input and needs none.

### 2.4 Host integration (DeskCanvas, additive)

- The host keeps measured heights in a **component-local ref** (`Map<blockId, height>`), never the
  zustand store — the 2026-09-06 crash-scar rule (`useDeskStreaming.ts` header) already keeps
  streaming state component-local; derived geometry joins it there. Committed member heights are
  read from the DOM the canvas already traverses (`BlockRect` building, `DeskCanvas.tsx:309–313`,
  uses `offsetTop`/`offsetHeight`).
- Rendering: anchors and column clusters stay in normal flow (today's DOM untouched). A spatial
  cluster's members render inside a `position: relative` wrapper whose children are
  `position: absolute` at the laid-out `(x, y)` with the laid-out `width`; the wrapper's height is
  the cluster `extent` so flow below the anchor (the next anchor, the tail) is pushed down
  correctly. The wrapper adds **no new wb-\* faces**: the members are the same `<BlockBody>`
  output, byte-identical DOM, moved into the wrapper.
- `sheet.left`/`sheet.width`: computed once per layout pass from `scrollRef.current.clientWidth`,
  the known canvas padding (24px), and the rail offset (120px at ≥560px container width — the same
  560px gate both halves of, desk.css §rail/column offset and `DeskRail.css`).

---

## 3. The professor draws — multiple figures per cluster

- Figures (`diagram` blocks → `DiagramSlip`, sanitized at render, `blockBody.tsx:375`) and folios
  (`derivation` blocks → `DerivationSlip` with KaTeX, `blockBody.tsx:377–388`) are **ordinary
  cluster members**: they take a slot in the §2 stack like prose, at their measured height, and
  multiple of them per cluster is exactly the case the layout function exists for.
- **The pen-down guard is counted per cluster already**: the cap
  (`MAX_ARTIFACT_BLOCKS_PER_EXCHANGE = 3`, `workbenchChat.ts:318`) consults
  `professorArtifactCount(existing)` (`workbenchChat.ts:437+`) whose boundary — "since the last
  `author: 'user'` block" — is the cluster boundary of §1.1 verbatim. Muted attempts
  (`artifactMuted`) count too (`workbenchChat.ts:326–335`), so a muted fourth shape still wears the
  `_('The professor sets down his pen — one shape at a time.')` note and the count stays honest.
  **No guard code changes.** Test 5 below pins boundary-equality.
- Budget reopen: the next user block (the next anchor) opens a fresh cluster with a fresh budget —
  "a later explicit user message opens a fresh bounded budget" (d3 C2.i), now readable as
  *per-cluster* in the spec's own vocabulary.

---

## 4. Streaming UX during a cluster render

### 4.1 Where the nib appears

The streaming article mounts as **member 0's position of the open cluster** — i.e. at the cluster
anchor, immediately after the anchor's article, never at a global tail disconnected from the ink it
answers. The mount condition and the nib itself are unchanged: `phase !== 'idle' &&
showPlaceholder` gates `<StreamingBody>` (`DeskCanvas.tsx:422–428`), and the
`<span className='wb-nib' />` rides the token tail inside `.wb-prose.wb-streaming`
(`blockBody.tsx:438–476`). In v1 (tail-only placement) "at the anchor" coincides with "at the
bottom of the column" — the invariant is stated now so the freeform-x era inherits it.

### 4.2 Reserve-on-first-token

Heights are unknown until paint, so placement is **reserved before it is measured**:

1. **First token** (`onToken`, `useDeskStreaming.ts:136–144`) flips `showPlaceholder` → the host
   opens the cluster: freezes `mode`/`x`/`width` per §2.2 step 8 and inserts the streaming member
   into the layout pass with an estimated height
   `DESK_STREAMING_ESTIMATE = { min: 48, perChar: 0.9, max: 240 }` (a new exported constant +
   `estimateStreamHeight(partial: string): number` in `deskClusters.ts`, pure). The PLACEHOLDER
   timer (400ms) and thinking line (3000ms) behaviour is untouched.
2. **Measure after paint**: a `ResizeObserver` on the streaming article corrects its entry in the
   measured-heights ref; because committed members above it never move (§2.2 step 8), the correction
   is invisible — the paper simply grows beneath the nib.
3. **Commit**: `onDone` → `commitProfessorBlock` appends the block (`useDeskStreaming.ts:403`);
   the committed article replaces the streaming article at the **same laid-out slot** (same `x`,
   same `width`; `y` is whatever the stack gives it — for the last member that is the slot it
   already streamed in). No flicker, no jump.
4. **Multi-block clusters**: the professor's reply commits as 2–3 blocks; each commit appends the
   next member below the previous one in the same frozen cluster geometry. The streaming article,
   when it re-mounts for the next block of the same turn, continues at the stack's next slot.
   (Today a turn commits via a single `onDone` string; the honest-paper partial commit path,
   `commitPartialIfAny` / onError, is the multi-block case that already exists — see §1.1.)

The mid-stream figure guard is unchanged: a complete ```svg fence mid-stream renders the muted
`wb-figure-pending` `_('The professor is drawing.')` line, never raw SVG
(`extractDiagramSvg` in `StreamingBody`, `blockBody.tsx:453–466`).

---

## 5. Prompt changes — **none**

Recommendation adopted: **no prompt change in v1.** Layout is renderer-owned: placement rides the
block as surface metadata and *never enters the prompt* — already the documented contract of
`sendTurn` (`useDeskStreaming.ts:75–76`: "Placement rides the block as surface metadata — it never
enters the prompt (d2 §3)"), and the professor is not told where his ink lands (the constitution's
paradigm: "HOW the reply lands on the sheet changes, not WHAT he can say"). `prompt.ts` is
untouched by this spec; `professor-prompt.test.ts` keeps guarding the existing text. If dogfood
asks the professor to *choose* beside/below, that is an additive addendum sentence in a later
campaign — not v1.

---

## 6. Voice, replay, probes — riding inside a cluster

All three are **per-block, surface-level concerns**; the cluster is a grouping of whole
`<BlockBody>` articles, so they ride inside it unchanged:

- **Voice.** `VoiceControl` renders inside every professor article (`blockBody.tsx:367`); its nine
  props come from `voicePropsFor(b)` (`useDeskVoice`, audit R5) keyed by block id. Cluster layout
  moves the article, not the control. Stop-on-new-turn (`opts.stopVoice()` as the first statement
  of `sendTurn`, `useDeskStreaming.ts:413–416`) and the unmount cleanup are untouched. Voice
  playback order = document order (clusters never reorder).
- **Folio replay.** The wiggly replay is ephemeral per-`DerivationSlip` state (d3 C1;
  `workbench-replay.test.ts`); the folio is one member of the cluster and replays in place. No
  change.
- **Probes.** `ProbeRow` renders inside its professor block (`blockBody.tsx:373`); a pick calls
  `sendProbePick` → `sendTurn(message)` **without placement** (`useDeskStreaming.ts:437–442`) →
  the pick lands as a new user block at the tail → it becomes the **next cluster's anchor** and the
  pen-down budget reopens (correct pedagogy: a fresh exchange). v1 keeps probe-pick anchors in
  column mode (tail flow) — zero new mechanics; §8 Q3 holds the spatial alternative.
- **Concept map / teach-back / consult marks** ride inside their own articles the same way
  (`blockBody.tsx:369–373, 414–430`).

---

## 7. Tests — exact new vitest cases

Repo idiom: pure-function contract tests, no component rendering (`desk-canvas.test.ts` header).

**New `apps/readest-app/src/__tests__/notebook/desk-clusters.test.ts`** (8 cases):

1. **clusterRuns partitions at user blocks.** Blocks: `u1, p1, p2, p3, u2, p4, p5` →
   `clusterRuns` returns `[{anchorId:'u1', memberIds:['p1','p2','p3']},
   {anchorId:'u2', memberIds:['p4','p5']}]`. Order preserved, ids exact.
2. **The greeting cluster has a null anchor.** `[p0 (greeting), u1, p1]` → runs
   `[{anchorId:null, memberIds:['p0']}, {anchorId:'u1', memberIds:['p1']}]`. A transcript starting
   with a user block yields no greeting run; `[]` in → `[]` out.
3. **Guard boundary == cluster boundary (the "counted per cluster" proof).** For a random-ish
   fixture (user + 4 professor incl. 2 artifacts + user + 2 professor incl. 1 artifact): for every
   professor block, `professorArtifactCount(blocks.slice(0, i+1))` equals the number of artifact
   blocks in the cluster that block belongs to (per `clusterRuns`). Plus the reopen case already
   pinned by d3 case 3, now re-asserted through `clusterRuns`: after `u2`, the artifact count is 1
   (the fresh cluster's own), not 4.
4. **layoutCluster — beside when the sheet is wide.** Anchor `{x:60, y:100, width:280, height:40}`
   on a `SheetInnerBox {left:24, width:900}` with 2 members (heights 80, 120): `mode === 'beside'`,
   every placement's `x >= 60+280+16`, every `width === 280`, member tops stack with exactly
   `DESK_CLUSTER_GAP` between consecutive bottoms, all right edges `<= 24+900`, first member top
   `=== 100` (level with the anchor).
5. **layoutCluster — below when the anchor spans the sheet.** Anchor `{x:24, y:100, width:900? →
   clamped}` on `{left:24, width:720}` (the real desktop measure): `mode === 'below'`, every
   placement `x === 24`, `width === 720`, first top `=== 100 + height + GAP`, no overlaps,
   `extent` equals the last member's bottom.
6. **Horizontal clamps are total.** Garbage inputs — anchor `x: -500`, `width: 99999`, member
   height `-40` — still produce placements fully inside the inner box with heights
   `>= DESK_CLUSTER_MIN_MEMBER_HEIGHT`, and `extent >= anchor.y + anchor.height`. (Pure-function
   honesty: the layout function never throws.)
7. **Vertical clamping between clusters (document order).** Two spatial clusters whose desired
   tops overlap (simulating a resumed narrow-sheet transcript): after the ordered clamp, cluster 2's
   first member top `>= cluster1.extent + DESK_CLUSTER_GAP`; and re-running the clamp when cluster
   1's height later grows only ever pushes cluster 2 **down**, never up (no-ink-jumps lemma,
   asserted by comparing before/after placements of cluster 2's members).
8. **Streaming estimate is sane.** `estimateStreamHeight('')` is within `[48, 240]`; it is
   monotonic non-decreasing as the partial grows (`'a'` → `'a'.repeat(4000)`); it never exceeds
   `DESK_STREAMING_ESTIMATE.max`; a multi-thousand-char partial reserves no more than `max`.

**Extend `apps/readest-app/src/__tests__/notebook/desk-canvas.test.ts`** (1 case):

9. **Spatial vs column decision.** Build blocks via `buildUserBlock`/`commitProfessorBlock`:
   cluster with a placed anchor (x/y/width set) is spatial per the §1.3 predicate (a tiny exported
   pure `isSpatialCluster(anchor: TranscriptBlock | null): boolean` in `deskClusters.ts`, tested
   here — it exists so DeskCanvas's branch is one line); an anchor without placement and the
   greeting cluster are column clusters. Assert nothing is written back to the blocks (the derived
   view mutates no document — compare `serializeTranscript` before/after a layout pass).

**Test count:** 9 new/extended cases; no existing case is weakened (d3's guard, replay, rail, and
chat suites stay green untouched).

---

## 8. Risks + open questions

**Risks**

1. **Measured-height churn.** The ResizeObserver correction loop could re-layout repeatedly on a
   font-loading folio. Mitigation: heights are clamped to a minimum and the layout only ever grows
   a *later* member's `y`; committed members are frozen (§2.2 step 8). Risk accepted for v1 —
   revisit if dogfood shows oscillation.
2. **Beside/below width squeeze on narrow sheets.** Between 560px and ~2×anchor+3·GAP there is no
   beside room and clusters always fall below — correct, but at 560–700px the below column is
   narrow. The `@container (max-width: 559px)` rail hide (DeskRail.css) pairs with this; no v1
   action.
3. **Legacy transcripts with partial placement** (a resumed sitting where only some old anchors
   carry x/y): per-cluster mode means the sheet mixes one spatial region and column regions. This
   is deliberate (honest paper, no migration) but visually novel — flag for the owner at dogfood.
4. **Anchor clamping on resume across widths.** An anchor persisted at x=600 on a now-900px-wide
   sheet stays at 600 (its persisted placement is truth); the clamp only sanitizes garbage, it does
   not re-flow. Documented in §2.2 step 1.
5. **Scroll-to-block through spatial members.** `scrollToBlock` queries `article[data-bid]`
   (`DeskCanvas.tsx:283–289`); absolutely-positioned members still carry `data-bid` (BlockBody is
   byte-identical), so rail chips and concept chips glide correctly. The only change: the target's
   `offsetTop` is now the wrapper-relative laid-out y — verified by inspection, no code change.

**Open questions**

1. **Greeting cluster placement.** Spec'd: always column at the head. Alternative: center it as a
   title plate. Owner call at dogfood; either is a render tweak, not a model change.
2. **`DESK_CLUSTER_GAP = 16` and `DESK_CLUSTER_MIN_MEMBER_HEIGHT = 24`.** Chosen against the 720px
   column and wb-type scale; cheap to tune in one constant each.
3. **Probe-pick spatial inheritance.** v1 keeps probe picks as tail-flow column clusters. An
   alternative worth dogfooding later: the pick's user block inherits the answered cluster's
   placement (the exchange nests spatially beside the original anchor). Not v1 — it changes
   `sendProbePick`'s surface contract.
4. **Who owns `SheetInnerBox` computation.** Spec'd as DeskCanvas (it owns `scrollRef` and the rail
   gate width). e3's canvas-layout work may want to own it instead — audit arbitrates; the pure
   function consumes the box either way.
5. **Beside in RTL.** The spec says beside-x defaults right-of-anchor in LTR; the sheet already
   flips `dir` for Arabic books (DeskSheet.tsx). The mirror rule (step 2) makes left-beside the
   natural RTL result — verify visually at dogfood; no extra code anticipated.

## File-touch list (this spec)

**New files:**
- `apps/readest-app/src/app/reader/components/desk/deskClusters.ts` — `clusterRuns` re-export
  (or import from workbenchChat), `SheetInnerBox`/`AnchorRect`/`ClusterMemberSpec`/`ClusterLayout`,
  `DESK_CLUSTER_GAP`, `DESK_CLUSTER_MIN_MEMBER_HEIGHT`, `DESK_STREAMING_ESTIMATE`,
  `layoutCluster`, `estimateStreamHeight`, `isSpatialCluster`, and the ordered
  `clampClusterTops` helper (test 7).
- `apps/readest-app/src/__tests__/notebook/desk-clusters.test.ts`.

**Edited files:**
- `apps/readest-app/src/app/reader/components/notebook/workbenchChat.ts` — add `clusterRuns` +
  `ClusterRun` (~20 lines, additive, beside `professorArtifactCount` at L326–338).
- `apps/readest-app/src/app/reader/components/desk/DeskCanvas.tsx` — additive spatial-cluster
  render branch (wrapper + absolute members), measured-heights ref, streaming-reserve effect,
  `SheetInnerBox` computation; the column/flow path is untouched.
- `apps/readest-app/src/app/reader/components/desk/desk.css` — one block: the relative wrapper /
  absolute member rules (unlayered, existing vars, corners ≤ 2px).
- `apps/readest-app/src/__tests__/notebook/desk-canvas.test.ts` — add case 9.

**Explicitly untouched:** `prompt.ts` (§5), `commitProfessorBlock` / the C2 guards (§3 — the
per-cluster count is already the code's behaviour), `blockBody.tsx` (BlockBody/StreamingBody are
byte-identical members), `useDeskStreaming.ts` (placement passthrough and commit seams are already
right; §4 adds only host-side reserve logic), `DeskSheet.tsx`, `DeskRail.tsx`, the persistence
round-trip (TRANSCRIPT_VERSION stays 1), and the composer's tail-only placement (e1's surface).
