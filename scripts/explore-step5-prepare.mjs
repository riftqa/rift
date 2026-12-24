#!/usr/bin/env node
// Step 5 harness helper: prepare a copied demo-shop project for the
// refund exploration acceptance run. Edits ONLY the copy:
// - installs the scenario intent + capability declaration
// - enables exploration on the local environment (default off)
// - configures framework.ai (BYOK secret reference, never a key)
// Usage: node scripts/explore-step5-prepare.mjs <projectDir>
// Env: STEP5_PROVIDER_MODEL, STEP5_PROVIDER_BASE_URL (optional)
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
// yaml is an apps/cli dependency, not a root one; resolve it there so
// this helper runs from a plain checkout after pnpm install/build.
const require = createRequire(
  new URL("../apps/cli/package.json", import.meta.url));
const { parse, stringify } = require("yaml");

const projectDir = process.argv[2];
if (!projectDir) {
  console.error("usage: explore-step5-prepare.mjs <projectDir>");
  process.exit(1);
}
const root = join(dirname(fileURLToPath(import.meta.url)), "..");
copyFileSync(
  join(root, "examples/demo-shop/step5/checkout.refund.yaml"),
  join(projectDir, "scenarios/checkout.refund.yaml"));
copyFileSync(
  join(root, "examples/demo-shop/step5/order.request_refund.yaml"),
  join(projectDir, "capabilities/order.request_refund.yaml"));

const profilePath = join(projectDir, "rift.yaml");
const profile = parse(readFileSync(profilePath, "utf8"));
// Preserve the project-declared policy vocabulary; only flip allowed.
profile.environments.local.exploration = {
  ...(profile.environments.local.exploration ?? {}),
  allowed: true,
  policy: profile.environments.local.exploration?.policy ?? {
    deny_terms: ["真实支付", "确认支付", "立即支付", "付款"],
    write_terms: ["申请退款", "确认退款", "下单", "确认订单", "加入购物车"],
    read_terms: ["查看订单详情", "查看详情"],
    read_paths: ["/", "/orders"],
  },
};
profile.framework.ai = {
  enabled: true,
  provider: "openai-compatible",
  model: process.env.STEP5_PROVIDER_MODEL ?? "gpt-4o-mini",
  // Secret REFERENCE only; the value arrives via
  // RIFT_SECRET_STEP5_PROVIDER_KEY in the environment.
  api_key_secret: "step5-provider-key",
  ...(process.env.STEP5_PROVIDER_BASE_URL
    ? { base_url: process.env.STEP5_PROVIDER_BASE_URL } : {}),
};
profile.credentials = {
  ...(profile.credentials ?? {}),
  provider_key: { secret: "step5-provider-key" },
};
writeFileSync(profilePath, stringify(profile));
console.log(
  `prepared ${projectDir}: checkout.refund intent installed, `
  + `exploration allowed on local, provider model `
  + `${profile.framework.ai.model}`
  + `${profile.framework.ai.base_url
    ? ` @ ${profile.framework.ai.base_url}` : " @ default endpoint"}`);
