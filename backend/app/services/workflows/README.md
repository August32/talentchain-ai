# Standard M8 deterministic Dify workflow handoff

Import the three adjacent .yml files into three dedicated isolated tcstd_workflow
apps, publish them, and bind their immutable workflow UUIDs (not app IDs/latest).
Only the coordinator starts/configures this stack. No original D:/Dify instance
is modified. JSON is valid YAML; all definitions contain only start/code/end.

SkillComponent.config_json.workflow_bindings[workflow_uuid] must contain:
base_url=http://127.0.0.1:28088/v1, workflow_id=workflow_uuid, private api_key,
code (talent_monthly/department_training/policy_impact), deterministic=true,
definition_hash=definitions.definition_hash(code). This is the administrator's
attestation of the imported model-free graph. Never bind an unreviewed app.
The version freezes a binding hash, never its raw credentials. DSL hashes have
not changed since 7a12de0. Key/binding changes require a new platform version.

Worker integration is KIND=workflow_m8 and service.execute(ctx, task_id).
Rebuild original actor/auth_epoch/access_enabled/space. New tasks pin platform
version_no and remote workflow UUID. POST uses the fixed-version endpoint.
The bridge records workflow_started.external_run_id; timeout/crash never resends.
Reconcile performs GET only. Without a known external ID, keep unknown status.
Publish/disable/rollback require explicit confirmation; rollback affects new
runs only, with existing bindings retained for old tasks. Skill disable blocks
execution and protected run reading.

Monthly inputs: authorized scope statistics. Training inputs: selected talent
IDs with valid frozen/reviewed assessment reports; only versions and computed
gaps. Policy inputs: authorized current policy versions and bounded clauses.
Outputs must exactly match platform-owned draft rules and require HITL; there
is no direct merge/level/dispatch/approval/notification write.

PG ExecutionReceipt.result_ref is only workflow_message:<id> (under 512 chars).
The body is stored transactionally in a dedicated ChatMessage; run_view checks
ownership/source on every read. Generic talent-chat reads fail closed for this
session. Source invalidation clears the persisted draft. No migration needed.

Local controlled-transport tests and local DSL node execution are separate from
the coordinator's three real isolated Dify runs; do not combine the claims.
