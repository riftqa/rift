# @rift/runner-web

Web adapter over the agent-browser CLI subprocess (binary from
`RIFT_AGENT_BROWSER_BIN`, default `agent-browser`; no SDK dependency).
Semantic locators are uniqueness-checked in scope before acting —
ambiguity fails the step, never clicks the first match (RFC §4.4/G1).

Status: Phase 1 implemented. Playwright fallback remains a §6.6 option.
