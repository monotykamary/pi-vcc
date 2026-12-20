# pi-vcc compaction

Algorithmic compaction for Pi Roam sessions. When a session compacts, this plugin
places pi-vcc's deterministic summary in place of the built-in LLM summarizer:
the same engine the pi-coding-agent extension uses, no model call, history stays
searchable.

Install it from the repository folder:

```
pi-roam plugin install <the pi-vcc repository>
```

Two things to know:

- **The first decision wins.** `beforeCompact` runs after range selection, and the
  first plugin to answer decides. A compaction plugin installed earlier keeps its
  decision; this one then never runs.
- **`/compact` with instructions falls through on purpose.** pi-vcc cannot honor
  arbitrary instructions, and the built-in summarizer can, so a compaction that
  carries instructions is left to it.

The context meter is a separate plugin, `@e4779/pi-roam-context-control`; install
it beside this one if you want the model to see its own usage.