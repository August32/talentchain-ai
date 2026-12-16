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

## Validation closeout / checkpoint delivery

Code checkpoint a0a2751 (8 owned files; no shared assets edited). Final-head `uv run ruff check .` passed. Final S7-01 `uv run pytest tests/standard/S7-01 -q`: 6 passed / 1 upstream warning, 16.02s. Previous joint S7-01 + legacy exam/training: 14 passed, 39.54s, before last dedup identity/backfill additions.

Full `uv run pytest -q`: **676 passed / 29 skipped / 3 failed**, 864.84s. This was a mixed-version run: started before subsequent edits and therefore is not final-head coverage. Failures:
- S7-01 resume test: old loaded route called newly imported save_answers without key, TypeError. Continuing edits during full validation was a worker validation error. Final-head focused 6 tests subsequently passed with matched route/service and required key. First earlier focused UTC-offset failure remains separately recorded above.
- tests/test_core.py::test_live_four_db_infrastructure_probe: MySQL unreachable; PG and Redis also refused connections. Infrastructure was not started per worker boundary; no test weakened/skipped and no infrastructure success claimed.
- tests/test_standard_contracts.py::test_lite_operations: unregistered incremental endpoints (initial full process saw session/answers; fresh contract test saw all seven). Coordinator approval/list update required. Lite64 retained unchanged.

29 conditional skips and infrastructure failure remain unaccepted; no paid/external provider calls, service lifecycle operations, migrations, production changes or pushes. Evidence is terminal results and this persisted record, not real-provider/model-quality/production evidence. No final-head full green claim.

S7-01 NOT complete and NOT ready for joint acceptance. Next coordinator-dependent work: immutable per-question reports/review payload storage, frozen approval input verification, shared generate paper_version_id, timeout worker integration and approved OpenAPI list. Worker continuation scope is recorded above; S7-03 has not begun. This checkpoint is delivered to make shared-contract changes concrete and reviewable, not to request repeated user authorization.

## S7-01 continuation after ca494e2

Shared ca494e2 verified already present (no repeat cherry-pick). Added owned reports.py for immutable per-item original and appended review reports, frozen-source rechecks and current field authorization. Generate binds PaperVersion and dispatch id/hash/duration. Submit uses CAS durable answer claim then locked recoverable grading; late manual requests ignore unsaved client answers. Added process_due(mysql_factory, pg_factory, limit=16) for coordinator scheduling, with active account/current epoch/scope checks and stored answers only. Real subjective calls require an M4 execution adapter; no ungoverned paid fallback.

First continuation focused diagnostic: 9 passed in 21.81s. No edits during this test run. Further source/version and profile evidence review fixes follow before final-head validation. Review GET/POST endpoints now need coordinator incremental allowlist registration. PG0011 not migrated by worker. Original full failures remain above.

Coordinator review follow-up: report comparisons now use immediately previous version. Review conservatively supersedes pending source-assessment level suggestions and training dispatch drafts before committing the new PG report (if PG fails, recomputation is required, never old advice left pending). Coordinator still must add source_report_version execution guards to shared LevelPayload/DispatchPayload and deferred S3 workflow execution for approved-but-not-effective/reissued historical drafts; worker does not edit shared approval/task execution code. Review GET/POST incremental endpoint registration required. Subjective model fields must reveal both answers_json and questions_snapshot (frozen stem/reference/rubric are embedded there); missing model field permission fails closed. Timeout worker uses the same access_policy_enabled setting as API; coordinator scheduling must preserve that policy mode.

Continuation joint diagnostics: S7-01 13 tests passed; legacy exam/training total 17 passed / 5 failed (50.82s). Four failures are old assigned fixtures with no PaperVersion, rejected 409 under the newly approved freeze gate; these old tests were not weakened or edited. Fifth was worker-caused regression: training imports Paper from assessment_analyst and lacks required rubric in its mock quiz. Fixed by preserving legacy Paper defaults and introducing a separate strict AssessmentPaper for M7 generated outputs, without editing training scope. Rerun follows. This failure is preserved, not presented as a fixture-only failure.

Stable diagnostic after compatibility fix: Ruff passed; S7-01 plus legacy training quiz regression **14 passed**, 34.50s, no edits during test process. Four legacy unversioned exam fixtures remain intentionally rejected and unchanged. Coordinator requested no duplicate full-suite run here: next full run/real services/browser are centralized in main tree. Last source review found optional-relay failure text mutated AssessmentTask after profile capture; removed that task mutation (audit retained) to keep profile source row_version current. Review now displays latest score/basis and clears stale suggested_level while preserving immutable original report. Final focused validation follows after shared guard merge.

## Final S7-01 worker delivery (joint acceptance pending)

Owned implementation commit **e9012aa**. Shared guard 9212e9b cherry-pick initially conflicted because it also contains frontend edits absent from this backend tree and appended backend tests. Resolved by taking coordinator backend test additions, retaining this tree's frontend HEAD, and applying only the backend guard/tests as **248b0de**. Main already owns 9212e9b: do not cherry-pick 248b0de back into main; integrate e9012aa and this progress closeout only.

Frozen final-head validation (no code edits during process):
- backend `uv run ruff check .`: passed.
- backend `uv run pytest tests/standard/S7-01 tests/test_assessment_m7_dispatch.py tests/test_exam_training.py::test_training_checkin_quiz_and_growth_are_owned_and_idempotent -q --tb=short`: **26 passed**, 1 upstream warning, 30.18s.
- `git diff --check`: passed before implementation commit; working tree clean before this documentation update.

Assertions cover versioned bank immutability/dedup/coverage, answer CAS/idempotency/clock recovery, generated frozen id/hash with independent HR approval, report immutable update/delete rejection, original rubric/answer retention, two independent reviews v1->v2->v3 with previous-version comparison, pending stale advice superseded, shared execution guard rejecting old/missing report versions, original source revocation, timeout stored-answer scoring, durable failed-grade claim/retry with one report, disabled account rejection, late manual unsaved-answer rejection, legacy training quiz compatibility. No real MySQL/PG concurrent timeout/manual contest was run by worker; main must validate with its infrastructure. Direct assigned fixtures are synthetic service tests, not full dispatch-chain evidence; separate generate/HR approval test covers that chain in isolated API/SQLite.

Owned files: assessment_service.py; assessments.py; assessment_analyst.py; assessments/{sessions,reports,timeout}.py; prompts/assessment_m7_{generate,grade}.yaml; tests/standard/S7-01/test_sessions.py; this progress log. Timeout adapter exposed as requested; worker scheduling file belongs to coordinator and was not edited. New review endpoints GET/POST /api/v1/assessments/{id}/reviews require main incremental registration. Source-based level/training relay drafts carry source_report_version=1; revised reports clear stale suggested_level, supersede pending old advice, and shared 9212e9b blocks old approved/reissued inputs at execution. Reviews update current radar/profile evidence, retain immutable historical reports and do not alter formal talent_level.

Outstanding joint work: main registers review endpoints, integrates worker scheduling, runs actual --once/real concurrency and FastAPI+Edge joint checks, updates old unversioned fixtures without weakening freeze gate and runs one stable full suite. Per coordinator instruction, worker did not repeat the 14-minute full suite across trees. Original 676/29/3 full outcome and diagnostic failures remain recorded, never relabeled green. Real provider/model quality, 660 frozen evaluation, production concurrency are not accepted. No services started/stopped, migrations, paid/external calls or pushes from this worker. **S7-03 remains unstarted; await explicit joint gate.**

## Opt-in actual MySQL/PG concurrency test preparation

Added owned `backend/tests/standard/S7-01/test_live_databases.py`, gated by `TC_ASSESSMENT_LIVE=1`. Coordinator must start Core before execution. It validates Standard targets, creates exclusively owned random MySQL database + PG schema `tc_m7_race_<uuid>`, creates ORM metadata only there, and routes both session factories into those namespaces. `process_due` therefore cannot enumerate business assessments. SkillComponent is isolated too: expected one grading invocation; no shared counter is reset/decremented. CREATE SCHEMA/database privileges are required and have NOT been verified; insufficient privilege is an explicit test failure with no shared-table fallback.

Actual contenders invoke real task+submit and process_due through independent MySQL/PG sessions, synchronized at the real task entry. Stored answer B and late manual input A must yield B/zero score; assertions require exactly one AssessmentReport, one assessment_completed GrowthEvent, unchanged formal L2, one isolated skill call, stable submitted_at and idempotent replay. This is a synthetic preassigned test specifically for concurrency, not an approval-chain/browser/provider test. Legacy self scope is exercised identically for both contenders; it is not new AccessService policy-concurrency evidence.

Model structured/embed/stream entry points are forbidden; Redis/vector use fails if attempted; only optional talent-index transport is suppressed (expected one invocation), not grading/locking/report/profile/event persistence. On completion or failure, contender tasks are cancelled/joined before cleanup; only successfully created exact random namespaces are dropped, absence checked, both cleanup paths attempted and failures reported as ExceptionGroup. No business records or shared counters are touched.

Preparation verification: full backend Ruff passed; git diff --check passed. `TC_ASSESSMENT_LIVE=0 uv run pytest tests/standard/S7-01/test_live_databases.py -q`: **1 skipped**, 0.14s, intentional opt-out. **Real database race NOT RUN / NOT PASSED here**; worker did not start infrastructure, issue database DDL, invoke providers or rerun the full suite. Coordinator execution command after Core and sufficient namespace privileges: `TC_ASSESSMENT_LIVE=1 uv run pytest tests/standard/S7-01/test_live_databases.py -q`. S7-03 remains gated.

## S3 history-read regression fix during coordinator full run

Adjusted only owned assessment_service.py and assessment_analyst.py. `task(start=True)` now requires frozen paper only when actually starting the owner's assigned, unstarted employee assessment; old completed history and non-owner authorized assigned reads retain original S3 field filtering without starting a timer. Deadline backfill is limited to bound paper versions. `protected_assessment_out` still revalidates any existing paper_version_id, and submit/review/answer-save retain mandatory frozen validation. No old history paper versions fabricated and no S3 assertions edited.

Subjective grading checks model-field reveal for answers_json and questions_snapshot before testing rubric completeness. Hidden legacy answers therefore produce 403 and no model call instead of leaking through a rubric-error 400.

Frozen validation, no edits during process:
- backend `uv run ruff check .`: passed.
- backend `uv run pytest tests/standard/S3-01/test_access_services.py tests/standard/S7-01 -q --tb=short`: **48 passed / 1 skipped**, 1 upstream warning, 83.61s. Includes the unchanged original `test_assessment_fields_and_owner_actions_are_separate`; skip is coordinator-only live database test opt-in, not a removed assertion.
- git diff --check: passed.

Coordinator's main full suite remains separate; no full-suite or real-service repetition here. Coordinator reported live race success after isolated-namespace administrator setup; worker does not rebrand that as its own execution. No services started, no paid/external calls, no shared source or old tests modified. S7-03 remains gated pending coordinator failure closeout and joint acceptance.

## TC201 mixed generation and same-task E03 API chain

Generated papers with count >=3 now require both objective(single/multi) and scenario types after model output validation; missing either is AI_UPSTREAM_ERROR before freezing/dispatch. Controlled mock generation also includes both; preselected PaperVersion and pure-objective concurrency fixtures are unchanged. Generation prompt explicitly requests mixed coverage.

Extended original generation/frozen-approval test across L2 and L4: both assert mixed types, no employee access before approval, and each frozen QuestionVersion difficulty/snapshot matches the requested level. L2 continues the SAME task_id through initiator self-approval denial -> independent HR approval -> employee session -> versioned answer save -> refresh recovery with unchanged deadline -> submission -> first report -> initiator review denial -> third independent HR reviewer -> two report versions with identical original rubric/reference/answer, preserved original report and unchanged formal L2. Subjective mock criteria explicitly say controlled simulation pending manual review. Added two controlled output corruption tests rejecting all-single and all-scenario generation with no AssessmentTask persisted.

Stable verification (no edits during test process): backend Ruff passed; `uv run pytest tests/standard/S7-01 tests/standard/S3-01/test_access_services.py::test_assessment_fields_and_owner_actions_are_separate -q --tb=short`: **17 passed / 1 skipped**, 1 upstream warning, 36.23s. Skip remains real DB coordinator-only opt-in. No S3 assertion changes, no services, real provider calls, 660-set evaluation or full-suite duplication. Earlier history regression repair is separate commit 34c86e0; main should integrate it along with this mixed-generation/E03 increment after its stable full run. S7-03 remains gated.

## Final resume and preselected-paper guard closeout

Follow-up to 34c86e0: moved frozen validation into the common `start and owner and status == assigned` branch, covering both first start and resumed started sessions. Old completed history and non-owner authorized reads still retain S3 filtering. New regression proves an unversioned already-started own task gets 409 for session/detail/save/submit and does not gain a fabricated version, deadline or submission.

Preselected PaperVersion path now rejects empty/missing question metadata, any question with mismatched job_category/difficulty_level, or missing required job dimensions, with a regroup-paper message. Explicit valid pure-objective preselection remains supported; mixed-type enforcement remains only on newly generated papers. Added API cases for wrong category, wrong level, insufficient dimensions, missing source metadata and valid pure-objective selection.

Stable final-head validation, no edits during process: `uv run ruff check .` passed (last source static check used equivalent `uv run --project backend ruff check backend` from repository cwd); `git diff --check` passed. Backend `uv run pytest tests/standard/S3-01/test_access_services.py tests/standard/S7-01 -q --tb=short`: **57 passed / 1 skipped**, one upstream warning, 86.91s. Skip is the coordinator-only actual DB race opt-in, not an unverified success. Earlier mixed-paper/E03-only run was 17 passed / 1 skipped, 36.23s. Original shared S3 tests unchanged.

Main already integrated 34c86e0 per coordinator. Remaining worker integration is d66d252 (mixed generation + L2/L4 + same-task complete E03 chain) and this resume/preselection guard patch; do not reapply already-integrated shared guards/history repair. Main full 703/30/1 result and its subsequent reruns are coordinator evidence, not overwritten here. No services, migrations, provider calls or repeated full suite. S7-03 remains unstarted pending explicit coordinator joint gate.
