import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

function moduleBase(): string {
  return dirname(fileURLToPath(import.meta.url));
}

function firstExisting(
  candidates: string[], marker: string, label: string,
): string {
  for (const candidate of candidates) {
    if (existsSync(resolve(candidate, marker))) return candidate;
  }
  throw new Error(
    `${label} not found (checked: ${candidates.join(", ")})`);
}

function firstExistingFile(candidates: string[], label: string): string {
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(`${label} not found (checked: ${candidates.join(", ")})`);
}

/** Project template directory: `templates/default` in the repository, or
 *  `templates/default` next to the bundled package entry (`dist/rift.mjs`). */
export function templateDir(): string {
  const base = moduleBase();
  return firstExisting([
    resolve(base, "../templates/default"),
    resolve(base, "../../templates/default"),
    resolve(base, "../../../../templates/default"),
  ], "rift.yaml", "project template");
}

/** Demo application + project assets: `examples/demo-shop` in the repository,
 *  or `assets/demo-shop` next to the bundled package entry. */
export function demoShopDir(): string {
  const base = moduleBase();
  return firstExisting([
    resolve(base, "../assets/demo-shop"),
    resolve(base, "../../../../examples/demo-shop"),
  ], "serve.mjs", "demo-shop assets");
}

/** Deterministic fake agent-browser CLI used by the offline demo flow. */
export function demoFakeAgentBrowserPath(): string {
  const base = moduleBase();
  return firstExistingFile([
    resolve(base, "../assets/fixtures/fake-agent-browser.mjs"),
    resolve(base, "../../../../tests/fixtures/fake-agent-browser.mjs"),
  ], "fake agent-browser fixture");
}

/** Step 5 refund overlay shipped with the demo-shop assets. */
export function demoStep5Dir(): string {
  return join(demoShopDir(), "step5");
}
