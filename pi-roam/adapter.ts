import { compile } from "../src/core/summarize.ts";

/**
 * pi-durable writes every placed summary — pi-vcc's own and the built-in
 * summarizer's alike — wrapped in these two strings
 * (`pi-durable/dist/harness/compaction.js:12-13`). They are private there, so
 * they are copied here and re-checked at every upstream sync.
 */
export const PI_VCC_SUMMARY_PREFIX =
	"The conversation history before this point was compacted into the following summary:\n\n<summary>\n";
export const PI_VCC_SUMMARY_SUFFIX = "\n</summary>";

/** Structural: a pi-ai `Message` satisfies it, and the plugin may not import pi-ai. */
export type CompactibleMessage = { role: string; content: unknown };

export type CompactionPayload = {
	reason: string;
	entries: readonly { kind: string; model?: readonly CompactibleMessage[] }[];
	messages: readonly CompactibleMessage[];
	// The adapter never reads it; `unknown` keeps the shape a mirror of Durable's
	// payload without importing the host's branded EntryId.
	readonly firstKept: unknown;
	instructions?: string;
};

/**
 * pi-vcc's answer, or `undefined` to abstain. The two are not the same thing:
 * `{ kind: "decline" }` completes the compaction task with no summary at all, while
 * the absence of a decision is what falls through to the built-in summarizer
 * (`pi-durable/dist/harness/compaction.js:83-101`). A guard that cannot do the job
 * well abstains, so the conversation still compacts.
 */
export type CompactionDecision = { kind: "summary"; summary: string } | undefined;

/** The sections pi-vcc's engine always emits; a Durable checkpoint has none of them. */
const isPiVccSummary = (text: string): boolean =>
	text.includes("[Session Goal]") || text.includes("[Files And Changes]");

export { isPiVccSummary };

const textOf = (message: CompactibleMessage | undefined): string | undefined => {
	if (message === undefined) return undefined;
	const { content } = message;
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return undefined;
	let text = "";
	for (const part of content) {
		if (typeof part === "object" && part !== null && (part as { type?: unknown }).type === "text") {
			const value = (part as { text?: unknown }).text;
			if (typeof value === "string") text += value;
		}
	}
	return text;
};

/** The text inside a placed summary, or `undefined` when the marker holds no pi-vcc summary. */
const summaryTextOf = (message: CompactibleMessage | undefined): string | undefined => {
	const text = textOf(message);
	if (text === undefined || !text.startsWith(PI_VCC_SUMMARY_PREFIX)) return undefined;
	const inner = text.slice(PI_VCC_SUMMARY_PREFIX.length);
	return inner.endsWith(PI_VCC_SUMMARY_SUFFIX)
		? inner.slice(0, -PI_VCC_SUMMARY_SUFFIX.length)
		: inner;
};

/**
 * The previous summary to fold into the new one: the newest compaction entry's
 * marker, when it holds a pi-vcc summary. A Durable checkpoint is not one, so it
 * comes back `undefined` and its format never mixes into pi-vcc's sections.
 */
export const previousSummaryOf = (
	entries: readonly { kind: string; model?: readonly CompactibleMessage[] }[],
): string | undefined => {
	const marker = entries.find((entry) => entry.kind === "pi.compaction");
	const inner = summaryTextOf(marker?.model?.[0]);
	return inner !== undefined && isPiVccSummary(inner) ? inner : undefined;
};

/**
 * `messages` are the summarized range's model context and already carry the head
 * marker first, so it is dropped either way: folded as `previousSummary` when it
 * is pi-vcc's, and simply left out when it is a Durable checkpoint, whose text
 * would otherwise be summarized as if it were conversation.
 */
const dropLeadingSummary = (messages: readonly CompactibleMessage[]): CompactibleMessage[] =>
	summaryTextOf(messages[0]) === undefined ? [...messages] : messages.slice(1);

export const decideCompaction = (payload: CompactionPayload): CompactionDecision => {
	// The engine cannot honor arbitrary instructions; the built-in summarizer can.
	if (payload.instructions !== undefined) return undefined;
	// The pi face stops at the same count (src/hooks/before-compact.ts:309).
	if (payload.messages.length < 3) return undefined;

	let summary: string;
	try {
		const previous = previousSummaryOf(payload.entries);
		const messages = dropLeadingSummary(payload.messages);
		// compile() is typed against pi-ai's Message, a host package this plugin
		// may not import; the structural array is what normalize() reads.
		summary = compile({
			messages: messages as unknown as Parameters<typeof compile>[0]["messages"],
			previousSummary: previous,
		});
	} catch {
		// A message shape the engine cannot read must not fail the compaction, and
		// must not skip it either: abstain and let the built-in summarizer try.
		return undefined;
	}
	if (summary.trim() === "") return undefined;
	return { kind: "summary", summary };
};