import { defineFacet } from "@earendil-works/p4/v1";
import { CompactionTask, defineExtension, hook } from "@earendil-works/p4/v1/worker";
import { HarnessPlugins } from "@earendil-works/p4/v1/worker/harness";
import { decideCompaction, type CompactionPayload } from "./adapter.ts";
import { piVccPlugin } from "./plugin.ts";

export default defineFacet((_host, self) => {
	self.contribute(HarnessPlugins, [
		defineExtension({
			name: piVccPlugin.id("compaction"),
			hooks: [
				hook(CompactionTask, {
					// The payload's field names are CompactionPayload's already, so the
					// mapping is the identity; the decision goes back untouched.
					beforeCompact: (compaction: CompactionPayload) => decideCompaction(compaction),
				}),
			],
		}),
	]);
});
