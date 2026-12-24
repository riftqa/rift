# Architecture Decision Records

Source: RFC-0001 §18. All decisions below are **Accepted** as part of the v1.0 architecture baseline.

| ADR | Decision | Status |
|---|---|---|
| ADR-001 | Separate the Framework from the Project Test Repository | Accepted |
| ADR-002 | TypeScript-first | Accepted |
| ADR-003 | Scenario → Capability → Recipe | Accepted |
| ADR-004 | Recipe is the single source of trusted execution knowledge | Accepted |
| ADR-005 | YAML as the structured scenario representation | Accepted |
| ADR-006 | Gherkin as an optional import/export format | Accepted |
| ADR-007 | L0–L3 progressive retrieval | Accepted |
| ADR-008 | Candidate-first knowledge evolution | Accepted |
| ADR-009 | Separate Lifecycle from Health | Accepted |
| ADR-010 | Semantic Locator | Accepted |
| ADR-011 | Recipe → Compiler → DAG → Runner | Accepted |
| ADR-012 | Runner Adapter Contract | Accepted |
| ADR-013 | Zero LLM by default for regression | Accepted |
| ADR-014 | Start with SQLite + JSON/YAML + Markdown | Accepted |
| ADR-015 | Security mechanisms are part of Core | Accepted |
| ADR-016 | Web first; prove RSI first, then extend to other platforms | Accepted |

Detail and rationale live in `docs/RFC/RFC-0001.md`; individual ADR files will be split out when a decision is revisited.
