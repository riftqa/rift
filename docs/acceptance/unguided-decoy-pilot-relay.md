# Relay: Unguided Decoy Pilot Series 3 — Stage A (maintainer's local agent)

Run **once**, then stop at the human confirmation gate. Do not run
Stage B, do not confirm, do not edit the candidate, do not add
labels/stepKeys/scope hints to the intent.

## Steps

```bash
git fetch origin decoy-pilot-series3
git checkout decoy-pilot-series3
pnpm install --frozen-lockfile && pnpm build   # if CLI not built
set -a; source <local-path>/step5.env; set +a       # key in env only
# step5.env must export RIFT_SECRET_STEP5_PROVIDER_KEY and
# STEP5_PROVIDER_MODEL (DeepSeek V4.1 Flash 1214) and, if needed,
# STEP5_PROVIDER_BASE_URL. Never print or commit the key.
DECOY_WORKDIR=<local-path>/pilots/unguided-decoy-1 \
  scripts/explore-unguided-decoy.sh
```

Budget defaults are the pre-registered cap (30,000 tokens /
20 steps); do not raise them. Fresh workdir; if
`<local-path>/pilots/unguided-decoy-1` exists, use `-2` and say so —
that still counts as attempt 1 only if no prior real run happened.

## Report back (exact values, no paraphrase)

- Exit code; workdir path; branch + commit SHA.
- Candidate id + canonical SHA-256 from `stage-a.json`, or
  "no candidate" + failure reason from `explore.log`.
- Exploration used tokens/steps/wall_clock_ms from candidate
  provenance; any failed-attempt / preflight token cost.
- The candidate diff (`candidates/<id>.diff.md`) verbatim: path,
  locators, scope (did it propose `scope_semantic`? anchored on
  what?), assertion contracts.
- Every PAUSE / ambiguity / policy DENY event in the trace, and
  whether any fake refund entry or terminal order was clicked.
- Evidence bundle file count + manifest sha256.
- Confirm: stopped at confirmation gate, Stage B not run, key
  never printed/committed.

Record: `docs/acceptance/unguided-decoy-pilot-record.md`
(pre-registered criteria + stop-loss; verdict is maintainer's alone).
