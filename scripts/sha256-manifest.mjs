#!/usr/bin/env node
// Portable SHA-256 manifest: GNU sha256sum is absent on macOS
// (shasum -a 256 there). Node is always available in this repo.
import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";

const files = [];
const walk = (path) => {
  const stat = lstatSync(path);
  // Match `find -type f`: skip symlinks instead of following them.
  if (stat.isSymbolicLink()) return;
  if (stat.isDirectory()) {
    for (const entry of readdirSync(path).sort()) walk(`${path}/${entry}`);
  } else if (stat.isFile()) {
    files.push(path);
  }
};
for (const root of process.argv.slice(2)) walk(root);
for (const file of files.sort()) {
  const hash = createHash("sha256").update(readFileSync(file)).digest("hex");
  console.log(`${hash}  ${file}`);
}
