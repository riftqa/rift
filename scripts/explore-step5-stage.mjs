#!/usr/bin/env node
// Step 5 two-stage harness helper (PR #12 P1-2). Subcommands:
//   hash <candidate.yaml>
//     Print the candidate canonical content SHA-256 — the exact
//     value human review binds to and Confirmation Record records.
//   verify-bundle <bundleDir>
//     Verify every file in the Evidence Bundle against its formal
//     bundle-manifest.json (hashes + unregistered-file rejection).
//   check-confirmation <record.json> <candidateId> <sha256> <by>
//     Assert the Confirmation Record binds candidate id, canonical
//     hash, reviewed_by, reviewed_at and tool_version.
// Uses built packages (run pnpm build first; the harness does).
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { candidateContentHash } from
  "../packages/contracts/dist/index.js";
import { verifyEvidenceBundle } from
  "../packages/explorer/dist/index.js";

// yaml is an apps/cli dependency, not a root one.
const require = createRequire(
  new URL("../apps/cli/package.json", import.meta.url));
const { parse } = require("yaml");

const [cmd, ...args] = process.argv.slice(2);
try {
  if (cmd === "hash") {
    const candidate = parse(readFileSync(args[0], "utf8"));
    console.log(candidateContentHash(candidate));
  } else if (cmd === "verify-bundle") {
    const files = verifyEvidenceBundle(args[0]);
    console.log(
      `evidence bundle verified: ${files.length} files, `
      + "manifest hashes match, no unregistered files");
  } else if (cmd === "check-confirmation") {
    const [recordPath, candidateId, sha256, by] = args;
    const record = JSON.parse(readFileSync(recordPath, "utf8"));
    const problems = [];
    if (record.candidate_id !== candidateId) {
      problems.push(`candidate_id ${record.candidate_id} != ${candidateId}`);
    }
    if (record.confirmed_content_sha256 !== sha256) {
      problems.push(
        `confirmed_content_sha256 ${record.confirmed_content_sha256} `
        + `!= reviewed hash ${sha256}`);
    }
    if (record.reviewed_by !== by) {
      problems.push(`reviewed_by ${record.reviewed_by} != ${by}`);
    }
    if (!record.reviewed_at) problems.push("reviewed_at missing");
    if (!record.tool_version) problems.push("tool_version missing");
    if (problems.length > 0) {
      console.error(
        `✗ Confirmation Record binding failed: ${problems.join("; ")}`);
      process.exit(1);
    }
    console.log(
      `confirmation record binds ${candidateId} @ ${sha256.slice(0, 12)}… `
      + `by ${by} at ${record.reviewed_at} (tool ${record.tool_version})`);
  } else {
    console.error(
      "usage: explore-step5-stage.mjs "
      + "hash|verify-bundle|check-confirmation ...");
    process.exit(1);
  }
} catch (e) {
  console.error(`✗ explore-step5-stage ${cmd}: ${e.message}`);
  process.exit(1);
}
