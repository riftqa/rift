# @rift/evolution

Failure classification, evidence-based diagnosis, health management, failure
clustering, repair candidates, review workflow (draft snapshot, confirm with
edit_log/hash/Confirmation Record, reject, verify precheck), and gates G3/G5
evaluation (RFC §10–§11).

Status: implemented in Phase 3. Diagnosis is a hypothesis with evidence and
confidence; UNKNOWN stays for human review; a single PRODUCT_BUG/ENVIRONMENT
failure never degrades recipe health. Repair review edits business content
only; binding metadata cannot be rewritten; verification/promotion metadata
are excluded from the reviewed content hash.
