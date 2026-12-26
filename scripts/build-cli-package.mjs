#!/usr/bin/env node
// Build the self-contained npm package layout for @talonlabs/rift under
// apps/cli/dist/package: one bundled ESM entry (dist/rift.mjs) with all
// workspace packages and runtime dependencies inlined, plus templates and
// the built-in demo-shop assets. `npm pack apps/cli/dist/package` (or
// `pnpm pack:cli`) produces the publishable tarball.
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const cliDir = join(root, "apps", "cli");
const outDir = join(cliDir, "dist", "package");
const entry = join(cliDir, "dist", "main.js");
const templateSrc = join(root, "templates", "default");
const demoSrc = join(root, "examples", "demo-shop");
const licenseSrc = join(root, "LICENSE");
const packageReadme = join(cliDir, "README.md");

if (!existsSync(entry)) {
  throw new Error(`CLI entry not built: ${entry} (run tsc first)`);
}

const cliPackage = JSON.parse(readFileSync(join(cliDir, "package.json"), "utf8"));
const version = typeof cliPackage.version === "string" ? cliPackage.version : "0.0.0";

rmSync(outDir, { recursive: true, force: true });
mkdirSync(join(outDir, "dist"), { recursive: true });

await build({
  entryPoints: [entry],
  outfile: join(outDir, "dist", "rift.mjs"),
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  banner: {
    js: 'import { createRequire as __createRequire } from "node:module";\nconst require = __createRequire(import.meta.url);',
  },
  logLevel: "warning",
});
chmodSync(join(outDir, "dist", "rift.mjs"), 0o755);

cpSync(templateSrc, join(outDir, "templates", "default"), { recursive: true });

const demoOut = join(outDir, "assets", "demo-shop");
mkdirSync(demoOut, { recursive: true });
for (const file of ["serve.mjs", "index.html", "app.js"]) {
  cpSync(join(demoSrc, file), join(demoOut, file));
}
cpSync(join(demoSrc, "step5"), join(demoOut, "step5"), { recursive: true });
cpSync(join(demoSrc, "project"), join(demoOut, "project"), { recursive: true });
const fixturesOut = join(outDir, "assets", "fixtures");
mkdirSync(fixturesOut, { recursive: true });
cpSync(
  join(root, "tests", "fixtures", "fake-agent-browser.mjs"),
  join(fixturesOut, "fake-agent-browser.mjs"),
);
// Ship a clean demo project: drop committed run artifacts so `rift demo`
// starts from a fresh evidence/generated state.
for (const sub of ["evidence", "generated"]) {
  const dir = join(demoOut, "project", sub);
  if (!existsSync(dir)) continue;
  for (const entryName of readdirSync(dir)) {
    if (entryName !== ".gitkeep") rmSync(join(dir, entryName), { recursive: true, force: true });
  }
}
rmSync(join(demoOut, "project", "knowledge", "index.json"), { force: true });
rmSync(join(demoOut, "project", ".rift"), { recursive: true, force: true });

if (existsSync(licenseSrc)) cpSync(licenseSrc, join(outDir, "LICENSE"));
if (existsSync(packageReadme)) cpSync(packageReadme, join(outDir, "README.md"));

const publishPackage = {
  name: "@talonlabs/rift",
  version,
  description:
    "Evidence-first AI E2E testing framework — exploration produces reviewable candidates, human confirmation and gates verify, regression runs with zero LLM calls.",
  license: "MIT",
  type: "module",
  publishConfig: { access: "public" },
  bin: { rift: "dist/rift.mjs" },
  files: ["dist", "templates", "assets", "README.md", "LICENSE"],
  engines: { node: ">=20" },
  repository: {
    type: "git",
    url: "git+https://github.com/talonlabs/rift.git",
    directory: "apps/cli",
  },
  homepage: "https://github.com/talonlabs/rift#readme",
  bugs: { url: "https://github.com/talonlabs/rift/issues" },
  keywords: [
    "testing", "e2e", "ai", "browser", "cli", "evidence",
    "regression", "agent", "knowledge",
  ],
};
writeFileSync(join(outDir, "package.json"), `${JSON.stringify(publishPackage, null, 2)}\n`);

const sizeKb = Math.round(readFileSync(join(outDir, "dist", "rift.mjs")).length / 1024);
console.log(`✓ packaged @talonlabs/rift@${version} -> ${outDir} (dist/rift.mjs ${sizeKb} KB, no runtime dependencies)`);
