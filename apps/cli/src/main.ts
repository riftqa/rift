#!/usr/bin/env node
import { cmdApi } from "./commands/api.js";
import { cmdCompile } from "./commands/compile.js";
import { cmdConfigure } from "./commands/configure.js";
import { cmdDashboard } from "./commands/dashboard.js";
import { cmdDemo } from "./commands/demo.js";
import { cmdDiagnose } from "./commands/diagnose.js";
import { cmdDoctor } from "./commands/doctor.js";
import { cmdExplore } from "./commands/explore.js";
import { cmdImpact } from "./commands/impact.js";
import { cmdInit } from "./commands/init.js";
import { cmdKnowledge } from "./commands/knowledge.js";
import { cmdMetrics } from "./commands/metrics.js";
import { cmdMock } from "./commands/mock.js";
import { cmdRegression } from "./commands/regression.js";
import { cmdRepair } from "./commands/repair.js";
import { cmdReport } from "./commands/report.js";
import { cmdRunner } from "./commands/runner.js";
import { cmdValidate } from "./commands/validate.js";
import { cmdVerify } from "./commands/verify.js";
import { cmdWorkspace } from "./commands/workspace.js";
import { VERSION } from "./lib/version.js";

function help(): void {
  console.log(`rift ${VERSION} — Reusable Intelligence Framework for Testing

Usage:
  rift demo [directory] [--port <n>]     (alias: rift quickstart) — offline
                                          fake explore → gate → zero-LLM regression
  rift doctor [directory] [--project <directory>] [--json]
  rift init <directory> [--name <project-name>] [--force]
  rift configure [--project <directory>]
  rift configure --enable [--provider openai-compatible|openai] --model <model-id>
                 --api-key-secret <secret-ref> [--base-url <url>]
                 [--no-base-url] [--credential <name>] [--project <directory>]
  rift configure --disable [--project <directory>]
  rift configure --check [--project <directory>]
  rift validate [directory] [--quiet]
  rift compile [scenario] [--check] [--platform web|ios|android|api|performance] [--env <name>] [--project <directory>]
  rift regression [scenario] [--platform web|ios|android|api|performance] [--env <name>] [--project <directory>] [--run-id <id>]
  rift verify <candidate-id> [--env <name>] [--project <directory>] [--run-id <id>]
  rift explore <scenario> [--env <name>] [--allow-writes] [--execute]
               [--budget-tokens N] [--budget-steps N] [--intent <text>] [--unguided] [--project <directory>]
  rift explore --confirm <candidate-id> [--by <name>] [--project <directory>]
  rift explore --reject <candidate-id> --reason <text> [--by <name>] [--project <directory>]
  rift explore export <candidate-id> [--out <dir>] [--project <directory>]
  rift diagnose <run-id> [--apply-health] [--project <directory>] [--json]
  rift diagnose --clusters [--project <directory>] [--json]
  rift repair <run-id> --candidate [--project <directory>]
  rift repair --confirm <candidate-id> [--by <name>] [--project <directory>]
  rift repair --reject <candidate-id> --reason <text> [--by <name>] [--project <directory>]
  rift knowledge index [--project <directory>]
  rift knowledge list [--kind <kind>] [--tag <tag>] [--scope <scope>]
                      [--query <text>] [--project <directory>] [--json]
  rift knowledge inspect <id> [--level 0-3] [--kind <kind>] [--project <directory>] [--json]
  rift knowledge resolve <scenario> [--platform web] [--project <directory>] [--json]
  rift knowledge impact <id> [--project <directory>] [--json]
  rift knowledge promote <candidate-id> [--project <directory>]
  rift knowledge retire <id> --reason <text> [--replaced-by <id>] [--project <directory>]
  rift metrics [--platform web] [--project <directory>] [--json]
  rift api check [--project <directory>]
  rift runner health [--env <name>] [--project <directory>]
  rift runner serve [--port <n>] [--host <host>] [--token-secret <ref>] [--project <directory>]
  rift regression [scenario] --remote [--env <name>] [--project <directory>]
  rift impact --since <git-ref>|--files a,b,c|--all [--format lines] [--json] [--project <directory>]
  rift knowledge health [--fail-on-broken] [--no-record] [--json] [--project <directory>]
  rift report --format junit|markdown [--out <file>] [--project <directory>]
  rift dashboard [--out <file>] [--project <directory>]
  rift workspace list|validate|metrics [--workspace <file>] [--json]
  rift mock record --target <baseUrl> --store <file> [--port <n>]
  rift mock replay --store <file> [--port <n>]
  rift mock check --store <file>
  rift --help
  rift --version

compile writes generated/<scenario>.plan.json; compile --check recompiles
every scenario and fails on drift vs generated/*.plan.json (provenance
generated_at excluded, RFC §5.4). regression executes TESTED/STABLE recipes
deterministically with zero LLM calls (RFC §14); verify independently checks
a candidate through gates G1/G2/G4/G6 and promotes UNVERIFIED -> TESTED on
success (never STABLE); repair candidates also run G3 (negative
verification when duplicates exist) and G5 (fail-to-pass: old version must
reproduce, candidate must pass, adjacent scenarios must not regress).
diagnose classifies failures from recorded evidence (RFC §11, hypothesis +
confidence, UNKNOWN stays for human review) and is read-only unless
--apply-health writes §11.3 health changes; repair --candidate writes a
review-required repair candidate plus an immutable draft snapshot without
overwriting STABLE knowledge; repair --confirm records human review
(edit_log + content hash + Confirmation Record) and verify blocks repair
candidates until approved; repair --reject records a reason.
knowledge is the Phase 2 RSI registry (RFC §8):
L0-L3 progressive retrieval (exact ID/tag, scope filter, then token
similarity; no vector DB), resolve reports reused recipes vs exploration
gaps, promote/retire are explicit operator actions (never automatic).
metrics definitions: docs/guides/phase2-knowledge-reuse.md.
Phase 4 (RFC §13/§16): api recipes run over the HTTP adapter; a scenario may
pin a capability to a platform ({id, platform: api}) for Web+API evidence
cross-validation under one Assertion Contract; setup/teardown reference
data-factory fixtures (real backend IDs required, cleanup always runs);
api check validates recipe/fixture endpoints against api/openapi.yaml;
mock record/replay is deterministic and stale contracts fail explicitly.
Phase 5 (RFC §16): ios/android recipes run over the agent-device CLI adapter
(semantic locators, count-before-act ambiguity failure, secret refs redacted);
performance recipes compile to a deterministic k6 script (thresholds are
assertions) and run via the k6 adapter; --platform selects recipes per
platform (explicit platform plans land in generated/<scenario>.<platform>.plan.json);
knowledge resolve prints the cross-platform coverage matrix.
Phase 6 (RFC §16 scale governance): runner serve exposes compiled-plan
execution over HTTP (allowlist-validated, localhost by default, token secret
required for non-localhost binds); regression --remote / runner.remote
dispatches to it. impact selects regression scenarios from changed files;
knowledge health governs aging/SUSPECT/BROKEN queues; report emits JUnit /
Markdown for CI; dashboard writes one self-contained HTML file; workspace
aggregates multiple project repositories read-only.

configure edits only rift.yaml framework.ai (enabled/provider/model/base_url)
and the matching credentials.<name>.secret reference; it never accepts or
stores a plaintext key. The key value comes from RIFT_SECRET_<SECRET_REF> in
the environment. Bare configure shows the redacted current config; --check
verifies schema, BYOK reference, endpoint safety and env presence without
network calls or writes; --enable requires model + api_key_secret.

demo copies the bundled demo-shop project into a fresh directory, installs
the refund exploration overlay only in that copy, starts the demo server and
a scripted fake OpenAI-compatible provider, runs explore candidate → demo-only
confirm gate → verify gates (G1/G2/G4/G6) → promote TESTED → zero-LLM
regressions, and leaves evidence plus demo-app/ for reruns. It is labeled
fake-tested/offline: fake provider + fake agent-browser, no real LLM/Chrome.
doctor checks Node, bundled assets, optional browser/k6 tooling and, when
inside a project, profile schema and provider readiness (--json for CI).

explore (RFC-0002): dry-run by default (resolve + plan + plannedWrites,
no model/browser/writes); --execute explores gaps semi-automatically and
writes review-pending candidates; --confirm is the sole confirm transition
(edit_log from draft snapshot, content-hash bound, Confirmation Record);
export writes a self-contained Evidence Bundle. Explore candidates must be
confirmed before verify. --unguided hides plannedWrites from the proposer
(policy authorization only, resolved-target matching).`);
}

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  if (!cmd || cmd === "--help" || cmd === "-h" || cmd === "help") { help(); return 0; }
  if (cmd === "--version" || cmd === "-v") { console.log(VERSION); return 0; }
  try {
    if (cmd === "demo" || cmd === "quickstart") return await cmdDemo(rest);
    if (cmd === "doctor") return cmdDoctor(rest);
    if (cmd === "init") return cmdInit(rest);
    if (cmd === "configure") return cmdConfigure(rest);
    if (cmd === "validate") return cmdValidate(rest);
    if (cmd === "compile") return cmdCompile(rest);
    if (cmd === "regression") return await cmdRegression(rest);
    if (cmd === "verify") return await cmdVerify(rest);
    if (cmd === "explore") return await cmdExplore(rest);
    if (cmd === "diagnose") return cmdDiagnose(rest);
    if (cmd === "repair") return cmdRepair(rest);
    if (cmd === "knowledge") return cmdKnowledge(rest);
    if (cmd === "metrics") return cmdMetrics(rest);
    if (cmd === "api") return cmdApi(rest);
    if (cmd === "mock") return await cmdMock(rest);
    if (cmd === "runner") return await cmdRunner(rest);
    if (cmd === "impact") return cmdImpact(rest);
    if (cmd === "report") return cmdReport(rest);
    if (cmd === "dashboard") return cmdDashboard(rest);
    if (cmd === "workspace") return cmdWorkspace(rest);
  } catch (e) {
    console.error(`✗ rift ${cmd}: ${(e as Error).message}`);
    return 1;
  }
  console.error(`rift: unknown command "${cmd}" (try rift --help)`);
  return 2;
}
process.exit(await main(process.argv.slice(2)));
