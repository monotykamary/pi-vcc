# Pi Roam Face for pi-vcc — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** give pi-vcc a second face — a Pi Roam plugin whose `beforeCompact` hook places pi-vcc's deterministic summary where Durable would call an LLM.

**Architecture:** one package, two faces. `src/core` + `src/extract` stay the engine and are already host-free — `compile(CompileInput)` imports no host, so the spec's "core decoupled behind a clean input contract" needs no refactor here, only the adapter that maps a payload onto it. A new plugin folder `pi-roam/`, listed in the repository root's `package.json` under `chord.plugins`, contributes one harness extension on the session worker: a compaction hook (payload → `compile()` → decision). The context meter is not part of this face — it already ships separately as `@e4779/pi-roam-context-control` (`~/projects/pi-etc`), installed beside it. The pi-coding-agent face, its glue and its settings are not touched.

**Tech Stack:** TypeScript shipped as source (no build); `@earendil-works/p4` 1.10.0 (peer + dev only) over pi-durable 1.10.0 and pi-ai 1.10; existing face: pi-coding-agent 1.5.0, bun test + vitest, tsc, knip.

**Spec:** `docs/pi-roam-face-design.md`

## Global Constraints

- `@earendil-works/p4` is a peer and a dev dependency of the plugin, never a `dependency`. No other host package (`@earendil-works/pi-ai`, `pi-durable`, `pi-chord`, `pi-coding-agent`, `pi-agent-core`) is imported by plugin code — everything it needs comes from `@earendil-works/p4/v1/worker`, which re-exports pi-durable and pi-ai.
- The plugin ships as source: no build step, `"type": "module"`.
- No LLM calls in the engine or the face. Determinism is the point.
- Never edit `index.ts`, `src/hooks/before-compact.ts`, `src/hooks/proactive-threshold.ts`, `src/commands/*`, `src/tools/recall.ts` or `src/core/settings.ts`. The pi face's behavior, commands and settings do not change.
- `src/core` and `src/extract` may change only where a task says so, and only as a pure refactor with the existing suites green.
- Versions pinned for this work: p4 1.10.0, pi-durable 1.10.0, pi-ai 1.10.0 — the installed release `202612200218`, which `~/.local/share/pi/install/current` points at. Its pi-durable carries an `## [Unreleased]` changelog entry, so test against the installed release, never against npm's 1.10.0. Commands below name `install/current`; run `readlink -f` on it once per session, and re-check message shapes at every upstream sync.
- The meter is out of this plan: `@e4779/pi-roam-context-control` already ships it and runs live on this Pi. This face stays compaction-only, so the offer upstream stays clean.
- Plugin tests run under `node --test`, never `bun test`: bun 1.4.5 has no `module.findPackageJSON`, which p4's `dist/` imports, so under bun nothing resolves and a `try { await import(...) } catch {}` guard prints a silent skip instead of failing (learned on the meter plugin, 2026-12-20). A harness suite that skips because p4 is absent must say so, and one that skips because p4 *failed to load* must fail.
- Publishing is out of scope: the package keeps upstream's name; the plugin is installed from the folder.
- `bun test ./tests`, `bun run test:regression`, `bun run typecheck` and `bun run lint:dead` stay green after every task.
- License: the package carries no LICENSE file (issue monotykamary/pi-vcc#6 asks for one). Work proceeds under the README's MIT claim; if upstream declines or changes terms, this branch stops.
- Work on branch `pi-roam-face` off `tom`; `tom` keeps tracking `upstream/tom` and stays clean. Push only when the person says so.
- `docs/pi-roam-face-design.md` stays untracked (the person asked for it uncommitted). Commit only the files a task names.

> **Corrected after the build (2026-12-20).** This plan says a guard returns
> `{ kind: "decline" }` "so Durable's summarizer runs instead". That is inverted: on
> the release this branch was built against, `decline` completes the compaction task
> with **no summary at all**, and only the absence of a decision falls through to the
> built-in summarizer (`pi-durable/dist/harness/compaction.js:83-101`). The branch
> implements the corrected rule — guards abstain (`undefined`). Read the code and
> `docs/pi-roam-face-design.md`'s "Built" section, not this paragraph.

## Review Focus

1. A compaction range with fewer than three live messages → `{ kind: "decline" }`, never an empty or one-line summary. → test in Task 2.
2. `compaction.instructions` set by the person → decline: the deterministic engine cannot honor arbitrary instructions and Durable's summarizer can. → test in Task 2.
3. The head marker written by Durable's built-in LLM summarizer (what a fresh install produces first) → passed to `compile()` as `undefined`, not folded into pi-vcc's sections. → test in Task 2.
4. A previous pi-vcc summary in the head marker → folded as `previousSummary` **and** removed from `messages`, so sections merge and the summary text is not doubled in the new summary. → test in Task 2.
5. A message shape `compile()` chokes on — an unknown role, or a message whose content cannot be read → nothing escapes the hook: it returns `{ kind: "decline" }`, so the compaction still happens through Durable's summarizer instead of failing the conversation. → test in Task 2.

---

## File Structure

```text
pi-vcc/                              the fork, branch pi-roam-face
  package.json                      MODIFY  add "chord.plugins": ["pi-roam"] — the only root change
  docs/pi-roam-face-design.md       the spec (untracked, stays untracked)
  src/**                            the engine and the pi face — untouched by this plan
  pi-roam/                          the plugin folder of this repository
    plugin.json                     NEW  manifest: name, version, title, description
    plugin.ts                       NEW  export const piVccPlugin = plugin("pi-vcc") — the maker of every name
    worker.ts                       NEW  the only facet: contributes the harness extensions
    adapter.ts                      NEW  pure: compaction payload → decision. Imports nothing from p4.
    package.json                    NEW  type module; p4 peer + dev; scripts check/test
    tsconfig.json                   NEW  extends @earendil-works/p4/tsconfig.plugin.json
    .gitignore                      NEW  node_modules/
    test/adapter.test.ts            NEW  the decision table, as data
    test/compaction.test.ts         NEW  the facet on a conversation: summary placed, declines decline
    node_modules/                   gitignored symlink to the installed release's @earendil-works (local dev only)
```

Why a folder and not the repository root: Chord builds each facet with esbuild and refuses a relative import that leaves the plugin's repository root (`chord/dist/node/plugins/build.js:641`), while facets are discovered at a plugin folder's top level or in its `src/` (`p4/dist/main.js`, `facetsIn`). A folder listed in the root's `chord.plugins` is a plugin whose repository is the fork, so `../src/core/summarize.ts` is inside the root and allowed — and the pi face keeps its own `package.json`, `tsconfig.json` and tests untouched.

---

### Task 1: The plugin folder loads on this Pi

**Files:**
- Create: `pi-roam/plugin.json`, `pi-roam/plugin.ts`, `pi-roam/worker.ts`, `pi-roam/package.json`, `pi-roam/tsconfig.json`, `pi-roam/.gitignore`
- Modify: `package.json` (add `"chord.plugins": ["pi-roam"]`)

**Interfaces:**
- Consumes: nothing.
- Produces: `piVccPlugin` (`pi-roam/plugin.ts`), the worker facet `pi-roam/worker.ts`, and the extension name `pi-vcc.compaction`. Task 2 replaces the stub body in `worker.ts` with `decideCompaction`.

- [ ] **Step 1: Branch**

```bash
git checkout -b pi-roam-face
```

Expected: on `pi-roam-face`, `git status` shows only `docs/pi-roam-face-design.md` as untracked.

- [ ] **Step 2: `pi-roam/package.json` and `pi-roam/tsconfig.json`**

`package.json`: `"name": "pi-vcc-pi-roam"`, `"type": "module"`, `"engines": { "node": ">=26.3.1" }`, `peerDependencies: { "@earendil-works/p4": "^1.10.0" }`, `peerDependenciesMeta` marking p4 optional (the shape `@e4779/pi-roam-context-control` uses — p4 is not on npm, so a declared devDependency makes `npm install` fail), and scripts `check` (`tsc -p . --noEmit`) and `test` (`node --disable-warning=ExperimentalWarning --import @earendil-works/p4/v1/testing/register --test "test/*.test.ts"`).
`tsconfig.json`: `{ "extends": "@earendil-works/p4/tsconfig.plugin.json", "include": ["*.ts", "test/*.ts"] }`.

- [ ] **Step 3: `pi-roam/.gitignore`** — one line, `node_modules/`.

- [ ] **Step 4: Resolve p4 for typechecking and tests**

p4 is not on npm, so npm cannot install it. Link the installed release's packages instead — local to this machine, gitignored, and replaced by a published p4 when there is one:

```bash
mkdir -p pi-roam/node_modules/@earendil-works
ln -s ~/.local/share/pi/install/current/node_modules/@earendil-works/* pi-roam/node_modules/@earendil-works/
```

Expected: `pi-roam/node_modules/@earendil-works/p4/package.json` reads `"version": "1.10.0"`, and `readlink -f ~/.local/share/pi/install/current` names `202612200218`.

- [ ] **Step 5: `pi-roam/plugin.json`**

```json
{
  "$schema": "https://pi.dev/schemas/pi-roam-plugin.schema.json",
  "name": "pi-vcc",
  "version": "0.1.0",
  "title": "pi-vcc compaction",
  "description": "Algorithmic compaction for Pi Roam sessions: a deterministic summary instead of an LLM call."
}
```

- [ ] **Step 6: `pi-roam/plugin.ts`**

```ts
import { plugin } from "@earendil-works/p4/v1";

export const piVccPlugin = plugin("pi-vcc");
```

- [ ] **Step 7: `pi-roam/worker.ts` — the stub face**

```ts
import { defineFacet } from "@earendil-works/p4/v1";
import { CompactionTask, defineExtension, hook } from "@earendil-works/p4/v1/worker";
import { HarnessPlugins } from "@earendil-works/p4/v1/worker/harness";
import { piVccPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
  self.contribute(HarnessPlugins, [
    defineExtension({
      name: piVccPlugin.id("compaction"),
      hooks: [
        hook(CompactionTask, {
          beforeCompact: () => ({ kind: "summary", summary: "PI-VCC-SPIKE" }),
        }),
      ],
    }),
  ]);
});
```

The stub answers every compaction with a fixed marker: it proves the folder loads, the facet is discovered and the hook's decision is placed, before any engine code is involved.

- [ ] **Step 8: List the plugin folder in the repository root**

Add `"chord.plugins": ["pi-roam"]` to the root `package.json`, next to the existing `"pi"` field. Change nothing else in that file.

- [ ] **Step 9: Check the plugin**

Run: `~/.local/share/pi/install/pi-roam/202612180431/bin/pi-roam plugin check pi-roam`
Expected: no errors. A warning about the repository root's `tsconfig.json` not extending p4's is accepted and stays: the root tsconfig belongs to the pi face (record it in the commit message).

- [ ] **Step 10: Install and apply**

`tools.pi__control__plugins__install({ source: "/home/e4779/projects/pi-vcc" })`, then `tools.pi__control__plugins__apply({})` if the install answers `rollout: { kind: "owed" }` or `restartNeeded`.
Expected: `kind: "installed"`, `plugins: ["pi-vcc"]`, no failed host in the rollout.

- [ ] **Step 11: Prove it loaded**

`tools.pi__control__plugins__list({})` — expected: a row `pi-vcc` with state `loaded`.

- [ ] **Step 12: Commit**

```bash
git add package.json pi-roam/plugin.json pi-roam/plugin.ts pi-roam/worker.ts pi-roam/package.json pi-roam/tsconfig.json pi-roam/.gitignore
git commit -m "feat(pi-roam): plugin folder contributing a stub compaction hook"
```

---

### Task 2: The decision, as a pure function

**Files:**
- Create: `pi-roam/adapter.ts`, `pi-roam/test/adapter.test.ts`

**Interfaces:**
- Consumes: `compile(input: CompileInput): string` and `CompileInput { messages, previousSummary?, fileOps? }` from `../src/core/summarize.ts`.
- Produces:
  - `PI_VCC_SUMMARY_PREFIX = "The conversation history before this point was compacted into the following summary:\n\n<summary>\n"` and `PI_VCC_SUMMARY_SUFFIX = "\n</summary>"` — copies of pi-durable's private constants (`pi-durable/dist/harness/compaction.js:12-13`), re-checked at every sync.
  - `type CompactibleMessage = { role: string; content: unknown }` (structural; pi-ai `Message` satisfies it).
  - `type CompactionPayload = { reason: string; entries: readonly { kind: string; model?: readonly CompactibleMessage[] }[]; messages: readonly CompactibleMessage[]; firstKept: string; instructions?: string }`.
  - `type CompactionDecision = { kind: "decline" } | { kind: "summary"; summary: string }`.
  - `isPiVccSummary(text: string): boolean` — true when the text carries a pi-vcc section marker.
  - `previousSummaryOf(entries: readonly { kind: string; model?: readonly CompactibleMessage[] }[]): string | undefined`.
  - `decideCompaction(payload: CompactionPayload): CompactionDecision`.
  Task 3's facet calls `decideCompaction` and returns its result untouched.

- [ ] **Step 1: Write the failing tests**

`pi-roam/test/adapter.test.ts`, one case per row of the table below, built from a fixture that makes `n` user/assistant messages and an optional head marker:

| case | input | expected |
| --- | --- | --- |
| instructions | `instructions: "keep it short"` | `{ kind: "decline" }` |
| too few messages | 2 messages, no instructions | `{ kind: "decline" }` |
| empty summary | messages that normalize to nothing (one empty user message) | `{ kind: "decline" }` |
| fresh session | 10 messages, no head marker | `{ kind: "summary" }`, summary contains `[Session Goal]` and the handoff preamble, and `previousSummaryUsed` is false (no section repeated) |
| foreign head marker | head entry `kind: "pi.compaction"` whose text is Durable's `## Goal` checkpoint | summary present, and the foreign text appears nowhere in it |
| pi-vcc head marker | head entry whose text is a previous `compile()` output with `[Session Goal]` / `- Modified: a.ts` | the new summary keeps `- Modified: a.ts` (folded) and contains the old summary text once, not twice |
| engine throws | two payloads: one message with the unknown role `"carrier"`, one whose `content` is a getter that throws | no exception escapes `decideCompaction`; the second returns `{ kind: "decline" }` |

Assertions on the fold case: `summary.includes("- Modified: a.ts")` is true and `summary.split("[Session Goal]").length === 2` (the marker appears once, in the section header).

- [ ] **Step 2: Run the tests and watch them fail**

Run: `cd pi-roam && npm test`
Expected: FAIL — `Cannot find module './adapter.ts'`.

- [ ] **Step 3: Implement `pi-roam/adapter.ts`**

`decideCompaction` in this order, each guard returning `{ kind: "decline" }`:
1. `payload.instructions !== undefined` — the engine cannot honor arbitrary instructions; Durable's summarizer can.
2. `payload.messages.length < 3` — the pi face declines at the same count (`src/hooks/before-compact.ts:309`).
3. `compile()` throws — an unknown role or an unreadable message must not fail the conversation: catch it and return `{ kind: "decline" }`, so Durable's summarizer runs instead.
4. the compiled summary is empty — `compile()` returns `""` when nothing survives `filterNoise`.

Then fold and compile:
- `const previous = previousSummaryOf(payload.entries)`;
- `const messages = previous === undefined ? payload.messages : dropLeadingSummary(payload.messages)`;
- `const summary = compile({ messages, previousSummary: previous })`; return `{ kind: "summary", summary }`. `compile()` is typed against pi-ai's `Message`, a host package the plugin may not import: cast the structural array once at that call, with a one-line why (pi-ai 1.10's roles and content-part forms are what `normalize()` reads).

`previousSummaryOf` takes the first entry whose `kind === "pi.compaction"`, reads its first model message's text, strips `PI_VCC_SUMMARY_PREFIX`/`PI_VCC_SUMMARY_SUFFIX`, and returns the text only when `isPiVccSummary` says so — a Durable checkpoint has none of pi-vcc's markers, so it is passed as `undefined` and Durable's own format is never mixed into pi-vcc's sections.
`isPiVccSummary` is true when the text contains `[Session Goal]` or `[Files And Changes]` (markers `src/core/summarize.ts` always emits).
`dropLeadingSummary` removes the first message only when its text starts with `PI_VCC_SUMMARY_PREFIX`: `messages` are the summarized range's model context and already carry the head summary (`pi-durable/dist/harness/compaction.js:283`), so folding it twice would double it.

The file imports `compile` from `../../src/core/summarize.ts` and nothing else — no p4, no pi-coding-agent.

- [ ] **Step 4: Run the tests and watch them pass**

Run: `cd pi-roam && npm test`
Expected: PASS, all six cases.

- [ ] **Step 5: Commit**

```bash
git add pi-roam/adapter.ts pi-roam/test/adapter.test.ts
git commit -m "feat(pi-roam): pure beforeCompact decision with guards and summary folding"
```

---

### Task 3: The facet decides, and the conversation proves it

**Files:**
- Modify: `pi-roam/worker.ts`
- Create: `pi-roam/test/compaction.test.ts`

**Interfaces:**
- Consumes: `decideCompaction(payload): CompactionDecision` and `CompactionPayload` from `./adapter.ts` (Task 2).
- Produces: the extension `pi-vcc.compaction` whose `beforeCompact` maps Durable's payload onto `CompactionPayload` (`{ reason, entries, messages, firstKept, instructions }` — the same field names, so the mapping is identity) and returns the decision.

- [ ] **Step 1: Write the failing test**

`pi-roam/test/compaction.test.ts` on `testHarness` (`@earendil-works/p4/v1/testing`), the plugin under test as `plugins: ["pi-roam"]`, a faux model (`testModelProvider`) and a conversation whose context is big enough to compact. Drive the compaction through the harness's durable conversation — `(await h.harness(ctx)).durable`, then `Conversation.compact(instructions, context)` (`pi-durable/dist/harness/types.d.ts:951`) — and read the transcript back.

Three cases:
1. `compact(undefined)` on a conversation with enough messages: the newest compaction entry's model text contains `[Session Goal]` and does not contain the built-in checkpoint's `## Goal`;
2. the same conversation compacted twice: the second summary still carries a marker from the first (`- Modified:` or the session goal line) — continuity, not a restart;
3. `compact("keep it short")`: the placed summary is Durable's built-in one (it contains `## Goal`), i.e. pi-vcc declined.

- [ ] **Step 2: Run the test and watch it fail**

Run: `cd pi-roam && npm test`
Expected: FAIL — the stub's `PI-VCC-SPIKE` is placed instead of a summary.

- [ ] **Step 3: Wire the adapter into `pi-roam/worker.ts`**

Import `decideCompaction` and `type CompactionPayload` from `./adapter.ts`, type the hook's parameter as `CompactionPayload`, and replace the stub body:

```ts
beforeCompact: (compaction) => decideCompaction(compaction),
```

`compaction` already has the field names `CompactionPayload` declares; if tsc complains about `readonly` arrays, widen `CompactionPayload` to accept them rather than copying the arrays.

- [ ] **Step 4: Run the test and watch it pass**

Run: `cd pi-roam && npm test`
Expected: PASS, all three cases.

- [ ] **Step 5: Prove it on the live harness**

Ask the person to send `/compact` in a scratch session that has some history (the command is the person's; an agent cannot send it). Then read that session's newest compaction entry.
Expected: the summary is pi-vcc's — the handoff preamble plus `[Session Goal]`/`[Files And Changes]` sections — and no LLM summarization ran (no `## Goal` checkpoint).

If `testHarness` cannot drive compaction on this release, this step carries the proof instead of Step 4's case 1, and the plan records that.

- [ ] **Step 6: Commit**

```bash
git add pi-roam/worker.ts pi-roam/test/compaction.test.ts
git commit -m "feat(pi-roam): place pi-vcc summaries through the compaction hook"
```

---

### Task 4: Both faces green, and the face documented

**Files:**
- Modify: `README.md` (one short section)

**Interfaces:**
- Consumes: everything above.
- Produces: nothing new; this is the gate before the branch is offered upstream.

- [ ] **Step 1: The pi face is unchanged**

Run: `bun install && bun test ./tests && bun run test:regression && bun run typecheck && bun run lint:dead`
Expected: all green, and `git diff --stat tom -- src index.ts` empty (the engine and the pi face untouched).

- [ ] **Step 2: The plugin face is clean**

Run: `cd pi-roam && npm test && npm run check` and `~/.local/share/pi/install/pi-roam/202612180431/bin/pi-roam plugin check pi-roam`
Expected: tests pass; `check` reports no errors (the accepted root-tsconfig warning aside).

- [ ] **Step 3: Document the face**

Add a section to `README.md` after the existing install/usage text: what the plugin does, that it is installed from the folder (`pi-roam plugin install <repository>`), that `beforeCompact` is first-decision-wins so another compaction plugin installed earlier keeps its decision, and that arbitrary `/compact` instructions fall through to Durable's summarizer on purpose.

- [ ] **Step 4: Commit**

```bash
git add README.md
git commit -m "docs: the Pi Roam face"
```

- [ ] **Step 5: Record what the build learned**

Append to `docs/pi-roam-face-design.md` (still untracked) a short "Built" section: the layout that loaded, anything the spike found that contradicted the design, and the version pin this branch was built against. The person decides whether the design doc gets committed.

---

## After this plan

The design doc's upstream series starts here: LICENSE (issue monotykamary/pi-vcc#6, still open with no comments as of 2026-12-20), then this branch as one reviewable series — the plugin folder and the adapter. The meter is not part of that offer: it lives in `@e4779/pi-roam-context-control`, installed beside this plugin, and its own stage 3 (`prune_context`) is the piece that belongs with a compaction face. The scoped name (`@e4779/pi-vcc`, free) and the monorepo split stay open questions for Tom.