
import {
  cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { templateDir } from "../lib/assets.js";

function substituteNames(dir: string, name: string): void {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) substituteNames(p, name);
    else {
      const text = readFileSync(p, "utf8");
      if (text.includes("{{PROJECT_NAME}}")) {
        writeFileSync(p, text.replaceAll("{{PROJECT_NAME}}", name));
      }
    }
  }
}

export function cmdInit(args: string[]): number {
  const target = args.find((a) => !a.startsWith("--"));
  if (!target) { console.error("✗ rift init: missing <directory>"); return 1; }
  const nameIdx = args.indexOf("--name");
  const name = nameIdx >= 0 && args[nameIdx + 1] ? args[nameIdx + 1] as string
    : resolve(target).split("/").filter(Boolean).pop() ?? "my-project";
  const force = args.includes("--force");
  const dest = resolve(target);
  if (existsSync(dest) && readdirSync(dest).length > 0 && !force) {
    console.error(`✗ rift init: target directory is not empty: ${dest} (use --force to overwrite)`);
    return 1;
  }
  mkdirSync(dest, { recursive: true });
  cpSync(templateDir(), dest, { recursive: true, force: true });
  substituteNames(dest, name);
  console.log(`✓ Initialized RIFT project test repository: ${dest}`);
  console.log(`  project name: ${name}`);
  console.log(`  next: rift validate ${target}`);
  return 0;
}
