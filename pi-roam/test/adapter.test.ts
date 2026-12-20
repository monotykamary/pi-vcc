import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
	PI_VCC_SUMMARY_PREFIX,
	PI_VCC_SUMMARY_SUFFIX,
	decideCompaction,
	isPiVccSummary,
	previousSummaryOf,
	type CompactionPayload,
} from "../adapter.ts";

const ts = Date.now();

const user = (text: string) => ({ role: "user", content: text, timestamp: ts });
const assistant = (text: string) => ({
	role: "assistant",
	content: [{ type: "text", text }],
	stopReason: "stop",
	timestamp: ts,
});

/** A conversation with a stated goal and a file touched, enough for compile() to have something to say. */
const conversation = (pairs: number) => {
	const messages = [];
	for (let i = 0; i < pairs; i++) {
		messages.push(
			user(
				i === 0
					? "We need to fix the compaction hook in src/hooks/before-compact.ts so it declines short ranges."
					: `Also look at step ${i}: the summary must stay searchable.`,
			),
			assistant(`Working on it. I read src/hooks/before-compact.ts and edited src/core/summarize.ts.`),
		);
	}
	return messages;
};

/** Durable's own head marker: its text wrapped in the same prefix/suffix pi-durable writes. */
const headEntry = (inner: string) => ({
	kind: "pi.compaction",
	model: [{ role: "user", content: [{ type: "text", text: `${PI_VCC_SUMMARY_PREFIX}${inner}${PI_VCC_SUMMARY_SUFFIX}` }] }],
});

const payload = (over: Partial<CompactionPayload> = {}): CompactionPayload => ({
	reason: "manual",
	entries: [],
	messages: conversation(5),
	firstKept: "e9",
	...over,
});

/** Durable puts the head marker in `entries` *and* first in `messages` (compaction.js:283); the fixture does the same. */
const withHead = (inner: string) => ({
	entries: [headEntry(inner)],
	messages: [
		{ role: "user", content: [{ type: "text", text: `${PI_VCC_SUMMARY_PREFIX}${inner}${PI_VCC_SUMMARY_SUFFIX}` }] },
		...conversation(5),
	],
});

const FOREIGN_CHECKPOINT = [
	"## Goal",
	"Fix the compaction hook so short ranges are declined.",
	"",
	"## Next Steps",
	"1. Read src/hooks/before-compact.ts",
].join("\n");

describe("decideCompaction", () => {
	// Abstaining is not declining. `decline` completes the compaction task with no
	// summary at all (pi-durable compaction.js:88-89); only the absence of a decision
	// falls through to the built-in summarizer (compaction.js:83-101). Every guard
	// below therefore answers `undefined`, so the host still compacts.
	it("abstains when the person gave instructions, leaving them to the built-in summarizer", () => {
		assert.equal(decideCompaction(payload({ instructions: "keep it short" })), undefined);
	});

	it("abstains on a range with fewer than three messages", () => {
		assert.equal(decideCompaction(payload({ messages: [user("hi"), assistant("hello")] })), undefined);
	});

	it("abstains when nothing survives noise filtering", () => {
		assert.equal(decideCompaction(payload({ messages: [user(""), user("   "), user("")] })), undefined);
	});

	it("summarizes a fresh session, with the handoff preamble and the goal section", () => {
		const decision = decideCompaction(payload());
		assert.ok(decision !== undefined, "no summary was placed");
		if (decision === undefined) return;
		assert.ok(decision.summary.includes("[Session Goal]"), `no goal section in:\n${decision.summary}`);
		assert.ok(decision.summary.startsWith("This summary captures work done before"), decision.summary.slice(0, 80));
	});

	it("passes a Durable checkpoint through as no previous summary, and keeps its text out of the new one", () => {
		const decision = decideCompaction(payload(withHead(FOREIGN_CHECKPOINT)));
		assert.ok(decision !== undefined, "no summary was placed");
		if (decision === undefined) return;
		assert.ok(decision.summary.includes("[Session Goal]"), decision.summary);
		assert.ok(
			!decision.summary.includes("## Goal"),
			`the built-in checkpoint leaked into the pi-vcc summary:\n${decision.summary}`,
		);
		assert.ok(!decision.summary.includes("Read src/hooks/before-compact.ts"), decision.summary);
	});

	it("folds a previous pi-vcc summary and does not double it", () => {
		const previous = [
			"This summary captures work done before this compaction.",
			"",
			"[Session Goal]",
			"Fix the compaction hook.",
			"",
			"[Files And Changes]",
			"- Modified: a.ts",
		].join("\n");
		assert.ok(isPiVccSummary(previous));
		assert.equal(previousSummaryOf([headEntry(previous)]), previous);

		const decision = decideCompaction(payload(withHead(previous)));
		assert.ok(decision !== undefined, "no summary was placed");
		if (decision === undefined) return;
		assert.ok(decision.summary.includes("- Modified: a.ts"), `the folded file was lost:\n${decision.summary}`);
		assert.equal(
			decision.summary.split("[Session Goal]").length,
			2,
			`the goal section appears more than once:\n${decision.summary}`,
		);
	});

	it("lets nothing escape when the engine cannot read a message", () => {
		// An unknown role is dropped by normalize() and the range still compacts; an
		// unreadable message must not throw out of the hook, and must not decline
		// either — the built-in summarizer gets its chance.
		const unknownRole = [...conversation(5), { role: "carrier", content: "x", timestamp: ts }];
		assert.equal(decideCompaction(payload({ messages: unknownRole }))?.kind, "summary");

		const unreadable = Object.create(Object.getPrototypeOf(conversation(5)[0]));
		Object.assign(unreadable, { role: "user", timestamp: ts });
		Object.defineProperty(unreadable, "content", { get() { throw new Error("unreadable"); } });
		assert.equal(decideCompaction(payload({ messages: [...conversation(5), unreadable] })), undefined);
	});
});

describe("previousSummaryOf", () => {
	it("reads nothing from entries that carry no compaction", () => {
		assert.equal(previousSummaryOf([{ kind: "pi.message", model: [] }]), undefined);
	});

	it("reads nothing from a marker that is not pi-vcc's", () => {
		assert.equal(previousSummaryOf([headEntry(FOREIGN_CHECKPOINT)]), undefined);
	});
});