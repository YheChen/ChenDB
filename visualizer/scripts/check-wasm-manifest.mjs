/**
 * Assert that `dist/` holds everything the browser-only build needs to boot.
 *
 *     node scripts/check-wasm-manifest.mjs
 *
 * This lived as twenty lines of shell inside the CI workflow, which meant the
 * only way to run it was to push. `make ci` claimed to be "everything CI runs"
 * and silently dropped it along with both builds, so the two most expensive
 * failures were the two nobody could reproduce locally. A file is runnable
 * from both.
 *
 * What it catches, none of which `vite build` does: a manifest that was never
 * written, a Pyodide upgrade that moved or renamed an asset, and a bundle
 * built from an engine that is no longer the one in this working tree. That
 * last one has no plausible symptom in the browser; it just runs the wrong
 * engine.
 */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const DIST = join(HERE, "..", "dist");
const ENGINE_INIT = join(HERE, "..", "..", "engine", "__init__.py");

function fail(message) {
  // The `::error::` prefix is what makes GitHub annotate the line in the diff
  // rather than burying it in the log.
  console.error(process.env.CI ? `::error::${message}` : `error: ${message}`);
  process.exit(1);
}

function sizeOf(path) {
  try {
    return statSync(path).size;
  } catch {
    return 0;
  }
}

function totalSize(directory) {
  let bytes = 0;
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    bytes += entry.isDirectory() ? totalSize(path) : sizeOf(path);
  }
  return bytes;
}

const manifestPath = join(DIST, "wasm-manifest.json");
if (sizeOf(manifestPath) === 0) {
  fail("dist/wasm-manifest.json is missing or empty; run `npm run build:wasm`");
}

const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const { engine, pyodide, engineVersion } = manifest;

for (const asset of [
  engine,
  `${pyodide}pyodide.mjs`,
  `${pyodide}pyodide.asm.wasm`,
  `${pyodide}python_stdlib.zip`,
  `${pyodide}pyodide-lock.json`,
]) {
  if (sizeOf(join(DIST, asset)) === 0) {
    fail(`dist/${asset} is missing or empty`);
  }
}

// The manifest must name the engine in this tree, not a bundle left over from
// an earlier version.
const version = /__version__ = "([^"]+)"/.exec(
  readFileSync(ENGINE_INIT, "utf8"),
)?.[1];
if (engineVersion !== version) {
  fail(`bundle is engine ${engineVersion}, repo is ${version}`);
}

const mib = (totalSize(DIST) / 1024 / 1024).toFixed(1);
console.log(`WASM bundle carries engine ${version}, ${mib} MiB total`);
