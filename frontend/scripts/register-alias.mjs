// `node --import ./scripts/register-alias.mjs`: maps the app's `@/` alias to `src/` and finds
// the `.ts` or `.tsx` file an extensionless import means. Node 26 strips the types itself.
import { existsSync } from "node:fs";
import { registerHooks } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const SRC = fileURLToPath(new URL("../src/", import.meta.url));
const EXTENSIONS = ["", ".ts", ".tsx", "/index.ts"];

function withExtension(path) {
  return EXTENSIONS.map((ext) => path + ext).find((candidate) => existsSync(candidate));
}

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith("@/")) {
      const file = withExtension(SRC + specifier.slice(2));
      if (file) return next(pathToFileURL(file).href, context);
    }
    if (specifier.startsWith(".") && context.parentURL?.startsWith("file:")) {
      const base = fileURLToPath(new URL(specifier, context.parentURL));
      const file = withExtension(base);
      if (file && file !== base) return next(pathToFileURL(file).href, context);
    }
    return next(specifier, context);
  },
});
