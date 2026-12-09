# LearnHarness Plugin Contract Scout — Palimpsest Course

Research-only report over `learnharness-src` (upstream HEAD `f3622a8`). No host application
code was modified. All claims cite `file:line` in that checkout. Unknowns are marked
**UNKNOWN** rather than guessed.

Host app: **LearnHarness** (Next.js + Electron). Plugin API: **API v1** (manifest
`apiVersion: 1`; `docs/plugin-authoring.md:3-11`).

---

## 1. Minimal external plugin directory / package layout

The writable installation layout for a Community plugin is fixed (`docs/plugin-authoring.md:114-127`):

```
<learning data>/plugins/<plugin-id>/
  package.json       # optional authoring configuration
  src/               # optional source; never a runtime fallback
  dist/              # REQUIRED fixed runtime root
    manifest.json    # required
    main.js          # optional browser ES module (frontend entry)
    backend.cjs      # optional Node CommonJS module (backend entry)
    styles.css       # optional; requires a frontend main entry
    assets/          # public distributable assets/modules
  data/              # persistent sibling; never distribute or serve it
```

- At least one of `main` or `backend` is required (`docs/plugin-authoring.md:130-131`).
- Build **directly into the project's `dist/`**, not `dist/<id>/`; bundle JS deps; leave
  Node built-ins external in the backend; the host never runs npm (`docs/plugin-authoring.md:133-135`).
- Smallest working plugin: `examples/plugins/hello-plugin/` — only `dist/main.js` +
  `dist/manifest.json` + README, no build step. Its manifest and `activate()` are the
  canonical minimal examples (`examples/plugins/hello-plugin/dist/manifest.json`,
  `examples/plugins/hello-plugin/dist/main.js`).
- Folder name must equal manifest `id` (`docs/plugin-authoring.md:48-50`).
- Plugin code location: `ctx.directory`; writable records: `ctx.dataDirectory`
  (`docs/plugin-authoring.md:153`).
- `data/agents/`, `data/tasks/`, `data/usage.jsonl` are reserved for host services
  (`docs/plugin-authoring.md:139`).

## 2. Manifest fields and required IDs

Exact type: `docs/plugin-api/plugins.md` "PluginManifest":

```ts
interface PluginManifest {
  apiVersion: 1;          // required, literal 1
  id: string;             // required, lowercase-hyphen, matches folder name
  name: string;           // required
  version: string;        // required, numeric x.y.z
  minAppVersion: string;  // required, numeric x.y.z
  description?: string;
  author?: string;
  main?: string;          // root-of-dist .js filename
  backend?: string;       // root-of-dist .cjs filename
  styles?: string;        // root-of-dist .css filename; requires main
}
```

- ID grammar and validation: `/^[a-z0-9]+(?:-[a-z0-9]+)*$/` enforced by
  `scripts/install-plugin-local.mjs` (manifest check section).
- Entry filenames name files at the root of `dist/` with required extensions
  (`docs/plugin-authoring.md:131`).
- Validation rules (authoring guide `docs/plugin-authoring.md:129-131`; installer
  `scripts/install-plugin-local.mjs`): version/minAppVersion must match
  `^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$`; `main` ends `.js`, `backend` ends `.cjs`,
  `styles` ends `.css`; at least one of main/backend; styles requires main.
- Reserved IDs: `flashcards`, `coding-questions`, `drawing-pad`, `rich-code-blocks`
  (`docs/plugin-authoring.md:154-158`). A Community fork must use **its own manifest ID
  and matching folder name**, and also rename contribution/type IDs, native tool names
  and code-fence names (`docs/plugin-examples.md:60-68`).
- View/action IDs: 1–128 chars of ASCII letters/digits/`._-`, starting with a letter or
  digit (`docs/plugin-authoring.md:249-251`).
- Question/problem type IDs: `[A-Za-z0-9_-]`, 1–128 chars
  (`docs/plugin-question-contract.md:38-39`; `docs/plugin-problem-contract.md:40-47`).
- Native tool names: 1–64 provider-safe letters/digits/underscores/hyphens, starting
  with a letter or underscore (`docs/plugin-authoring.md:556-558`).

## 3. How to add a full-screen view

`ctx.registerView({ id, name, mount })` in **frontend** `activate(ctx)`; the host owns
the top bar/title/overflow/settings gear, the view body mounts in a bounded full-width
viewport below the top bar (`docs/plugin-authoring.md:230-267`). `PluginView` type:
`docs/plugin-api/plugins.md:2047-2051` — only `id`, `name`, `mount(container, signal)`.

Minimal pattern (verbatim from `examples/plugins/hello-plugin/dist/main.js`):

```js
export function activate(context) {
  context.registerView({
    id: "hello",
    name: "Hello plugin",
    mount(container, signal) {
      const heading = document.createElement("h1");
      heading.textContent = "Hello from an external plugin";
      container.append(heading);
      return () => container.replaceChildren();
    },
  });
  context.registerAction({ id: "open", name: "Open hello view",
    run: () => context.app.openView("hello") });
  context.placeAction({ id: "sidebar-open", actionId: "open", location: "sidebar" });
}
```

- Registration alone creates **no navigation chrome**; you must `registerAction` +
  `placeAction` (sidebar / graph / top-bar with `sessions: ["teaching","practice"]`)
  (`docs/plugin-authoring.md:283-291`).
- `ctx.app.openView(id)` / `ctx.app.openSettings()` target this plugin
  (`docs/plugin-authoring.md:262-264`).
- Pass the per-mount `signal` to widgets; return/registered cleanup runs on unmount/disable
  (`docs/plugin-authoring.md:254-257`).
- Alternative full-body overlay: `ctx.ui.openSurface` covers only the page body
  (`docs/plugin-session-extension-contract.md:212-265`).

## 4. Registering/asking questions and receiving submissions

Two distinct native lifecycles (teaching questions vs practice problems) — they are NOT
interchangeable (`docs/plugin-authoring.md:575-586`).

### Teaching questions

- **Backend**: `ctx.registerQuestionType(definition)` with `id`, `label`,
  `contractVersion` (positive int), `showThinking`, TypeBox `questionSchema`/`answerSchema`,
  at least one of `probe`/`teach` posing tools (`{toolName, description}`), optional
  `validateQuestion`/`validateAnswer` (sync only), optional `gradeAnswer`
  (`docs/plugin-question-contract.md:21-64`). The host builds native posing tools; the
  model poses; only a **ledger-attested host pose** creates pending authority
  (`docs/plugin-question-contract.md:79-105`).
- **Frontend**: `ctx.registerQuestionRenderer({ id, supportedContractVersions,
  mountQuestion?, mountAnswerEditor, mountAnswered? })`; the editor receives controlled
  `answer` + `onChange({status:"empty"|"unready"|"ready", value})` and must return a handle
  with `update({answer,active})`, `focus()`, `dispose()`
  (`docs/plugin-question-contract.md:182-210`).
- **Receiving the answer**: the host latches the attempt, validates, optionally grades
  (grade runs after validation, before save), saves a native result with envelope
  `kind: "plugin-question"`, `questionId`, `pluginId`, `typeId`, `contractVersion`,
  `answer`, optional `thinking`/`readingThinking`/`grading`, then continues the teacher
  turn (`docs/plugin-question-contract.md:137-178`). The plugin does not submit; it
  publishes a ready editor value and the host submits.
- Reading learner answers historically: backend `ctx.learning.listSessions()/getSession(id)`
  or `readGraphFile("sessions.jsonl")` (`docs/plugin-authoring.md:523-529`;
  `src/core/plugins.ts:57-71`).

### Practice problems

- **Backend**: `ctx.registerProblemType({ id, label, contractVersion, tool: {toolName,
  description}, problemSchema, submissionSchema, validateProblem?, validateSubmission?,
  processSubmission? })` (`docs/plugin-problem-contract.md:34-77`).
- **Frontend**: `ctx.registerProblemRenderer({ id, supportedContractVersions,
  mountSubmissionEditor, mountSubmitted? })`; editor above the native "Your thinking"
  dock, one Submit button, same controlled-state handle vocabulary
  (`docs/plugin-problem-contract.md:116-157`).
- Each submission: validate → optional `processSubmission` (returns finite-JSON
  observations) → save one learner marker → one practice continuation. Only the native
  `conclude` tool closes the problem (`docs/plugin-problem-contract.md:9-32`).

### Intercepting/transforming any learner submission

Frontend `ctx.registerSubmissionInterceptor({ id, priority?, hasPendingInput?,
intercept(input, context) })` — ordered per attempt, can transform channels or attach
native images, `null` cancels, failures fail closed; `onAccepted` callback fires at
acknowledged API acceptance (`docs/plugin-session-extension-contract.md:75-139`).

## 5. Accessing imported Markdown / documents

Two routes, both read-only from host data:

1. **Upload conversion (frontend only)**: `ctx.documents.toMarkdown(file, {signal}?) →
   {name, markdown, notices}` — takes a browser `File`; `%PDF-` signature or `.pdf`
   suffix selects the deterministic PDF engine (no OCR); everything else strict UTF-8.
   No persistence, no picker API, no backend documents member
   (`docs/plugin-authoring.md:492-515`; `docs/plugin-api/plugins.md:975-1013`).
   Use a native `<input type=file>` + this helper. Example usage:
   `plugins/flashcards/src/main.js` (reading route 1, `docs/plugin-examples.md:127-131`).
2. **Saved imported sources (backend)**: `ctx.learning.readGraphFile(name)` with the
   host-interpreted ledger map — `"sources.json"` is a `NotesSource[]` record array
   (imported Markdown documents live in the knowledge graph as sources);
   also `nodes.jsonl`, `chains.jsonl`, `sessions.jsonl`, `coverage.jsonl`,
   `positions.json`, `render-settings.json`, `format.json`
   (`src/core/plugins.ts:57-71`; `docs/plugin-authoring.md:523-529`;
   `docs/plugin-api/plugins.md` `PluginLearningData.readGraphFile`). Graph projection:
   `ctx.learning.graph()`; `ctx.learning.directory` is the learning-data path.
   Read-only; write derived data only to plugin storage.

**UNKNOWN**: whether `NotesSource` records expose the raw Markdown body inline or only
metadata + path — the contract shows the type name and "sources are a record array"
(`docs/plugin-authoring.md:528-529`) but the `NotesSource` field list was not fully
dumbed down in the docs read; confirm against `src/core/plugins.ts` / SDK before coding.

## 6. Settings / global learning preferences

- **Plugin settings are 100% plugin-owned.** The host does not load/save them
  (`docs/plugin-authoring.md:489-490`). Pattern: `registerSettings({rows})` (controlled
  rows: toggle/text/dropdown/number/slider with `key,label,value,onChange`, optional
  `validate`) or `registerSettings((container, signal) => …)` custom mount; persist via
  your own backend `ctx.handle` + `ctx.dataDirectory` files (see
  `plugins/drawing-pad/src/settings.ts`, `plugins/rich-code-blocks/src/main.ts:13-59`
  for the get-settings/settings-changed event resync pattern).
- **Global learning preferences**: there is **no general-purpose host settings read API**
  for plugins (nothing in `src/core/plugins.ts`; deliberate-limits list
  `docs/plugin-authoring.md:709-712`). What is observable:
  - Global **model preferences** indirectly via backend `ctx.inference.catalog() →
    ModelCatalogResponse { models, defaults, rolePins, slots, providers }`
    (`docs/plugin-api/plugins.md:1261-1284`; `docs/plugin-api/contracts-models.md:241-257`;
    `docs/plugin-api/settings.md` `MODEL_SLOTS` = strong/cheap/vision).
  - The worker concurrency preference `agent.workerRequestConcurrency` (default 8) is
    host-owned; plugins merely share its effects (`docs/plugin-authoring.md:680-686`).
- Backend `ctx.handle(name, handler)` + frontend `ctx.call(name, input)` is the plugin's
  own JSON bridge (`docs/plugin-authoring.md:519-521`).

## 7. Running a plugin from an external repo (no fork / no upstream patch)

Primary workflow — **clone into the app's plugins directory** (`docs/plugin-authoring.md:34-52`):

1. Find the plugins directory: desktop **Settings → Community plugins** → folder button
   (`<learning data>/plugins/`); Electron sets `LH_DATA_DIR` to
   `~/Library/Application Support/LearnHarness/data/` on macOS
   (`docs/plugin-architecture.md:135-137`).
2. `git clone <repo> "<plugins-dir>/<plugin-id>"` (folder name = manifest id).
3. `npm ci && npm run build` inside it (build writes to its own `dist/`).
4. Refresh the list in Settings, enable the plugin. Exit Restricted mode first
   (community execution requires the persisted global opt-in; `docs/plugin-architecture.md:55-60`).

External-repo workflow — keep the repo anywhere and install built output
(`docs/plugin-authoring.md:188-228`):

1. Copy `scripts/install-plugin-local.mjs` (portable, Node built-ins only) into your repo
   as `scripts/install-plugin-local.mjs`.
2. Add `"install:local": "npm run build && node scripts/install-plugin-local.mjs"`.
3. Run `npm run install:local -- "<plugins-directory>"`. It validates the manifest,
   refuses symlinks/`data`/`node_modules`/`.git`/credential files, stages a complete
   `dist/` replacement with rollback, and preserves sibling `data/` and enablement.
   It does not enable or restart the app (`scripts/install-plugin-local.mjs` header;
   `docs/plugin-authoring.md:218-228`).

TypeScript type-checking outside a checkout: copy the extracted authoring skill's
`types/` into `.sdk/`, use `"learnharness-plugin-api": "file:./.sdk"`, `import type` only
(`docs/plugin-authoring.md:95-105`; `docs/plugin-examples.md:108-122`). The SDK is
**type-only**; never a runtime import (`docs/plugin-api/README.md:12-13`).

## 8. How upstream updates affect the plugin

- Community plugins are **loaded from your data folder, not from the app bundle**;
  app updates do not touch `<learning data>/plugins/<id>/` or its `data/`
  (`docs/plugin-architecture.md:106-122`). Per-plugin enable choices live in
  `plugins-state.json` and survive app updates (`docs/plugin-architecture.md:60-62`).
- **No automatic community updater** exists (`docs/plugin-authoring.md:709-711`); updates
  are manual rebuild + reinstall (preserve `data/`), or catalog install of a new release.
- **No hot replacement**: Refresh discovers packages; already-loaded code requires a
  LearnHarness restart (`docs/plugin-authoring.md:44-45,186`).
- Compatibility gates: manifest `apiVersion` must be 1; `minAppVersion` must be ≤ the
  running app; the host validates identity/paths/compatibility before executing, and
  malformed/incompatible packages are reported without evaluation
  (`docs/plugin-architecture.md:50-53`; `docs/plugin-authoring.md:129-131`). API v1 can
  **gain capabilities** without changing the API number, so set `minAppVersion` to a
  version that supplies every capability you use (`docs/plugin-authoring.md:8-11`).
- Reserved core IDs are rejected for community packages even if the core package is
  broken/missing; conflicting community folders are skipped with a diagnostic
  (`docs/plugin-architecture.md:113-119`; `docs/plugin-authoring.md:154-158`).
- Core plugins (the four reserved IDs) update **with the app** and live in app
  `core-plugins/<id>/`; existing explicit enable/disable choices survive updates
  (`docs/plugin-authoring.md:149-158`).
- Native tool/fence name collisions with core are never overwritten; a bad package's
  contribution is omitted for that turn with a warning (`docs/plugin-architecture.md:213-219`).
- Upstream API drift risk: SDK types come from the matching build; typecheck against the
  SDK matching your target app version, and prefer capability checks at runtime where
  documented (UI Showcase does this; `plugins/ui-showcase/src/main.ts`).

## 9. Test harness and the cheapest host-level integration test

Test infrastructure inventory:

- **Host repo root**: `npm test` → `NODE_ENV=test tsx --test tests/*.test.ts tests/*.test.tsx`
  (node:test + linkedom + react-dom/server; e.g. `tests/plugin-worker-header.test.tsx`).
  Root scripts also include `typecheck` (`tsc --noEmit`) and `lint`
  (`package.json` scripts). These are host-maintainer tests and require a checkout.
- **Host smoke scripts** (maintainer-side, under `scripts/`):
  `smoke-plugin-runtime.mjs` (off-network external-plugin proof: builds a fixture
  `native-smoke` package in a temp home with a **loopback provider** and exercises
  backend handles, question poses, session extensions), `smoke-plugin-browser.mjs`,
  `smoke-server.mjs` (`docs/plugin-architecture.md:305-353`;
  `scripts/smoke-plugin-runtime.mjs:1-60`).
- **Per-plugin tests**: each official project has its own scripts — e.g. Coding questions:
  `typecheck`, `test` (`tsx --test tests/*.test.ts`), `test:browser`, `test:native`
  (`plugins/coding-questions/package.json`); Flashcards: `node --test tests/*.test.cjs`
  plus `test:native` (`plugins/flashcards/package.json`). Mocked host-context fixtures:
  `examples/plugins/example-ui.test.js` (linkedom + a hand-rolled `ctx` recording
  registrations — the cheapest plugin-side pattern) and `plugins/ui-showcase/tests/fixture.ts`
  vs `tests/native.mjs`.
- **Native harnesses** (Flashcards/Coding questions `test:native`) need a matching
  standalone host, Chrome, Electron Node — explicitly *not* portable
  (`docs/plugin-examples.md:296-303`).

**Cheapest host-level integration test** (recommended for palimpsest-course):
`examples/plugins/example-ui.test.js` pattern — a Node `node:test` file that imports the
built `dist/main.js`, supplies a mock `ctx` (recording `registerView/registerAction/
placeAction/registerSettings/…`), mounts the view into linkedom, and asserts
registration and mount behavior. Zero Electron, zero provider, zero checkout of the host
needed; runs in the plugin repo with `node --test` and `linkedom` as the only dev deps.
Next rung up: install into a **disposable dev profile** (`LH_DATA_DIR` pointed at a temp
dir; repository dev defaults to `data/` — `docs/plugin-architecture.md:136-137`) with a
**loopback provider** and exercise enable/refresh/restart per `docs/plugin-authoring.md:695-707`.
The host's own `smoke-plugin-runtime.mjs` shows exactly how the maintainers fake a
provider without credentials.

## 10. Icons / assets / catalog metadata

- **No manifest icon field** — `PluginManifest` has only the fields in §2
  (`docs/plugin-api/plugins.md` PluginManifest). View registration has no icon either
  (`PluginView`: id/name/mount only, `docs/plugin-api/plugins.md:2047-2051`).
- Action icons are **trusted inline SVG markup** passed as `icon` to `registerAction`
  (`docs/plugin-authoring.md:400-406`). Hello plugin and teaching extension use none.
- Static assets go in `dist/assets/`; only declared entries + `assets/` are publicly
  served, never backend code or `data/` (`docs/plugin-architecture.md:163-165`;
  `docs/plugin-authoring.md:122-127`). Rich code blocks demonstrates bundled local
  assets (`docs/plugin-examples.md:225-235`).
- **Community catalog metadata is website-owned**, not manifest-owned: browse reads
  `https://learnharness.ai/community-plugins.json` (schema v1); listings pin GitHub
  release ZIPs verified by SHA-256, with manifest ID/version/minAppVersion/apiVersion
  matching the listing; optional `readme: {commit, path}` (40-char SHA, repo-relative
  README ≤128 KiB) (`docs/plugin-architecture.md:138-166`). Listing requires a verified
  package and does not enable the plugin. A catalog listing is optional — manual install
  (`docs/plugin-authoring.md:176-186`) needs no catalog entry at all.
- Provenance (`PluginInfo.origin`, `repository`) is host-owned, "never read from a
  plugin manifest" (`src/core/plugins.ts:45-52`).

## 11. What MUST be in the host tree vs can stay external

| MUST live in host-accessible location | Can stay fully external |
| --- | --- |
| Built `dist/` at `<learning data>/plugins/<id>/dist/` (installed by clone-into-dir, `install:local`, or manual copy) | Your git repo, source, `package.json`, lockfile, build scripts |
| `data/` (created/managed under the plugin's data dir; reserved subpaths `agents/`, `tasks/`, `usage.jsonl` are host-owned) | TS type-only SDK copy (`.sdk/`) |
| Enable/opt-in state (`plugins-state.json`, Restricted mode) — host-owned | Unit/integration tests, fixtures |
| Nothing in the app source tree — **no fork/patch of upstream is ever required**; there is no "development registration" path into the repo (`docs/plugin-authoring.md:146`) | Catalog listing (optional; only needed for Browse distribution) |

Repository `plugins/` is for upstream's own authoring only; external repos must not be
placed there — `build-server.mjs` removes the standalone `plugins/` tree from production
builds (`docs/plugin-architecture.md:106-122,160-166`).

---

## 12. Implementation checklist — new repo `palimpsest-course`

Repo: `/Users/krishsheladiya/Documents/kimi/workspace/palimpsest-course`

1. [ ] `mkdir palimpsest-course && cd palimpsest-course && git init`.
2. [ ] Choose ID: `palimpsest-course` (lowercase-hyphen; not one of the four reserved
       core IDs; folder name must match).
3. [ ] Author `dist/manifest.json`: `{ "apiVersion": 1, "id": "palimpsest-course",
       "name": "Palimpsest Course", "version": "0.1.0", "minAppVersion": "<lowest app
       version you test against, x.y.z>", "main": "main.js", "backend": "backend.cjs" }`.
       Start with `main` only if no backend needed yet; keep both if you want
       `ctx.learning` reads (backend-only APIs).
4. [ ] Author `src/main.js` exporting `activate(ctx)`: register one view
       (`id: "course"`), one action + sidebar/top-bar placement, `registerSettings`
       (even a no-settings paragraph — every enabled plugin gets a Settings page).
5. [ ] (If questions) backend `src/backend.cjs` `activate(ctx)`:
       `ctx.registerQuestionType({ id: "course-check", label, contractVersion: 1,
       showThinking: true, questionSchema, answerSchema, teach: {toolName,
       description} })` with TypeBox schemas; frontend
       `ctx.registerQuestionRenderer({ id: "course-check", supportedContractVersions: [1],
       mountAnswerEditor })` returning `{update, focus, dispose}`.
6. [ ] No runtime imports from `learnharness-plugin-api` or host modules — type-only
       imports. No top-level side effects in `activate` modules.
7. [ ] Add `scripts/install-plugin-local.mjs` (copy from upstream
       `scripts/install-plugin-local.mjs`) and package script
       `"install:local": "node scripts/install-plugin-local.mjs"`.
8. [ ] `npm run install:local -- "<plugins-directory>"` (desktop: Settings → Community
       plugins → folder button to reveal it). Exit Restricted mode, Refresh, Enable.
9. [ ] Restart LearnHarness after changing already-loaded code; Refresh only for
       first discovery.
10. [ ] Persist any plugin state under `ctx.dataDirectory` via `ctx.handle` ops +
        atomic writes; never write core learning files.
11. [ ] Read imported documents via frontend `ctx.documents.toMarkdown(file)` and/or
        backend `ctx.learning.readGraphFile("sources.json")`; resolve the
        **UNKNOWN** in §5 (raw body vs metadata) before relying on source content.
12. [ ] Version bumps: replace only `dist/` on update; never touch `data/`.

## 13. Minimal smoke test (loads + answers one host-native question)

Two-tier smoke, cheapest first:

**Tier A — offline unit smoke (in the plugin repo, no host):**

File `tests/smoke.test.mjs` (pattern from `examples/plugins/example-ui.test.js:1-40`):

```js
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseHTML } from "linkedom";
import { activate } from "../dist/main.js";

test("palimpsest-course activates, registers view/action/settings", () => {
  const regs = { views: [], actions: [], placements: [], settings: [] };
  const ctx = {
    registerView: (v) => regs.views.push(v),
    registerAction: (a) => regs.actions.push(a),
    placeAction: (p) => regs.placements.push(p),
    registerSettings: (s) => regs.settings.push(s),
    ui: {}, app: { openView() {}, openSettings() {} },
  };
  const cleanup = activate(ctx);
  assert.equal(regs.views.length, 1);
  assert.ok(regs.actions.length >= 1 && regs.placements.length >= 1);
  assert.ok(regs.settings.length >= 1);
  // Mount the view body into a fake DOM.
  const { document } = parseHTML("<html><body></body></html>");
  const container = document.createElement("div");
  const viewCleanup = regs.views[0].mount(container, new AbortController().signal);
  assert.ok(container.textContent.length > 0);
  if (typeof viewCleanup === "function") viewCleanup();
  if (typeof cleanup === "function") cleanup();
});
```

**Tier B — host-level smoke proving one host-native question answer (disposable
profile + loopback provider; pattern from `scripts/smoke-plugin-runtime.mjs:1-60`):**

1. Start LearnHarness dev against a **throwaway** data dir containing
   `plugins/palimpsest-course/dist/` (installed via `install:local`) and a loopback
   OpenAI-compatible provider that serves `/v1/models` and holds `/v1/chat/completions`
   open until released (see `scripts/smoke-plugin-runtime.mjs` fixture server).
2. Enable the plugin, open a **teaching** session on that provider.
3. Prompt the teacher with the exact marker phrase your `teach` tool description
   advertises (the smoke fixture uses prompts like `QUESTION_SMOKE_PREDICT`; adapt).
4. Assert: a pending plugin question renders (your `mountAnswerEditor` mounted),
   publish `{status:"ready", value}` from the editor, submit via the native Submit.
5. Assert host-side: backend `ctx.learning.getSession(chatId)` (or a `ctx.handle`
   probe op you add, e.g. `question-saved`) shows the saved envelope
   `kind:"plugin-question"`, `pluginId:"palimpsest-course"`, `typeId:"course-check"`,
   and the exact `answer` you published; the teacher turn continued after save.
6. Tear down: disable the plugin (cleanup runs), confirm data preserved, delete the
   throwaway profile.

Pass criteria: plugin discovered → enabled → view mounts; one host-native question
posed by the teacher via your registered `teach` tool, answered through your editor,
saved by the host, and visible through `ctx.learning` — with zero upstream patches.
