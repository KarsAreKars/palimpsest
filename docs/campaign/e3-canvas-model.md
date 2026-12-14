# E3 — Canvas Layout Model: Spatial Sheet, Legacy Fallback, Overlap Policy (PENECHO PIVOT)

**Campaign:** The Desk — penecho pivot (constitution: `docs/PENECHO_PIVOT.md`, owner decision 2026-09-16).
**Scope:** the sheet *layout model* under the pivot — how placed blocks and legacy
blocks share one endless-scroll sheet; the legacy/mixed reconciliation; the v1
overlap policy; rail + scroll-follow in spatial mode; document/persistence
deltas; resize/reflow; the new test matrix. The pivot supersedes the d2/d4
ruling "v1 stores placement and ignores it at render" (d4 R2) — **this spec is
the authority that turns the stored fields into layout.** Everything else of
d2/d4 stands unless amended here.
**Design world:** The Antiquarian Catalogue — unchanged (stamp `#8C3B22` sole
accent, corners ≤ 2px, unlayered CSS, light mode).

---

## 0. Ground truth (measured this sitting, 2026-09-16)

| File | What it owns | Anchors |
|---|---|---|
| `apps/readest-app/src/app/reader/components/desk/DeskCanvas.tsx` | scroll owner, follow policy, click-to-place, render loop | follow effect L214–236; `scrollToBottomAndRepin` L175; `scrollToBlock` L283; `useImperativeHandle` L291; `handleCanvasClick` L294; commit placement L347–355; canvas render L381; chip L517 |
| `apps/readest-app/src/app/reader/components/desk/deskGeometry.ts` | pure geometry + composer machine | `DESK_PIN_THRESHOLD_PX` L15; `DESK_TAIL_MIN_VH` L19; `SheetPoint` L21; `BlockRect` L26; `isTailPoint` L34; `clampComposerPosition` L45; `shouldFollow` L61; `deskComposerReducer` L103 |
| `apps/readest-app/src/app/reader/components/notebook/workbenchChat.ts` | document model, round-trip, store | `TranscriptBlock` L69; `x?/y?/width?` L129–131; `WORKBENCH_TRANSCRIPT_FILENAME` L145; `TRANSCRIPT_VERSION = 1` L147; `serializeTranscript` L567; `UserTurnInit` L582; `buildUserBlock` L596; `sanitizePlacement` L625; `isBlock` L636; `parseTranscript` L648 (sanitizer wired L656); store `appendBlock` |
| `apps/readest-app/src/app/reader/components/desk/useDeskStreaming.ts` | turn machinery | `sendTurn(content, placement?)` L411–424 (placement copied onto the user block) |
| `apps/readest-app/src/app/reader/components/notebook/DeskRail.tsx` | rail | `onOpenThread` prop L31; chip click L53 |
| `apps/readest-app/src/app/reader/components/desk/desk.css` | one desk stylesheet | `.desk-canvas` L70; `.desk-column` L83 (`max-width: 720px; margin-inline: auto`); `.desk-tail` L91; `.desk-caret` L97; `.desk-composer` L114; rail offset `@container (min-width: 560px) { .desk-canvas { padding-inline-start: 120px } }` L156–159 |
| `apps/readest-app/src/__tests__/notebook/desk-canvas.test.ts` | existing canvas suite | cases 1–9 + Risk 5(c) (26 tests, incl. "TRANSCRIPT_VERSION stays 1" L53) |

---

## 1. The sheet layout model — flow slots, free x within inner margins

**Decision: vertical endless scroll is kept verbatim; v1 placement buys
horizontal freedom only, inside the sheet's inner margins; vertical position
always derives from document order (flow slots). There is NO horizontal
scrolling and NO absolutely-positioned `y` layout in v1.** Every block —
legacy or placed — occupies a horizontal **slot** stacked in document order;
the sheet's height is the sum of slot heights plus the 45vh tail. This is the
only model that keeps, untouched and provable: the 24px pin math
(`shouldFollow`, deskGeometry L61), the width-drag re-anchor
(DeskCanvas.tsx L194–208), `scrollToBlock` (L283), `derivationOrdinal`
(workbenchChat.ts, derived from order "never stored"), and voice/replay
threading (document order is the thread).

### 1.1 The stage geometry (CSS deltas to `desk.css`)

Today's `.desk-column` (L83) is a centered 720px flow column. Under the pivot
it becomes the **slot stack wrapper**:

```css
/* .desk-column keeps its name (d4 R16 CSS-class contract) but its measure
   moves: it is now the full-width slot stack; the 720px measure moves to
   legacy blocks only (§1.3). */
.desk-column {
  max-width: none;          /* was 720px — the stage is the sheet */
  margin-inline: 0;         /* was auto — centering moves to legacy blocks */
  position: relative;       /* slot rows are normal flow children; kept for
                               the caret ghost's future v1.1 anchoring */
}

/* One row per block, full stage width. Rows never overlap: a row is a
   horizontal band whose height is its tallest occupant. */
.desk-row { position: relative; width: 100%; }

/* Legacy blocks: today's look, byte-identical. */
.desk-row--flow .wb-block { max-width: 720px; margin-inline: auto; }

/* Placed blocks: horizontally free within the inner margins (§1.2). */
.desk-row--placed .wb-block { position: relative; }
```

- **Inner margins**: the placeable band is
  `[innerLeft, innerRight] = [24px, stageContentWidth − 24px]` — the existing
  `.desk-canvas { padding: 24px }` (L70) *is* the inner margin; below 560px
  container width the rail is hidden and the band is simply narrower. The
  rail's `padding-inline-start: 120px` (L156–159) already shrinks the content
  box; the band is computed from the *padding box of `.desk-canvas`*, so the
  rail offset composes automatically (RTL flips via logical props — d4 R3(d)).
- **No horizontal scroll**: `.desk-canvas` gains `overflow-x: hidden` as a
  belt-and-braces clause — `resolveSlots` (§2) clamps every placed block into
  the band, so the rule should never fire; if a malformed stored width ever
  escapes the clamp, the sheet degrades by clipping, never by growing a
  second scrollbar.

### 1.2 Answer to the spec question: does the 720px column stay for LEGACY blocks while placed blocks get a wider stage?

**Yes — exactly that.** The 720px measure is *per-block adoption*, not a sheet
property:

- A block **without** placement (or with placement fully stripped by
  `sanitizePlacement`, workbenchChat L625) adopts the **legacy measure**:
  `width = min(720, stageContentWidth)`, centered (`margin-inline: auto`) —
  today's rendering, byte-identical (`.desk-row--flow`).
- A block **with** placement adopts its **stored width**, clamped to the band:
  `adoptedWidth = clamp(storedWidth, MIN_PLACED_WIDTH, bandWidth)` where
  `MIN_PLACED_WIDTH = 280` (below this, KaTeX/folio slips overflow
  meaninglessly — d2 §4's deferred narrow-box work is not solved in v1, it is
  fenced off). The block sits at `left = clamp(x, bandLeft, bandRight −
  adoptedWidth)` inside its row.
- **Width-adoption rule at commit** (DeskCanvas `handleSend`, L347–355):
  today's code already writes `width: column.offsetWidth`. Amendment: write
  `width: bandWidth` (the full placeable band, i.e. the padding-box width of
  `.desk-canvas`) instead of the column width — the stored width is the stage
  the user was looking at, which after this spec is the honest "adopted
  measure" for a new placement. `x` stays the click point, already stored.
  This is one changed line in DeskCanvas plus the `.desk-row--flow` CSS split.

**Clamps are render-time only, never written back.** `resolveSlots` returns
geometry; it never mutates the blocks. A block stored wide keeps its wide
`width` forever; a narrow window clamps its *display*, and widening the window
restores it. Pinned by test §7 case 4.

### 1.3 The pure layout function — `resolveSlots`

New pure function in `deskGeometry.ts` (the pivot's geometry home — d4 R7):

```ts
export interface SlotLayout {
  id: string;
  row: number;             // slot index, document order
  left: number;            // px, band-relative (band = canvas padding box)
  width: number;           // adopted width
  flow: boolean;           // legacy measure (720 centered) when true
}

export const MIN_PLACED_WIDTH = 280;
export const LEGACY_MEASURE = 720;

export interface Band { left: number; right: number }  // inner margins

/** Pure layout: document order → slot rows; placed blocks clamped into the
 *  band; cluster members may share a row (§3). NEVER mutates blocks. */
export function resolveSlots(
  blocks: Pick<TranscriptBlock, 'id' | 'x' | 'y' | 'width' | 'clusterOf'>[],
  band: Band,
): SlotLayout[]
```

Semantics (in order — this is the whole v1 layout law):

1. Walk blocks in document order. Each block starts a new row, except a block
   whose `clusterOf` names the **immediately preceding block in document
   order** and that predecessor is itself placed — those may share the row
   (§3.2). Legacy blocks never share.
2. For each row: placed occupants get `left = clamp(x, band.left, band.right
   − adoptedWidth)`, `width = adoptedWidth`; a row with a single legacy
   occupant gets `flow: true` (renderer centers it via `.desk-row--flow`;
   the pure function returns `left/width` for it too — `(bandWidth − 720)/2,
   720` — so tests and hit-testing need no special case).
3. Row order == document order, always. No stored `y` is consulted for
   layout; `y` remains the commit-time hint only (d2 §2.1, unchanged).
4. Row *heights* are not computed here — they are DOM truth (`offsetHeight`)
   at render, exactly as today. `resolveSlots` is x/width only; the vertical
   stack is ordinary flow. (This is deliberate: it keeps the width-drag
   re-anchor and pin math working on real layout, d2 §5.)

DeskCanvas renders: `<div className='desk-row desk-row--placed|flow'>`
wrapping the existing `<BlockBody>` (or `<StreamingBody>`) — same `article
[data-bid]` DOM inside, so `scrollToBlock`, voice, replay, and every existing
suite tripwire are untouched.

---

## 2. LEGACY FALLBACK — zero migration, and the mixed-transcript reconciliation

**Pinned (constitution + d4 R2 + existing test desk-canvas.test.ts:53):
`TRANSCRIPT_VERSION` stays **1**; `serializeTranscript` (workbenchChat L567)
needs NO change — placement fields ride the `blocks` array as ordinary JSON;
`sanitizePlacement` (L625) already strips malformed fields block-locally and
`parseTranscript` (L648, sanitizer wired L656) already never rejects. Nothing
in this spec touches the file shape.**

### 2.1 Legacy transcripts — the fallback renders today's sheet

A transcript where **no** block carries placement is the degenerate case of
`resolveSlots`: every block is `flow: true`, every row is
`.desk-row--flow .wb-block { max-width: 720px; margin-inline: auto }`. The
rendered sheet is today's centered single column, and — because rows are
plain flow — the DOM, the scroll behavior, the pin math, and the pixel rhythm
(20px margins, `.wb-sep` hairlines from `wb.css`) are unchanged. Verification
gate (constitution): "old 2.1/2.x/chat transcripts render as the legacy
column" is satisfied by construction and pinned by test §7 case 1 (geometry
equality, not just visual).

### 2.2 Mixed transcripts — the reconciliation rule

Mixed = some blocks placement-less, some placed (the normal pivot-era steady
state, and the state every old sitting transitions into the moment the user
places one new box).

**Reconciliation (deterministic, order-preserving, no migration):**

1. **Order is the arbiter.** Document order defines slot rows. A legacy block
   between two placed blocks is a row like any other; it does not "snap up"
   into a cluster and does not get pushed out.
2. **A legacy block never inherits placement.** Legacy blocks render at the
   legacy measure regardless of neighbors. The 720px island inside a wide
   stage is the *honest record* of when the writing happened — palimpsest
   law, not a bug to be smoothed.
3. **Cluster adjacency is strict** (§3.2): only document-order-adjacent
   placed blocks may share a row. One legacy block in the middle splits the
   cluster; the later members get their own rows. No look-back beyond the
   predecessor — the rule is O(n), pure, and survives torn writes.
4. **The tail follows everyone.** `.desk-tail` (45vh, deskGeometry L19) sits
   below the *last* row of whichever kind; clickable empty paper is always
   present below the whole sheet.
5. **Streaming replies in a mixed sitting**: a professor cluster anchored to
   a placed user box renders in rows directly below that box (e2 commits
   them `clusterOf: <userBlockId>`); a turn sent from the empty state or an
   unpinned legacy tail behaves exactly as today (appends at the tail, pin
   follows). No special "mixed mode" flag exists anywhere — mixed is the only
   mode.

**What this means for old sittings:** opening a 2.x transcript on the pivot
build renders the legacy column (§2.1). The first placed box the user commits
lands in a wide row at the tail; the professor's answer clusters beneath it.
The sitting *visibly grows* from a column into a mural, block by block, with
no conversion pass, no version bump, and no code path keyed on "is this an
old file".

---

## 3. Overlap policy v1 — clamping clusters apart

**Decision: overlaps cannot occur in the vertical axis (flow slots,
§1.3 law 3). The v1 overlap policy therefore operates on the horizontal band
and on the one place vertical overlap could appear — cluster members sharing
a row. The policy is a pure pre-render clamp, applied by `resolveSlots`,
never by the DOM, never by mutation.**

### 3.1 Horizontal clamp

Each placed block independently: `left = clamp(x, band.left, band.right −
adoptedWidth)`. Two blocks in *different* rows may overlap visually in x —
that is beside the point and legal (a diagram beside a folio at different
heights is the pivot's whole aesthetic). The clamp guarantees only that no
block ever leaves the inner margins (and hence that `overflow-x: hidden`,
§1.1, never fires).

### 3.2 Cluster rows — "clamping clusters apart vertically"

A **cluster** is the unit the constitution assigns to the professor: the
user's placed anchor box + the professor's reply blocks committed against it.
e2 owns marking membership; this spec consumes it:

- **New additive field** on `TranscriptBlock` (workbenchChat.ts, beside
  `x?/y?/width?` at L129–131, e2 writes / e3 reads):
  `clusterOf?: string` — the anchor block's id, set on every block the
  professor commits against an anchor. Additive, optional; absent ≡ no
  cluster. (If e2 ships a richer name, this spec adopts it at integration;
  the layout law below is written against the *semantics*, not the spelling.)
- **Row-sharing rule**: blocks `B` with `B.clusterOf === A.id` where `A` is
  `B`'s immediate predecessor in document order share `A`'s row **iff** their
  adopted widths fit side by side in the band:
  `Σ widths + (n−1) · CLUSTER_GAP_PX ≤ bandWidth`, `CLUSTER_GAP_PX = 24`
  (matches the canvas padding rhythm). Packing is left-to-right at each
  block's clamped `x` (overlaps within the row re-clamped greedily: second
  block's `left = max(its clamp, first.left + first.width + GAP)`).
- **The vertical clamp (the policy's namesake)**: when the next cluster
  member does **not** fit beside its predecessor, it does not overlap and it
  does not shrink — it **starts a new row directly below**, i.e. it is
  *clamped apart vertically*, in document order, with the full band
  available to it again. This is the v1 entirety of "overlap resolution":
  **never overlap; prefer beside; else below.** No cascades, no push-down of
  unrelated blocks, no repacking of earlier rows (earlier rows are layout
  history — the palimpsest does not reflow its past).
- **Defensive arms**: a `clusterOf` naming a non-existent or non-adjacent
  anchor degrades to "no cluster" (own row) — dangling references from a
  torn write or a hand-edited file degrade, never crash. Pinned by §7
  case 5.

### 3.3 Hit-testing placed blocks vs the tail

`isTailPoint` (deskGeometry L34) is **unchanged in shape** — pure, taking
`BlockRect[]` — but DeskCanvas's `handleCanvasClick` (L294) now feeds it
rects from the *resolved* layout: every row contributes its occupant rects
(left, left+width, rowTop, rowTop+height), flow rows included. Consequences,
pinned by §7 case 7:

- A click **beside** a placed block (empty band paper at the same height as
  a block) is **inert in v1** — placement is still the tail's gesture alone
  (d2 §5.2; mid-paper insertion stays a freeform-era feature). Margin notes
  beside existing blocks are a v1.1 candidate, flagged in §8.
- A click below the *maximum row bottom across all blocks* (flow and placed)
  and within `scrollHeight` is placeable — the tail is sheet-global, not
  column-global. This is the one true change from today: below a placed box
  that hangs below the legacy column's bottom, the paper is live earlier
  than the old "below every block" rule would allow.
- The interactive-children guard (buttons/links/`[role="dialog"]`, L298–304)
  and the caret/composer machinery are untouched.

---

## 4. The rail and scroll-follow in spatial mode

**Recommendation adopted as spec: the pinned follow tracks only the ACTIVE
CLUSTER; the way-back chip returns to the active cluster, not the raw tail;
`DeskRail.onOpenThread` → `DeskCanvasHandle.scrollToBlock` works verbatim
over the resolved layout.**

### 4.1 The active cluster

Pure function in `deskGeometry.ts`:

```ts
/** The follow target in spatial mode: the slot bottom (+ margin) of the
 *  cluster the newest committed/streaming block belongs to; 'tail' when
 *  the active block is a plain tail append (legacy behavior). null when
 *  nothing should move (unpinned). */
export function followTarget(
  layouts: SlotLayout[],
  activeId: string | null,      // newest committed block, or null while idle
  pinned: boolean,
): { y: number; repin: boolean } | 'tail' | null
```

- `activeId` = the id of the newest block in the `blocks` array (or the
  streaming placeholder's would-be anchor while `phase !== 'idle'`).
- If `activeId`'s block is placed and carries `clusterOf`, the target row is
  the **anchor's row through the cluster's last contiguous member** (the
  whole visible cluster). If it is a legacy/tail block, the target is
  `'tail'` — byte-identical to today's `scrollTop = scrollHeight` behavior
  (DeskCanvas L225–233), so pure-legacy sittings are provably unchanged.
- `repin: true` when the target row bottom is within `DESK_PIN_THRESHOLD_PX`
  of the sheet bottom (a cluster near the tail re-arms the pin; a cluster
  parked mid-sheet leaves the reader unpinned *at the cluster*, not at the
  tail — the pivot's "he answers beside you" feel).
- `pinned === false` → `null` (no yank, unchanged law).

DeskCanvas's follow effect (L214–236) is amended: compute `target =
followTarget(...)`; when pinned and target is `'tail'`, run today's exact
branch (smooth glide on new block, instant on tokens); when pinned and target
is a row, `el.scrollTo({ top: target.y, behavior })`; when `repin`,
re-arm `pinnedRef` (today's chip-dismiss path, L175–184). The
`committedCountRef` bookkeeping and reduced-motion collapse port unchanged.

### 4.2 The way-back chip

Reuse `.wb-scroll-chip` / "New writing below" (DeskCanvas L517) — zero new
strings. Amendment: the chip's click target is `followTarget`'s y when a
cluster is active (glide to the cluster's bottom), falling back to
`scrollToBottomAndRepin` (L175) when the target is `'tail'`. One subtlety,
spec'd not left to the writer: when a mid-sheet cluster is active and the
*tail column* has also grown below it (a later legacy turn), the chip glides
to the cluster; reaching the cluster bottom re-pins only if `repin`; the
reader continues downward by ordinary scrolling. v1 ships **one chip**, not
a two-target UI; §8 flags the dogfood question.

### 4.3 DeskRail `scrollToBlock` with absolute placement

The rail's contract (DeskRail.tsx L31, L53; DeskCanvas L283–291) is already
placement-agnostic: it queries `article[data-bid="<id>"]` in the live DOM
and `scrollIntoView({ block: 'center' })`. Because the pivot keeps every
block in a flow row (§1.3 law 4 — `offsetTop` is real layout), **no code
change is needed**. The spec adds the invariants the writer must preserve:

- Every row wrapper carries the block's own `data-bid` on the inner
  `article` exactly as today (d4 R11) — the rail, voice, and replay all key
  on it.
- The glide centers the *row* vertically; horizontal position is left as the
  reader found it (v1 has no horizontal scroll — §1.1). A cluster member
  clicked from the rail lands with its whole row centered; its cluster
  neighbors are visible beside/above/below it by construction (§3.2 gap).
- A `threadId` whose block fails the DOM query (practically impossible —
  the rail is built from the same `blocks`) stays inert: today's `target?.`
  optional-chain (L284–288) already degrades silently. No new handling.

---

## 5. Document and persistence — what actually changes

**File shape: nothing.** `workbench-transcript.json` stays
`{ version: 1, savedAt, blocks }` — `TRANSCRIPT_VERSION` stays 1 (pinned by
desk-canvas.test.ts:53); `serializeTranscript` (L567) stays a
`JSON.stringify` of the blocks array as-is — placement *and* `clusterOf` ride
as ordinary keys; `isBlock` (L636) still validates only `id/author/content/
at`, so unknown/malformed extra keys never reject a document.

**The one change: the sanitizer's scope.** `sanitizePlacement` (L625) extends
from three fields to four — add `clusterOf` strip-if-not-string:

```ts
export const sanitizePlacement = (b: TranscriptBlock): TranscriptBlock => {
  const { x, y, width, clusterOf, ...rest } = b;
  const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
  return {
    ...rest,
    ...(num(x) ? { x } : {}),
    ...(num(y) ? { y } : {}),
    ...(num(width) && width > 0 ? { width } : {}),
    ...(typeof clusterOf === 'string' ? { clusterOf } : {}),
  };
};
```

(Same name, same call-site at L656 — the function's contract widens from
"placement" to "additive desk layout metadata", one doc-comment line.) The
round-trip tests already covering `{x, y, width}` (desk-canvas.test.ts cases
1–3) extend by one case for `clusterOf` (§7 case 9); no existing test is
edited (audit R9's "suites independent" law).

**Persistence hook:** `useTranscriptPersistence` is untouched — save fires on
every `blocks` change, full-file overwrite, `console.warn` on failure (d2 §8).
The pivot adds no save triggers (layout is derived, nothing layout-shaped is
persisted except what the composer already wrote).

---

## 6. Resize and reflow — placements are px-fixed; only the legacy column reflows

- **Placed geometry is px-fixed by design** (d2 open Q4 confirmed): `x`,
  `y`, `width` are sheet-content px. `resolveSlots` re-runs on every width
  change and re-clamps against the *new* band: a stored `x` that now collides
  with the rail's 120px offset slides right; a stored `width` wider than the
  new band adopts `bandWidth`; blocks stored narrow stay exactly their px
  width — **the sheet does not "reflow" placed blocks; it re-clamps them.**
  The document is never rewritten by a resize (§1.2 pinned rule; test §7
  case 10).
- **The legacy column reflows freely**: flow rows are `max-width: 720px`
  within the band, so narrowing the window re-measures their text exactly as
  today's column does. Below `bandWidth < 720 + 48`, legacy blocks adopt
  `bandWidth` (the clamp `min(720, bandWidth)` — the phone case; today's
  `.wb-transcript` behaves the same way).
- **Width-drag re-anchor** (DeskCanvas L194–208): unchanged and still
  correct — it anchors the first fully-visible `article[data-bid]` by
  `offsetTop`, which remains true layout under rows. The anchor refreshes on
  scroll today; rows do not change that.
- **Height growth** (new blocks/streaming): rows are flow; the existing
  effect (L214–236) plus the §4.1 amendment covers it. No `ResizeObserver`
  on rows is introduced — row heights are DOM truth, read at follow/chip
  time, never cached (a cached height would be the classic virtualizer bug
  this spec refuses to import).

---

## 7. Tests — exact new vitest cases

**New file** `apps/readest-app/src/__tests__/notebook/desk-spatial.test.ts`
(pure-contract style, matching the d2/d3 suites; the existing
`desk-canvas.test.ts` is **not extended** — audit R9's suite-independence law;
every case here imports only `deskGeometry` + `workbenchChat` pure exports;
no DOM, no renderer).

**Setup constants the writer must export from `deskGeometry.ts`:**
`MIN_PLACED_WIDTH = 280`, `LEGACY_MEASURE = 720`, `CLUSTER_GAP_PX = 24`,
`resolveSlots`, `followTarget`. Test band default: `{ left: 24, right: 824 }`
(800px content width + the 24px padding; the tests assert band-relative px).

| # | Case | Asserts |
|---|---|---|
| 1 | **Legacy-only transcript renders today's geometry** | `resolveSlots` on 3 placement-less blocks returns 3 rows, each `{ left: (bandWidth−720)/2, width: 720, flow: true }`, row order == document order |
| 2 | **Horizontal clamp into inner margins** | `x: -50` → `left = band.left`; `x: 900` with width 300 → `left = band.right − 300`; in-range `x` passes through |
| 3 | **Width adoption fences** | stored `width: 100` → adopts `MIN_PLACED_WIDTH` (280); stored `width: 9999` → adopts `bandWidth`; stored `width: 400` → adopts 400; absent placement → legacy measure |
| 4 | **Clamps never mutate the document** | deep-freeze the input blocks; `resolveSlots` returns; input is deep-equal to itself afterwards; two successive calls return identical layouts |
| 5 | **Cluster sharing + vertical clamp-apart** | `A`(placed), `B(clusterOf: A, fits)` → same row, `B.left ≥ A.left + A.width + CLUSTER_GAP_PX`; `C(clusterOf: B, too wide to share)` → new row directly below (`row = A.row + 1`), full band available to it; `D(clusterOf: A)` with a legacy block between `A` and `D` → own row (adjacency rule); `E(clusterOf: 'blk_missing')` → own row (dangling anchor degrades) |
| 6 | **Mixed reconciliation order** | `[legacy, placed, legacy]` → 3 rows in document order; placed row is band-positioned, legacy rows are centered-720; a cluster split by a legacy middle block yields the professor member its own row below it |
| 7 | **Hit-testing with placed rects** | build `BlockRect[]` from `resolveSlots` output + row heights: a point beside a placed block (same rowTop/bottom, x outside its rect) is **inert**; a point below the max row bottom and within extent is placeable; `isTailPoint` semantics otherwise unchanged (empty sheet, below-extent cases stay green) |
| 8 | **Follow target: active cluster only** | legacy transcript → `'tail'`; placed cluster active → `{ y: clusterBottom + margin }` with `repin` false when the cluster sits mid-sheet, true when within 24px of the sheet bottom; `pinned: false` → `null`; a non-cluster newest block → `'tail'` (legacy behavior preserved) |
| 9 | **`clusterOf` sanitize + round-trip** | `serializeTranscript` → `parseTranscript` on blocks carrying `clusterOf` returns byte-equal; `clusterOf: 42` / `clusterOf: {}` stripped, block survives (extends the d2 §9 case 3 pattern) |
| 10 | **Resize re-clamps, never rewrites** | run `resolveSlots` with a wide band, then a narrow band (rail visible, `left: 120`): placed `left`/`width` re-clamp into the narrower band; the input blocks are unchanged; re-running with the wide band restores the wide geometry (render-time clamp round-trips) |

**Suites that must stay green untouched:** all of `__tests__/notebook/`
(currently 9 files, incl. `desk-canvas.test.ts` cases 1–9 — case 8's
`shouldFollow` and case 5's `isTailPoint` are *extended by new exports*,
never edited) + `__tests__/reader/desk-*`.
**Gate:** tsc + `pnpm vitest run src/__tests__/notebook/desk-spatial` +
`pnpm vitest run src/__tests__/notebook/desk-canvas` (regression) + biome.

---

## 8. Risks + open questions

**Risks**

1. **The d2 "ignored at render" ruling is superseded** (d4 R2). The wave-3
   DeskCanvas wrote placement storage *assuming* the renderer would ignore
   it; this spec turns the fields on. Risk: any code path that assumed
   placed blocks render at the tail. Audit shows exactly one consumer —
   `DeskCanvas` itself — and the storage path (`useDeskStreaming.sendTurn`
   L411–424) is render-blind. Mitigation: §7 case 1 proves legacy geometry
   is byte-identical; case 8 pins the follow fallback to `'tail'`.
2. **`width` written at commit was `column.offsetWidth` (720)**, and this
   spec changes the commit line to `bandWidth`. Old pivot-era test
   transcripts (if any were hand-built during dogfood) may carry
   `width: 720` on placed blocks — they clamp-adopt fine (720 < bandWidth),
   so no migration; only the *meaning* of newly-committed widths widens.
   Residual: a placed block committed under the old rule cannot be told
   apart from one that wanted 720. Accepted (px-fixed law, §6).
3. **Cluster row heights are heterogeneous** (a folio beside a prose note).
   The row's height is its tallest occupant; short members leave visual
   gaps inside a row. That is the pivot's aesthetic, not dead space — but
   dogfood may read it as broken. Pre-authorized additive mitigation if so:
   `align-items: start` on `.desk-row--placed` (one line, no spec amendment
   needed — pure CSS, flagged to reviewers per d4 Risk 2b precedent).
4. **`followTarget` reads DOM-measured row bottoms** (slot heights are not
   in the pure function — §1.3 law 4). The pure test (case 8) therefore
   asserts the *contract* (target row + repin predicate) against injected
   heights; the wiring test is the existing queen smoke (campaign gates).
   A pure/DOM split is deliberate; caching heights would re-introduce the
   staleness bug §6 refuses.
5. **`overflow-x: hidden` can mask a clamp bug** (a block wrongly wider
   than the band would be clipped silently instead of scrollable). The
   belt-and-braces clause is acceptable because `resolveSlots` is pure and
   case 2/3/10 pin the clamp; if integration ever sees clipped ink, the
   clamp is wrong, not the overflow rule — fix the clamp.

**Open questions (none blocking; queen/owner disposition)**

1. **Margin-note placement beside existing blocks** (§3.3) — v1 keeps
   placement tail-only. v1.1 candidate; owner dogfood decides. The geometry
   (`resolveSlots` band clamp) already supports it; only `handleCanvasClick`'s
   hit-test would change.
2. **One chip vs two** when both a mid-sheet cluster and the tail have
   unseen growth (§4.2) — v1 ships one chip targeting the active cluster.
   If dogfood shows readers losing the tail, add a second chip ("The column
   continues below") — new string, review-gate `_()` entry.
3. **Cluster membership field name** — `clusterOf` here; e2's spec owns the
   professor-commit side and may ship a different spelling (`anchorId`,
   `inReplyTo`). Integration rule: adopt e2's spelling everywhere (one
   rename in `TranscriptBlock`, `sanitizePlacement`, `resolveSlots`,
   `desk-spatial.test.ts`); the layout law in §3.2 is spelling-agnostic.
4. **Cluster rows vs "below the anchor"** — the constitution allows the
   cluster "beside/below the anchor"; v1 always packs beside-first then
   below (§3.2). A future "left-margin professor margin" (professor writes
   in the left band, learner keeps the 720 column) is a renderer-only
   delta on `resolveSlots` — placements already store honest x.
5. **Min placed width 280** — chosen as the folio/KaTeX floor. Owner may
   prefer 240 or 320 at the review gate; it is one exported constant.
6. **Cluster gap 24px** — matches canvas padding; if beside-packed clusters
   read as cramped, raise to 32 (constant, one line, CSS unaffected).

---

## 9. File-touch summary (delta on the post-d4 tree)

| Path | Change |
|---|---|
| `apps/readest-app/src/app/reader/components/desk/deskGeometry.ts` | Add `MIN_PLACED_WIDTH`, `LEGACY_MEASURE`, `CLUSTER_GAP_PX`, `Band`, `SlotLayout`, `resolveSlots`, `followTarget`; doc-comment updates (`isTailPoint` consumes resolved rects) |
| `apps/readest-app/src/app/reader/components/desk/DeskCanvas.tsx` | Rows wrapper in render loop (`.desk-row--flow/--placed`); commit width `column.offsetWidth` → band width (L347–355); `handleCanvasClick` feeds resolved rects to `isTailPoint`; follow effect L214–236 routes through `followTarget`; chip click L517 targets the active cluster |
| `apps/readest-app/src/app/reader/components/notebook/workbenchChat.ts` | `clusterOf?: string` on `TranscriptBlock` (after `width?`, ~L131); `sanitizePlacement` extends to `clusterOf` (L625) |
| `apps/readest-app/src/app/reader/components/desk/desk.css` | `.desk-column` measure moves to rows (§1.1); add `.desk-row`, `.desk-row--flow`, `.desk-row--placed`; `.desk-canvas` gains `overflow-x: hidden` |
| `apps/readest-app/src/__tests__/notebook/desk-spatial.test.ts` | **New.** §7 cases 1–10 |

**Not touched (deliberately):** `serializeTranscript`/`TRANSCRIPT_VERSION`,
`isBlock`, `parseTranscript` (call-site only via the widened sanitizer),
`useDeskStreaming`, `useTranscriptPersistence`, `useDeskVoice`,
`DeskRail.tsx`, `DeskSheet.tsx`, `blockBody.tsx`, `wb.css`, every existing
test file, and the professor protocol seam (`sendWorkbenchTurn` stays
stateless/render-blind — placement and `clusterOf` are surface metadata that
never enter the prompt or history).
