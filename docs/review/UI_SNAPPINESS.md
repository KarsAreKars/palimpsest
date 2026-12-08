# UI SNAPPINESS audit — Palimpsest reader

Auditor: UI/interaction performance lane. Read-only pass, 2026-12-08.
Method: Impeccable skill `optimize` playbook (`reference/optimize.md`) against the
Operate-mode floor (`reference/operate.md`, `reference/craft-floor.md`), plus code
reading of the actual turn/pause/render pipelines. Committed world honored
throughout: **Antiquarian Catalogue** — light paper, ink, stamp `#8C3B22`
(`tailwind.config.ts:35`), hairline chrome. Nothing below proposes a new visual
world, SaaS cards/pills/gradients/glass, or decorative animation.

Owner complaints mapped to mechanisms:

| Complaint | Primary mechanism (verified) |
|---|---|
| "Pause updates 1–2 s late" | Poll-driven transport UI (fix already in flight, uncommitted — §4) |
| "Page turns feel sluggish" | 250 ms double-click disambiguation + 300 ms animation + 100 ms post-turn lock ≈ **650 ms tap-to-settled** (§2.1–2.3) |
| "Whole UI feels slow / not snappy" | Zero `:active` press feedback anywhere in the chrome CSS; broad store subscriptions re-render chrome during playback (§2.4–2.6) |
| "Looks AI-generated" | Scattered `rounded-full`/`shadow-lg`/`backdrop-blur`/scale transforms fighting the catalogue chrome (§5) |

Severity: **P1** user-perceptible · **P2** measurable · **P3** hygiene.
Every item is labeled **[verified]** (mechanism read in code, line-cited) or
**[hypothesis]** (mechanism plausible, magnitude needs the §7 measurement plan).

---

## 1. The latency budget a page turn actually pays today

Tap-to-turn in a fixed-layout (PDF) book, default desktop settings:

```
click in iframe
  └─ 0–250 ms   double-click disambiguation timer   iframeEventHandlers.ts:549-555
  └─ ~1–30 ms   window.postMessage → handlePageFlip
  └─ 0–30 ms    (Tauri desktop) awaited IPC for window position   usePagination.ts:249
  └─ ~5–15 ms   viewPagination → view.next() → paginator #scrollTo
  └─ 300 ms     turn animation (push) / 450 ms (curl)   paginator.js:293,347,3098
  └─ 100 ms     #locked wait — further turns dropped   paginator.js:3797
```

Best case ≈ **420 ms** from tap to page settled; typical ≈ **650 ms**. A reader
who taps twice quickly loses the second tap entirely to the lock. This is the
whole "sluggish" story — no single component is slow; the pipeline is
serialized waiting.

The pause path (narration) is the opposite shape: the *audio* stops
synchronously (`narration/player.ts:305` — "Pause is SYNCHRONOUS and
idempotent"), but the *visual* confirmation was poll-driven (§4).

---

## 2. Verified defects

### 2.1 [P1, verified] Every single-click page turn waits 250 ms for a double-click that almost never comes

`apps/readest-app/src/app/reader/utils/iframeEventHandlers.ts:549-555`
```ts
if (!doubleClickDisabled.current) {
  setTimeout(() => {
    if (Date.now() - lastClickTime >= DOUBLE_CLICK_INTERVAL_THRESHOLD_MS) postSingleClick();
  }, DOUBLE_CLICK_INTERVAL_THRESHOLD_MS);   // 250 — services/constants.ts:956
}
```
Desktop default is `disableDoubleClick: false` (`services/constants.ts:328`), so
**every tap-to-turn on desktop pays a flat 250 ms** before the turn even starts.
Mobile defaults it off (`constants.ts:384`) — desktop is the unlucky platform.
The double-click gesture it protects feeds the annotator
(`annotator/Annotator.tsx` listens for `iframe-double-click`).

**Sketch:** start the turn optimistically on the first click and treat a second
click inside 250 ms as an additional turn (page turns compose naturally); OR
scope double-click to text/annotation zones only and let clicks in the turn
zones fire immediately; OR flip the desktop default to
`disableDoubleClick: true` and move the double-click action to a modifier/
toolbar affordance. Any of the three removes 250 ms; the first preserves the
gesture. Guard: the existing `consumeSuppressedDomClick`/media/footnote paths
(:466-544) must keep precedence, so the optimistic turn must run *after* the
same guards `postSingleClick` applies today — hoist those guards, don't bypass
them.

### 2.2 [P1, verified] Post-turn 100 ms hard lock drops inputs

`packages/foliate-js/paginator.js:3797`
```js
if (shouldGo || !this.hasAttribute('animated')) await wait(100)
this.#locked = false
```
`#turnPage` holds `#locked` for a flat 100 ms after the animation resolves.
Taps and key repeats landing in that window are **discarded, not queued**
(`if (this.#locked) return`, :3779). Rapid readers experience dropped turns;
this also compounds §2.1 (tap → 250 ms wait → turn → 100 ms dead zone).

**Sketch:** replace the blind wait with input coalescing: while locked, record
at most one pending direction; on unlock, replay it. If a settle wait is truly
needed for the non-animated path, cap it at one frame (`requestAnimationFrame`),
not 100 ms.

### 2.3 [P1, verified] Turn animation durations are 1.5–2× the Operate-mode budget

`packages/foliate-js/paginator.js`
- push/slide: `300 ms cubic-bezier(0.25,0.46,0.45,0.94)` (:78, :293, :300, :3098)
- curl: `450 ms` (:347, :353)
- drag-release projection: `SLIDE_RELEASE_PROJECTION_MS = 240` (:200)

Impeccable operate.md: "150–250 ms on most transitions … don't make them wait
for choreography." A page turn is the app's highest-frequency interaction; at
300–450 ms it reads as the book *hesitating*. The push path also runs a
per-frame `getComputedStyle(child).transform` sync loop for backgrounds
(:3081-3090) — a style recalc every animation frame.

**Sketch:** 200 ms for push/slide (keep the ease-out curve), 300 ms for curl
(it is the "authored moment" and may keep more room), projection 160 ms. Move
the background sync to read the animation's `currentTime` (the WAAPI handle
already exists in `cssAnimateScroll`) instead of computed style per frame, or
pre-translate backgrounds with the same transition so no JS sync is needed.

### 2.4 [P1, verified] Zero press feedback in the entire chrome vocabulary

`app/reader/components/chrome.css` (`.chrome-btn`/`.chrome-ghost`, :17-70),
`components/apothecary/narration.css` (`.narration-btn`, `.narration-chip`),
`styles/apothecary.css`, `desk.css`, `wb.css` — **no `:active` rule exists in
any of them** (grep-verified). Hover exists; pressed does not. Combined with
§2.1, a click produces *no visible response for up to 250 ms+* — the literal
definition of "not snappy," independent of any real computation.

**Sketch:** add one shared rule next to `.chrome-btn`:
```css
.chrome-btn:active, .narration-btn:active, .stamp-btn:active {
  background: color-mix(in srgb, var(--ink) 14%, transparent);
  transition-duration: 0ms;   /* press in instantly, release on the 120ms ease */
}
```
Color/depth only (DESIGN.md §2.3 two-step depth, §2.5 "motion is color, not
transform") — no scale, no translate. Same treatment for `.narration-btn`
(stamp tint) and footer `NavButton`s. Cost: one CSS rule set; effect: every
click acknowledges within one frame.

### 2.5 [P1, verified] Chrome components subscribe to whole stores; TTS sentence marks re-render all of it

47 call sites in `app/reader` subscribe with **no selector**
(`= useReaderStore()` / `= useBookDataStore()`), including `HeaderBar.tsx:67,73`,
`FooterBar.tsx:33-35`, `DesktopFooterBar.tsx:58`. During narration, every
sentence mark runs:
`useTTSControl.ts:459-460` → `setViewSettings` → **two** store writes:
`readerStore.set` (new `viewStates` identity, `store/readerStore.ts:382-390`)
and `bookDataStore.setState` with `updatedAt: Date.now()`
(`readerStore.ts:366-381`). Every broad subscriber — header, footer, sidebar,
paragraph bar — re-renders **per sentence for the entire listening session**,
plus a config write churn on the hot path. (Progress itself was already split
into `readerProgressStore` — the comment at `readerStore.ts:458-463` says the
whole point was that broad subscribers stop re-rendering per turn; the
`setViewSettings` path leaks the same problem back in.)

**Sketch, two independent halves:**
(a) In `handleHighlightMark`, stop persisting `ttsLocation` through the store
on every mark — keep it in a ref/module map and flush via the existing
progress-autosave cadence. The store write is only needed for crash-resume,
not per sentence.
(b) Convert the hottest broad subscribers (`HeaderBar`, `FooterBar`,
`DesktopFooterBar`) to selector subscriptions
(`useReaderStore((s) => s.hoveredBookKey)` etc.). The file already does this
correctly in places (`PageNavigationButtons.tsx:24-31`) — copy that pattern.

### 2.6 [P1, verified] Narration page-follow highlight: fixed 350 ms timer + O(page) span rescan per sentence

`app/reader/hooks/useNarration.ts:91`
```ts
setTimeout(() => highlightUnit(unit), 350);
```
After a narration-driven page turn the highlight waits a **fixed 350 ms**
regardless of when the page actually finishes rendering — on a fast machine
the highlight lags visibly; on a slow one it can land before the text layer
exists and silently miss.

`services/narration/highlight.ts:88-100` (`applyUnitHighlight`): on **every**
sentence unit it re-queries `doc.querySelectorAll('.textLayer span')`, reads
`textContent` of every span, builds the normalized concatenated stream, and —
when the full match fails (math-heavy pages, the common case for this
product) — runs the prefix fallback loop (:45-49): up to ~190 successive
`indexOf` scans over the whole stream. Synchronously, on the main thread, on
the audio cadence. **[hypothesis]** on cost (likely 2–15 ms/page, worse on
dense PDF pages) — but the allocation churn is verified.

**Sketch:** (a) replace the 350 ms timeout with a one-shot `relocate`/rendered
listener for the target index (the view already emits both), highlighting the
moment the page is live; (b) cache per-doc `{spans, stream, boundaries}` keyed
by doc + a mutation counter, invalidate on relocate; (c) replace the
prefix-loop with a single `indexOf` of a 12-char head, then extend forward —
one scan instead of N. Note: `services/narration/*` and `useNarration.ts` are
**owned by the TTS writers this wave** (§8) — hand this off, don't edit.

### 2.7 [P2, verified] Awaited Tauri IPC before the turn decision

`app/reader/hooks/usePagination.ts:245-256` — `handlePageFlip` awaits
`tauriGetWindowLogicalPosition()` (an IPC round-trip) on **every** desktop
Tauri click before it can even classify the click zone. The window position
changes only on window move.

**Sketch:** cache the window origin; refresh it on the window `moved` event
(Tauri emits one) or lazily on first click after focus. Turn decision becomes
synchronous.

### 2.8 [P2, verified] Professor pen: full text-layer scan 250 ms after every page settle

`app/reader/components/professor/ProfAnnotations.tsx:552-562` — on `relocate`
it dims all annotation SVGs to `opacity 0.2` (a visible flicker on every
turn), then 250 ms later `redrawAll()` → `buildPageGeometry` →
`findDomAnchor` (:109-136): `querySelectorAll('.textLayer span')` +
`getBoundingClientRect()` per span in the match range — forced synchronous
layout in a burst, landing exactly when the reader may tap the next turn.

**Sketch:** (a) run the redraw inside `requestIdleCallback` (fallback
`setTimeout(…, 0)`) so a queued turn preempts it; (b) cache span rects per
page between relocates that don't change the index; (c) reconsider the 0.2
opacity dip — per the catalogue world a page's marginalia should sit still
like print; if the intent is "ink settles," do it with a 120 ms color-mix
transition on stroke opacity, not a 250 ms dim-and-snap.

### 2.9 [P2, verified] Pinned-notebook width drag re-renders the book per pointermove

`app/reader/components/notebook/Notebook.tsx:117-128` — the width handle calls
`setNotebookWidthFrac` on every `pointermove`; the notebook is `position:
relative` when pinned (:252 area), so the book cell resizes live;
`packages/foliate-js/fixed-layout.js:206` re-runs `#render()` on **every**
ResizeObserver callback — PDF spread relayout (plus PDF.js re-layout inside
the iframe) at pointer rate. **[hypothesis]** on exact ms/frame (needs the
§7 profiler pass); the mechanism is verified.

**Sketch:** during the drag, size the notebook with an imperative
`style.width` (no store write) and paint a 1px ink "intended edge" over the
book; commit `setNotebookWidthFrac` — one book relayout — on `pointerup`.
Keyboard resize (`handleWidthKeyDown`) already commits discretely; keep it.

### 2.10 [P2, verified] Footer progress scrubber navigates 10×/s while dragging

`DesktopFooterBar.tsx:86-93` → `FooterBar.tsx:65-70`:
`handleProgressChange` sets local state and calls a 100 ms-debounced
`view.goToFraction` — during a drag that's up to ten full navigations (each
one a fixed-layout `#goTo` + render + relocate fan-out) before the user lets
go.

**Sketch:** scrub updates the local thumb/label only; navigate once on
pointer-up / `change` commit. (The TTS scrubber already has the right
vocabulary — optimistic seek with rollback in `usePlaybackInfo.ts:76+`.)

### 2.11 [P2, verified] Desk drag re-renders the sheet per pointermove (partially mitigated)

`app/reader/components/desk/DeskCanvas.tsx:497-517` — `setDrag` per
`pointermove` re-renders DeskCanvas (all cluster wrappers, snap-guide math).
Since the r3 review (`docs/review/PERF_VOICE.md` P1-1..P1-3) the two worst
compounders were fixed — `BlockBody` is now `React.memo`
(`notebook/blockBody.tsx:513`) and snap targets are computed once at drag
start (:493-495, comment in code) — so the residual is React reconciliation
of the stage per move. Still worth finishing per the r3 sketch: write
`transform: translate(dx,dy)` imperatively on the dragged item during the
move and `setDrag` only on commit. **Do not** redo the already-landed parts.

### 2.12 [P2, verified] Professor streaming: full-canvas render + markdown/KaTeX re-parse per token

`desk/useDeskStreaming.ts:147-153` — `onToken` does `setPartial` per token;
`DeskCanvas.tsx:277-296` re-renders per token (scroll-follow effect keyed on
`partial` is fine — it writes `scrollTop` with no layout reads); but
`StreamingBody` (`notebook/blockBody.tsx:526-560`) re-runs
`parseProfessorTags` + `renderContent` (Streamdown markdown pipeline + KaTeX
via `Tex`) over the **entire partial text on every token**. This is the
"watching the professor write feels heavy" cost. It does not block page turns
(the sheet owns its own scroll), but it does block typing in the composer
during a stream — an INP source.

**Sketch:** throttle `setPartial` to one update per animation frame (accumulate
tokens in the existing `partialRef`, flush in rAF) — cuts renders ~5–10×
during fast streams with zero visual difference; optionally split
`StreamingBody` so the committed-prefix markdown is memoized and only the
tail paragraph re-parses.

### 2.13 [P3, verified] Dead player UI still mounted and bundled

`app/reader/components/tts/TTSControl.tsx:52` — `SHOW_LEGACY_PILL = false`
gates off `TTSMiniPlayer` (414 lines) *and* `TTSPlayerSheet` (533 lines) and
everything only they use (`useMiniPlayerAutoHide`, `usePlaybackInfo`,
`TickRuler`, `SpeedRuler`, `TTSChaptersView`, `TTSScrubber`…). The component
must stay mounted (it hosts `useTTSControl`/`useNarration` — the comment says
so), but `useTTSDownloads(bookKey, tts.getController, showPlayerSheet)` and
the two JSX subtrees are dead weight on the always-mounted footer path, and
the duplicate transport vocabulary is exactly the kind of overbuilt chrome
that reads "assembled, not designed."

**Sketch:** delete the gated subtrees and `useTTSDownloads` from `TTSControl`
(keep the hook file until the player sheet's fate is decided); or if the sheet
is planned to return, lazy-import it behind `showPlayerSheet`. Confirm with
the TTS writers first — this touches their surface (§8).

---

## 3. Hypotheses to confirm with measurement (don't fix blind)

- **H1. Atmosphere overlay compositing.** `styles/globals.css:879-895` +
  `components/AtmosphereOverlay.tsx`: a fixed full-screen `<video>` at
  `mix-blend-mode: multiply`, opacity-transitioned over 700 ms. When active,
  every page turn composites a full-window blend layer over a decoding video.
  Likely fine on Apple silicon, suspect on e-ink/low-end. Measure GPU frame
  time with atmosphere on/off before touching it (it's a deliberate feature).
- **H2. `hover-bar-anim` page pulse.** `globals.css:101-117`: hovering the
  header scales the **entire book page** to 1.02 and back (300 ms). Only
  active with >2 books open (`BooksGrid.tsx:372`). Transform on the whole
  viewer is a large paint; also violates DESIGN.md §2.5. Recommend deleting
  the effect outright (craft-floor: motion must convey state), but it's rare
  enough to be P3.
- **H3. Streamdown in `Prose`** (`wbShared.tsx:19-27`) on long committed
  blocks: internally memoized (verified by r3), so only re-mounts re-parse.
  Confirm with Profiler before optimizing.
- **H4. Backdrop-blur scrims** (`ImageViewer.tsx:584`, `TableViewer.tsx:187`,
  `PageNavigationButtons.tsx:110`, `AutoScrollControl.tsx:131`): blur over a
  PDF page is a real composite cost per frame while visible. Overlays are
  transient; measure before removing (see §5 for the visual-language half of
  this argument, which stands on its own).

---

## 4. In-flight fixes owned by the TTS writers — verified present, do not duplicate

The working tree (uncommitted, `git status` 2026-12-08) already contains the
fix for the owner's headline complaint:

- **Pause visual latency.** `components/apothecary/NarrationControls.tsx`
  (committed version polled `setInterval(sync, 500|2000)` and flipped the
  pause glyph only on the next tick — up to 2 s when the interval had been
  created in discovery mode, because the interval period was chosen from a
  stale `entry?.controller.active` and `entry` identity never changed on
  play/pause). The working tree replaces this with an **optimistic
  `intentPlaying` flip on the click frame** plus a synchronous
  `state-change` event from the player
  (`services/narration/player.ts:83,305`, re-dispatched at
  `controller.ts:78-79`). This is the correct shape. **Residual gap to flag
  to them:** the discovery interval (`NarrationControls.tsx:96`) still runs
  `force((n) => n + 1)` every 1–2 s forever — a standing 0.5–1 Hz footer
  re-render during playback; once `state-change` exists the poll only needs
  to run while `!entry`.
- Selection-speak anchoring (`useTTSControl.ts` diff), Fish voice hot-swap
  without session rebuild (`useNarration.ts` diff) — in flight, out of scope
  here.
- Still-open in their lane, from this audit: the `qwenVoiceId` cycle chip in
  `NarrationControls` still triggers a **full `NarrationController`
  tear-down + reload** via the settings subscription
  (`useNarration.ts` `voiceFieldsChanged` → `rebuildRef`) — the Fish path got
  a hot-swap; the Kokoro/Qwen voice path did not. And §2.6 (highlight scan +
  350 ms timer) is theirs to take.

---

## 5. Visual language — de-AI-ifying within the Antiquarian Catalogue

The catalogue chrome that exists (`chrome.css`, `apothecary.css`, `desk.css`)
is genuinely on-world: hairlines, typed labels, stamp accent, ≤2 px radius.
The "AI-generated" read comes from the *other* layer that coexists with it:

1. **Pill/FAB vocabulary**: `rounded-full` on ~20 components
   (`ContentNavBar.tsx:79,132` round `shadow-lg` FABs, sidebar chips,
   `PageNavigationButtons`), while the chrome standard is square ghost
   buttons. One button vocabulary per the operate floor.
2. **Shadow drift**: Tailwind `shadow-lg`/`shadow-2xl` sprinkled
   (`TTSMiniPlayer.tsx:207`, `ParagraphBar.tsx:253,292`,
   `AnnotationNoteItem.tsx:28`, `Notebook.tsx` overlay) instead of the single
   sanctioned recipe (`chrome-lift` / `--lift-shadow`, `chrome.css:157-162`).
3. **Glass**: `backdrop-blur` on scrims and floating buttons (H4 list) —
   craft-floor: "glass and blur as decoration rather than as a specific
   effect."
4. **Transform gimmicks**: `hover:scale-105` window buttons
   (`globals.css:119-122`), the whole-page `scaleUpAndDown` pulse (H2),
   `animate-shake`/`spin-cw` utilities — all against DESIGN.md §2.5 ("motion
   is color, not transform") and all broken-by-design on e-ink.

**Direction (no new world):** collapse everything onto the existing recipes —
`chrome-ghost`/`stamp-btn`/`ink-btn` buttons, `chrome-lift` shadow,
`eink-bordered` surfaces; delete the scale/shake utilities; scrims go flat
`color-mix` ink washes. This is subtraction, not redesign, and every deleted
blur/shadow also removes composite cost.

---

## 6. Motion budget (proposed contract)

| Interaction | Budget | Today | Mechanism |
|---|---|---|---|
| Press feedback (any chrome button) | visible **≤ 50 ms** from pointerdown, ideally same frame | none exists (§2.4) | `:active` color/depth rule, 0 ms in-transition, ≤120 ms release |
| Pause/resume visual state | **next frame ≤ 16 ms** after click | fixed in flight (optimistic intent) | keep optimistic flip; audio stop already synchronous |
| Tap-to-turn: input → first motion | **≤ 50 ms** | 250–280 ms | kill double-click wait (§2.1), cache window pos (§2.7) |
| Turn animation | **200 ms** push/slide; 300 ms curl (authored moment) | 300 / 450 ms | paginator constants (§2.3) |
| Turn settle → next input accepted | **0 ms** (coalesce one queued turn) | 100 ms dropped | lock replacement (§2.2) |
| Narration page-follow highlight | same frame the target page reports rendered | fixed 350 ms | relocate-driven highlight (§2.6, TTS lane) |
| Chrome reveal (header) | 150–200 ms, opacity+transform only | 300 ms `transition-[opacity,margin-top]` (`HeaderBar.tsx:209`) | drop margin-top from the transition (layout property); animate opacity + translateY |
| Desk sheet open | 240 ms current — acceptable, keep | 240 ms | — |
| Streaming follow scroll | instant per frame (current) — keep | — | — |

E-ink: all of the above collapse to instant swaps under `[data-eink='true']`
(existing convention; keep enforcing it in every new rule).

---

## 7. Measurement plan (before/after every wave)

1. **Interaction latency (INP-style), in the real Tauri release build** —
   dev-mode React inflates everything 2–5×.
   - Add a temporary `PerformanceObserver({type:'event', durationThreshold:16})`
     + `longtask` observer behind a dev flag (`?perfhud=1`), logging
     attribution to console. This is the cheapest honest INP proxy in a
     webview; report p75 tap latency for: turn tap, pause click, notebook
     open, desk composer keystroke during streaming.
   - Target: turn-tap p75 ≤ 100 ms to first paint of motion; pause ≤ 50 ms;
     zero long tasks (>50 ms) during a 60 s listening idle.
2. **Turn pipeline timing**: `performance.mark('turn:input')` in
   `handleClick` → `performance.mark('turn:firstFrame')` in paginator
   `#scrollTo`, and measure with `performance.measure`. Run 20 taps, report
   median/p95. Verifies §2.1/2.2/2.7 independently of animation taste.
3. **React Profiler** (DevTools, "record why each component rendered"):
   - Scenario A: 60 s of narration playback, no input. Expected after §2.5:
     HeaderBar/FooterBar render count ≈ 0 (today: ~1/sentence + 1 Hz poll).
   - Scenario B: 10 page turns. Look for chrome re-renders per relocate and
     the ProfAnnotations burst (§2.8).
   - Scenario C: 5 s desk drag; Scenario D: 10 s professor stream (§2.11/12).
4. **Long-task attribution during page turns**: Performance panel, 6× CPU
   throttle, single tap. Confirm the settle-time burst (annotation redraw,
   highlight scan) doesn't overlap the next input.
5. **Regression gate**: keep the numbers in this file; each fix PR quotes
   before/after p75 for its scenario. No fix merges on vibes.

---

## 8. First-wave ownership plan (conflict-free with the TTS writers)

The TTS writers currently hold (uncommitted changes, 2026-12-08):
`services/narration/{controller,player,settings}.ts`,
`services/tts/providers/fishAudio.ts`,
`app/reader/hooks/{useNarration,useTTSControl,useTextSelector}.ts`,
`components/apothecary/NarrationControls.tsx`,
`components/settings/NarrationPanel.tsx`,
`src-tauri/resources/tts/qwen_server.py`, `src-tauri/src/voice_server.rs`.
**Nobody else edits these this wave.** Hand-offs into that lane: §2.6
(highlight scan + 350 ms timer), §4 residuals (poll `force()` when idle,
Kokoro/Qwen voice hot-swap, §2.13 dead-sheet decision).

**Writer A — input latency & page turn** (owns `packages/foliate-js/*` +
input utils exclusively):
- §2.1 double-click wait (`iframeEventHandlers.ts`, `services/constants.ts`)
- §2.2 turn lock coalescing (`paginator.js:3778-3800`)
- §2.3 turn durations + bg-sync loop (`paginator.js`)
- §2.7 window-position cache (`usePagination.ts`)
- §2.9 render throttle half (`fixed-layout.js` — coalesce ResizeObserver
  renders to one per frame) in coordination with Writer B's drag change

**Writer B — chrome rendering & visual subtraction**:
- §2.4 `:active` press states (`chrome.css`, `narration.css` — CSS file only,
  not the TSX the TTS writers hold; if a rule needs the TSX, leave a note)
- §2.5(b) selector subscriptions (`HeaderBar.tsx`, `FooterBar.tsx`,
  `DesktopFooterBar.tsx`); §2.5(a) is in `useTTSControl.ts` → **hand-off
  note to TTS writers**, do not edit
- §2.8 ProfAnnotations idle-scheduled redraw + flicker removal
- §2.9 Notebook drag: imperative width + commit-on-release (`Notebook.tsx`)
- §2.10 scrubber commit-on-release (`DesktopFooterBar.tsx`, `FooterBar.tsx`)
- §5 visual subtraction pass (`globals.css` utilities, `shadow-lg`→
  `chrome-lift`, backdrop-blur removal) — after A's turn work lands, one
  batched screenshot round (desktop light/dark/e-ink) per the skill's
  bounded-verification rule

**Writer C — Desk/notebook surfaces** (only if a third lane exists):
- §2.11 imperative drag transform (`DeskCanvas.tsx`)
- §2.12 rAF token flush (`useDeskStreaming.ts`, `blockBody.tsx`)
- §2.13 dead player-UI removal **only after** TTS writers sign off

Sequencing: A first (biggest felt win, isolated in foliate-js), B in
parallel (no file overlap), C opportunistic. §7 scenarios A/B gate A+B
merges.

---

## 9. Residual risks

- The 250 ms double-click removal changes a shipped gesture (annotator
  double-click). Mitigation: optimistic-turn variant preserves both; needs a
  dogfood pass on selection-heavy books.
- Shortening turn animations will surface any code that implicitly depended
  on the 300 ms window (the narration 350 ms highlight timer is one such
  coupling — another reason §2.6 should land with it).
- `setViewSettings`-per-mark removal (hand-off) changes crash-resume
  granularity for `ttsLocation`; flush-on-pause + autosave cadence keeps
  worst-case loss to one sentence.
- All millisecond figures are code-derived budgets, not yet instrumented
  measurements; §7 exists to keep this honest. Nothing here was measured on
  e-ink hardware.
