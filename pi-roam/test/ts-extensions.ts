// The engine (`src/core`) is written for bun, which resolves extensionless
// relative imports; Node's ESM loader does not. This hook gives Node that one
// resolution so the plugin's suites run under `node --test` — bun cannot run them
// at all, because p4's `dist/` imports `module.findPackageJSON`, which bun 1.4.5
// lacks. Production needs nothing: Chord bundles the plugin with esbuild, which
// resolves extensionless imports itself.
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath } from "node:url";

registerHooks({
	resolve(specifier, context, next) {
		if (!specifier.startsWith("./") && !specifier.startsWith("../")) return next(specifier, context);
		if (/\.(ts|js|mjs|cjs|json)$/.test(specifier)) return next(specifier, context);
		const base = context.parentURL === undefined ? process.cwd() : fileURLToPath(new URL(".", context.parentURL));
		for (const extension of [".ts", ".js"]) {
			if (existsSync(`${base}/${specifier}${extension}`)) return next(`${specifier}${extension}`, context);
		}
		return next(specifier, context);
	},
});