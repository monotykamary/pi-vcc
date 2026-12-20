// The plugin on a harness: it loads the real plugin through p4's test harness, so it
// needs `@earendil-works/p4` at runtime. The imports are static on purpose — a clean
// checkout without p4 linked must fail loudly, not print a skip and pass (the lesson
// from the meter plugin, where a swallowed import error hid a broken suite for a
// release).
//
// What this suite proves is that the facet is discovered, builds, loads and serves a
// request. It does not drive a compaction: on release 202612200218 a harness
// conversation's `compact()` creates its task and returns, but no `pi.compaction`
// entry is ever placed and the harness reports no error (probed 2026-12-20). The
// decision itself is proven in adapter.test.ts, and placement end to end is proved on
// the live harness by the person's `/compact`.
import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { BACKGROUND_CONTEXT } from "@earendil-works/p4/v1";
import { TEST_MODEL_PROVIDER, testHarness, testServer, type TestHarness, type TestServer } from "@earendil-works/p4/v1/testing";
import { fauxAssistantMessage, fauxText } from "@earendil-works/p4/v1/worker";

const context = BACKGROUND_CONTEXT;
// The repository root, not this folder: the platform reads the root's package.json,
// finds "pi-roam" in its chord.plugins, and the engine at ../src/core then lies inside
// the plugin's root and gets inlined. Pointing at pi-roam/ alone puts the engine
// outside it, and Chord refuses the build.
const PLUGIN_ROOT = fileURLToPath(new URL("../..", import.meta.url));

describe("the compaction face on a test harness", () => {
	let t: TestServer;
	let h: TestHarness;
	beforeEach(async () => {
		t = await testServer({ plugins: [PLUGIN_ROOT, TEST_MODEL_PROVIDER] }, context);
		h = await testHarness(t, { plugins: [PLUGIN_ROOT] }, context);
	});
	afterEach(async () => {
		try {
			await h?.close(context);
		} finally {
			await t?.close(context);
		}
	});

	it("builds the facet, loads it and settles a request without errors", async () => {
		h.respond([fauxAssistantMessage([fauxText("ok")], { stopReason: "stop" })]);
		const result = await h.ask("hi", context);
		assert.equal(result.status, "done");
		assert.deepEqual([...h.errors], []);
	});

	it("writes nothing of its own to the transcript", async () => {
		h.respond([fauxAssistantMessage([fauxText("ok")], { stopReason: "stop" })]);
		const result = await h.ask("We need to fix the compaction hook in src/hooks/before-compact.ts.", context);
		assert.equal(result.status, "done");
		const conversation = await (await h.harness(context)).durable.root(context);
		const { items } = await conversation.entries({ order: "descending" }, 50, undefined, context);
		assert.ok(items.length > 0, "the exchange is committed");
		const text = JSON.stringify(items);
		assert.ok(!items.some((entry) => entry.kind === "pi.compaction"), "a compaction ran without one being asked for");
		assert.ok(!text.includes("[Session Goal]"), "a summary reached the transcript without a compaction");
	});
});
