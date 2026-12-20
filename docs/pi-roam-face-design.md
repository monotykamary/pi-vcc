# Design: a Pi Roam face for pi-vcc

Date: 2026-12-18. Status: draft, awaiting approval.

## Intent and why

pi-vcc compacts conversations algorithmically — no LLM calls, deterministic,
35–99% token reduction, history stays searchable. It is the compaction engine
of record for this setup, including for local llama.cpp models where an LLM
summarizer call is expensive or unreliable.

Pi Roam (plugins on `@earendil-works/p4`, worker on `@earendil-works/pi-durable`)
is becoming the primary harness. Its built-in compaction task (`pi.compaction`,
Durable spec §8.7) summarizes with an LLM call. Durable exposes the seam this
design uses: the `beforeCompact` hook runs after range selection and before
summarization; the first decision wins; returning `{ kind: "summary", summary }`
places that summary instead of calling the model; `{ kind: "decline" }` skips;
no decision falls through to the built-in summarizer
(pi-durable 1.10.0, `dist/harness/types.d.ts:1257`).

pi-vcc's core already consumes exactly what the hook provides: `messages` are
pi-ai `Message[]`, the same type `compile()` takes. This design adds a second
host face — a Pi Roam plugin — to the existing pi-coding-agent extension, from one
package, so the engine keeps a single source of truth. Upstream intent: offer
the face back to pi-vcc (issue monotykamary/pi-vcc#6 tracks the license
prerequisite).

## Goals

- A Pi Roam face: `beforeCompact` → `compile()` → summary, with guards.
- The core decoupled from the pi-coding-agent event shape behind a clean input
  contract; the pi face keeps its current behavior.
- Section continuity across repeated compactions (the previous summary folded
  in, not restarted).
- Tests on both hosts; `knip` and `tsc` clean.

## Non-goals

- Replacing Durable's compaction task: range selection, placement, the head
  pointer and the summary entry format stay Durable's.
- Porting `proactive-threshold`: "when to compact" is Durable's compaction
  policy (per-conversation settings, `HarnessSettings`).
- A context-usage meter for the model: it ships separately as
  `@e4779/pi-roam-context-control` (`~/projects/pi-etc`), installed beside this
  face. Splitting it out keeps the upstream offer compaction-only, and the meter
  has its own roadmap (red-zone warning, `prune_context`) that this face must not
  inherit.
- Porting `vcc_recall`: within a conversation, pre-compaction originals stay
  searchable via Pi Roam's context tools; cross-session recall is a separate
  piece of work (pi-recall).
- Porting codex-overflow handling, the pi-fabric deferral and
  `invisible-continue`: pi-coding-agent specifics with no Pi Roam counterpart.
- Changing the pi face's behavior, commands or settings.

## Anti-goals

- No fork of Durable or the plugin API; no patching Pi Roam internals.
- No LLM calls inside the engine — determinism is the point.
- No edits to the 823-line `src/hooks/before-compact.ts` glue when syncing with
  upstream (rebase rule below).

## Constraints

- License: the package and repo carry no LICENSE file; README claims MIT (the
  badge links `./LICENSE`, README.md:10). Issue monotykamary/pi-vcc#6 asks for
  the file. Work proceeds under the README's MIT claim; if upstream declines or
  changes terms, this design stops.
- The plugin API package (`@earendil-works/p4`) is not on npm yet. Development
  happens against an installed Pi Roam release (its p4 is 1.10.0); the plugin
  scaffold comes from `pi-roam plugin new`. Publishing
  is deferred: build from folder/git source (`pi-roam plugin install <source>`)
  and keep the fork's package name upstream's for rebase-ability; the scoped
  name decision (`@e4779/pi-vcc`, free) comes with the upstream offer. (My
  call; builder check asked whether publishing is in scope — it is not.)
- Pi Roam plugin rules: `@earendil-works/p4` peer + dev only, never a dependency;
  shipped as source, no build; scoped npm name before first publish
  (`@e4779/pi-vcc` is free); tests via
  `node --import @earendil-works/p4/v1/testing/register --test "test/*.test.ts"`.
- Message shapes: pi-vcc is typed against pi-ai ~1.5/1.6; Pi Roam carries
  pi-ai 1.10. Verified compatible: roles and content-part forms match; 1.10
  adds only optional fields the core ignores. Pin the upstream version at each
  sync and re-run the shape check.
- `beforeCompact` is "first decision wins": ordering against other plugins is
  install order; guards are mandatory (below).
- The hook runs inside the compaction task's commit; `compile()` is synchronous
  and measured at 30–470 ms on real sessions — inside budget.
- Naming: the plugin API package is `@earendil-works/p4` today and upstream is
  renaming it to Pi Roam — the product name is the stable one, so this design
  calls the new face the *Pi Roam face*. The package identity stays `pi-vcc`;
  the plugin's own names (its `pi-vcc.*` kinds) carry no platform name, and a
  package rename upstream changes imports in one place (the peer and the
  facet's imports).

## Approaches considered

1. **Standalone package importing pi-vcc as a dependency** (vendored copy or
   pinned `@monotykamary/pi-vcc`). Fastest to value (~1 day); no sync burden.
   Rejected: the engine's source of truth stays upstream's, the pi face and the
   Pi Roam face drift apart, and the license question is no clearer than in the fork.
2. **Fork with two faces from one package** (chosen). `src/core` + `src/extract`
   stay the engine; the pi face keeps its glue; a Pi Roam facet is added. One source
   of truth, a clean path upstream — pi-vcc already treats the compaction engine
   as pluggable (the pi-fabric deferral in `src/hooks/before-compact.ts`) — and
   the same core can serve a future pi-durable app. Cost: rebasing under
   upstream's frequent releases (every 1–3 weeks).
3. **Wait for upstream to add Pi Roam support.** Rejected: no signal it is
   coming (zero mentions of the plugin API, pi-durable or pi-roam in the
   source), and the fork is the
   vehicle to offer it.

Structure call (mine): **one package, two faces**, not an npm-workspaces split.
The repo has no workspaces today; adding them is structural churn upstream must
review, while `plugin.json` + `plugin.ts` + a `pi-roam/` facet folder is additive.
Dual peers (`@earendil-works/pi-coding-agent` and `@earendil-works/p4`, both
`*`) coexist: the plugin API does not re-export pi-coding-agent, and an
uninstalled peer is
inert. The monorepo alternative (core package + plugin package) stays open if
upstream prefers separate packages.

## The how, as decided

- **Core contract.** `compile(input: CompileInput): string` already takes
  `{ messages, previousSummary?, fileOps? }` — host-free. The Pi Roam adapter maps
  the hook payload onto it: `messages: [...compaction.messages]`. The pi glue
  keeps its own mapping. Decoupling means the core imports nothing from either
  host (verified: its closure's only external imports are type-only pi-ai
  `Message`).
- **previousSummary continuity.** The hook's `entries` are "the active entries
  the summary replaces, the head marker first" — the head marker is the previous
  summary. The adapter extracts it and passes it as `previousSummary` so
  sections merge instead of restarting. Fold only when the head marker probes as
  a pi-vcc summary (stable section markers); a foreign one — e.g. the built-in
  LLM summarizer's, which is what a fresh Pi Roam install produces first — is
  passed as `undefined` instead of folded into the sections. (My call; builder
  check raised it.) Exact extraction is builder work.
- **Guards.** Fewer than ~3 live messages, or an empty/short summary → return
  `{ kind: "decline" }` so Durable's summarizer runs instead of placing nothing.
  Also decline when `compaction.instructions` is set: the deterministic engine
  cannot honor arbitrary user instructions and Durable's summarizer can; dropping
  user-given compaction instructions silently is worse than the rare LLM call.
  (My call; the pi glue checks `customInstructions` only against its own
  sentinels and drops arbitrary ones today, but the Pi Roam payload carries them and
  a fallback exists.)
- **Meter.** Request-only, never in the transcript: record usage in
  `afterResponse` (every terminal provider message carries it), render one line
  (`[context] X / Y tokens (Z%)`) for the next request. Seam choice
  (`beforeRequest` append vs prompt section) is builder work after the spike;
  the constraint is: no transcript writes, text stable between changes.
- **Switchability.** The Pi Roam face's tools follow the agent-tools kind pattern so
  a place can switch the meter off; the compaction hook itself is not a tool
  (always-installed extension).
- **Sync rule.** Touch `src/core`, `src/extract`, the new `pi-roam/` folder and thin
  adapters; never the pi glue files when rebasing. Pin each upstream version at
  sync and diff the core.

## Testing

- pi face: existing `bun test ./tests` + vitest regression must pass unchanged
  after the core decoupling (pure refactor).
- Pi Roam face: hook test with a synthetic compaction payload (summary placed,
  decline on short input, previousSummary folded); meter test on `testHarness`
  sections; `pi-roam plugin check` clean.
- `test:host` (scripts/pi1-host.mjs) unchanged.

## Upstream plan

A reviewable series, offered to Tom with the split he prefers:

1. LICENSE (#6) — prerequisite, already asked.
2. Core decoupling — pure refactor, tests green, no behavior change.
3. Pi Roam face — additive folder + manifest.
4. Meter — if he wants it in scope.

## Left to the builder

- Exact `pi-roam/` layout once `pi-roam plugin new` scaffolds it (facet paths,
  manifest fields).
- previousSummary extraction from `entries`.
- Meter seam choice after the resolution spike (how Pi Roam loads plugin source
  and dependencies).
- Branch strategy of the fork against upstream `main`.
## Built (2026-12-20, branch `pi-roam-face`, release 202612200218)

What the build found that this design did not know:

- **The meter is not part of this face.** It ships as `@e4779/pi-roam-context-control`
  (`~/projects/pi-etc`), installed beside it. Goals and non-goals above were
  corrected accordingly; the plan's meter task is gone.
- **The root key is nested.** `chord.plugins` in the docs is shorthand: the field is
  `"chord": { "plugins": ["pi-roam"] }`. The flat key made the install refuse with
  "no plugin found".
- **A plugin folder needs a `README.md`.** `pi-roam plugin check` refuses the folder
  without one; the plan's file list did not have it.
- **The harness must be pointed at the repository root, not at `pi-roam/`.** With the
  plugin folder as the root, Chord refuses the build — `../src/core/summarize.ts` is
  "outside the plugin's root". The fork's root is what `chord.plugins` is read from,
  and that is what makes the engine inlinable. This design's central layout claim
  holds, but only when the root is the repository.
- **The engine's extensionless imports need a test-only resolve hook.** `src/core` is
  written for bun; Node's ESM loader needs the extension. Chord's esbuild resolves
  them, so production needs no hook.
- **`verbatimModuleSyntax` had to be turned off for the plugin's tsconfig.** p4's
  plugin options assume every file is ESM, but the engine sits under a root
  `package.json` with no `"type"`, so tsc read those files as CommonJS.
- **`testHarness` does not drive a compaction on this release.** `compact()` creates
  its task and returns; no `pi.compaction` entry is placed and the harness reports no
  error. The plan anticipated this and moved the proof: the decision is covered by
  unit tests, and placement end to end needs a live `/compact`.
- **Knip had to be told about the plugin folder**, then told to ignore it: p4 is not
  on npm, so declaring it at the root would break `bun install`.
