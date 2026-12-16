# M7 backend progress

Task: S7-01 only. Baseline d0b4b9d. S7-03 remains gated.

## Initial contract proposals (coordinator owns implementation)

1. Persist immutable per-question grading reports: AssessmentTask needs current_report_version plus report snapshots (assessment/paper version, frozen question/rubric/answer, scores, dimension aggregation, evidence quotes, model/template versions, reviewer and timestamp). ScoreReview currently stores only aggregate scores/basis/reviewer and cannot durably preserve question_idx/evidence_quote or original rubric. Prefer append-only report model plus ScoreReview report references; no opaque repurposing of unrelated tables.
2. Approval dispatch must freeze paper_version_id, snapshot content_hash and duration in the draft payload, compare them at execution/replay, prohibit self review and retain independent HR approval. Existing dispatch checks only draft/status and may change title/duration. Add paper_version_id to AssessmentGenerateRequest as agreed in README. Worker will not edit shared schema/workflow.
3. Deadline worker: invoke a worker-owned timeout handler on assigned started tasks using persisted deadline_at; claim submission with CAS and grade stored answers once. Browser refresh alone is insufficient for automatic timeout when offline. Coordinator owns workers and infrastructure.
4. Durable idempotency for question/paper writes requires shared receipt model or an approved existing execution receipt adapter (operation/key/actor/payload hash/result, unique operation+actor+key). Do not store idempotency keys in question reason/source or paper titles.

Initial inspection: existing generate does not bind PaperVersion, repeats bank questions, submit has a 30-second grace and overwrites submitted timestamp, no answer save endpoint, no durable report history. Existing Models and all shared assets remain read-only. No services started, external calls or fees.

## Checkpoint 1

Implemented bank.py immutable question versions and paper freeze (normalized duplicate stems and required-dimension validation); not registered write routes until durable idempotency adapter is agreed. Implemented GET session / PUT answers with owner and field checks, persisted deadline and row-version CAS. Shared Schema/Models/router untouched.

Validation: first focused run 10 passed / 1 failed (SQLite reload omitted UTC offset in session response). Fixed UTC normalization, added frozen old-answer test; S7-01 rerun 3 passed. First ruff failed on one long line and then test import ordering; corrected, full Ruff passed before final field guard. Full pytest in progress; not claiming success. Earlier shell read used missing root README, corrected to handoff README; Windows rg wildcard operands were corrected to explicit paths. One edit command used backend-prefixed paths from backend cwd and made no changes; rerun with repository cwd.

Additional integration proposal: coordinator must register GET session / PUT answers in approved OpenAPI endpoint drift list and review generated response documentation. PUT answers currently uses expected_version CAS, with no durable Idempotency-Key replay yet. Do not call this S7-01 acceptance or enable new write workflows until proposals resolved. Remaining worker scope: version-bound generate, strict timeout submission claim/grading recovery, evidence-based per-item grading and independent appended review.

## Checkpoint 2 (supersedes idempotency proposal 4)

Existing TalentMutationReceipt + Intent pattern was found in M6 services; reused without editing Models. Question create/update and paper create now persist receipts with the mutation, reject key reuse with changed payload, reauthorize replay and return frozen versions. Exposed planned questions GET/POST/PUT and papers POST/GET in owned router. Coordinator must approve endpoint drift additions. Bank access conservatively requires HR identity; custom question-bank management capability/scope remains a coordinator contract decision. Answers PUT still CAS-only; durable same-key replay to be completed.

Objective choice grading now rejects malformed prose and multiple answers for single choice; weighted aggregation primitive added with deterministic checks. No change to shared schemas/prompts/approvals. Full test process started before these later changes; its outcome must not be claimed as final-head coverage. Final focused rerun follows.

## Checkpoint 3

Answers PUT now requires Idempotency-Key and atomically persists a TalentMutationReceipt with CAS answers. Replays reauthorize and cannot overwrite newer answers. Question If-Match uses quoted HTTP version syntax. Question receipt replay preserves original row_version rather than pairing old payload with current precondition.

Latest focused validation: 14 passed (S7-01 + legacy exam/training), 39.54s; final formatting and Ruff passed. Prior full run has at least one failure and is still running; exact failure to be recorded at completion. Five new tests cover duplicate/missing coverage, refresh/CAS/deadline/idempotency, immutable frozen answers after bank edit, objective score/weighted dimensions, bank receipt conflict and employee denial. No fees; no external provider or infrastructure run.

## Coordinator action required: endpoint drift

`uv run pytest tests/test_standard_contracts.py -q`: 8 passed / 1 failed, 18.20s. Failure `test_lite_operations`: owned assessment router now adds approved planned routes but shared incremental allowlist has not been updated. Exact additions: GET/POST /api/v1/questions; PUT /api/v1/questions/{id}; POST /api/v1/papers; GET /api/v1/papers/{id}; GET /api/v1/assessments/{id}/session; PUT /api/v1/assessments/{id}/answers. Coordinator should inspect OpenAPI/headers/response schemas then update approved incremental list, retaining Lite64 fixture unchanged. Worker did not modify shared test or snapshots.

Deduplication also rejects distinct versions of the same question identity even when stems differ. Existing started sessions without deadline_at derive it from original started_at, never from refresh time. S7-01 remains incomplete: version-bound generation/approval execution, offline timeout claim and durable per-item score/review reports are not implemented in this checkpoint. Existing submit's grace/relay behavior remains outstanding and is not represented as accepted M7 behavior.
