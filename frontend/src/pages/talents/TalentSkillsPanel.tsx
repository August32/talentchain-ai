import {
  AlertTriangle,
  Award,
  BookOpen,
  CheckCircle2,
  Plus,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  Select,
  SkeletonBlock,
} from '@/components/ui';
import {
  canReviewSubmittedRecord,
  classifyTalentError,
  createTalentIdempotencyKey,
  formatEvidenceSourceLabel,
  formatSnapshotDate,
  talentsM6Api,
  type SkillTagOut,
  type TalentEvidence,
  type VerifiedTalentSkill,
} from '@/services/talents';
import { useAuthStore } from '@/stores/authStore';

function formatReviewStatus(status: 'pending' | 'approved' | 'rejected'): {
  label: string;
  tone: 'warning' | 'success' | 'danger';
} {
  switch (status) {
    case 'approved':
      return { label: '已批准生效', tone: 'success' };
    case 'rejected':
      return { label: '已驳回（不作为事实）', tone: 'danger' };
    default:
      return { label: '待复核（审核前不作为事实）', tone: 'warning' };
  }
}

function formatReviewRecord(rec: Record<string, unknown>): {
  statusLabel: string;
  note: string;
  timeText: string;
} {
  const rawStatus = typeof rec.status === 'string' ? rec.status : '';
  const statusLabel =
    rawStatus === 'approved'
      ? '复核批准'
      : rawStatus === 'rejected'
        ? '复核驳回'
        : '状态更新';
  const note =
    typeof rec.note === 'string' && rec.note.trim()
      ? rec.note.trim()
      : typeof rec.reason === 'string' && rec.reason.trim()
        ? rec.reason.trim()
        : '无补充说明';
  const rawTime =
    typeof rec.reviewed_at === 'string'
      ? rec.reviewed_at
      : typeof rec.created_at === 'string'
        ? rec.created_at
        : '';
  const timeText = rawTime ? formatSnapshotDate(rawTime) : '';
  return { statusLabel, note, timeText };
}

export function TalentSkillsPanel({
  talentId,
  talentName,
}: {
  talentId: number;
  talentName: string;
}) {
  const user = useAuthStore((s) => s.user);
  const canManage = user?.role_code === 'hr' || user?.role_code === 'admin';

  const [skills, setSkills] = useState<VerifiedTalentSkill[]>([]);
  const [tags, setTags] = useState<SkillTagOut[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [notConnected, setNotConnected] = useState(false);
  const [authRevokedMsg, setAuthRevokedMsg] = useState<string | null>(null);

  // Create skill form
  const [tagId, setTagId] = useState('');
  const [originalLabel, setOriginalLabel] = useState('');
  const [proficiencyInput, setProficiencyInput] = useState('');
  const [sourceType, setSourceType] =
    useState<TalentEvidence['source_type']>('archive');
  const [sourceIdInput, setSourceIdInput] = useState(String(talentId));
  const [sourceVersionInput, setSourceVersionInput] = useState('1');
  const [evidenceLabel, setEvidenceLabel] = useState('');
  const [evidencePageInput, setEvidencePageInput] = useState('');
  const [evidenceExcerpt, setEvidenceExcerpt] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [createKey, setCreateKey] = useState<string | null>(null);

  // Review state per skill id
  const [reviewNotes, setReviewNotes] = useState<Record<number, string>>({});
  const [reviewKeys, setReviewKeys] = useState<Record<number, string>>({});
  const [reviewingId, setReviewingId] = useState<number | null>(null);
  const [reviewError, setReviewError] = useState<string | null>(null);
  const [conflictNotice, setConflictNotice] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    setNotConnected(false);
    setAuthRevokedMsg(null);
    setReviewError(null);

    const [skillsRes, tagsRes] = await Promise.allSettled([
      talentsM6Api.listTalentSkills(talentId),
      talentsM6Api.listSkillTags(),
    ]);

    if (tagsRes.status === 'fulfilled') {
      setTags(tagsRes.value);
      setTagId((prev) =>
        prev || (tagsRes.value[0] ? String(tagsRes.value[0].id) : ''),
      );
    }

    if (skillsRes.status === 'fulfilled') {
      setSkills(skillsRes.value);
    } else {
      const classified = classifyTalentError(skillsRes.reason);
      if (
        classified.kind === 'forbidden' ||
        classified.kind === 'unauthorized'
      ) {
        setSkills([]);
        setAuthRevokedMsg(classified.message);
      } else if (classified.kind === 'not_found') {
        setSkills([]);
        setNotConnected(true);
        setErrorMsg('人才技能审核接口尚未接通联调，待后端开放后即可查看与维护。');
      } else {
        setSkills([]);
        setErrorMsg(classified.message);
      }
    }

    setLoading(false);
  }, [talentId]);

  // 切号或切换人才时立即清空旧数据并重新鉴权加载
  useEffect(() => {
    setSkills([]);
    setFormError(null);
    setFormSuccess(null);
    setConflictNotice(null);
    setReviewError(null);
    setSourceIdInput(String(talentId));
    void loadAll();
  }, [loadAll, talentId, user?.id]);

  const tagMap = useMemo(() => {
    const map = new Map<number, SkillTagOut>();
    for (const t of tags) {
      map.set(t.id, t);
    }
    return map;
  }, [tags]);

  const handleCreateSkill = async () => {
    if (!canManage) return;
    setFormError(null);
    setFormSuccess(null);
    setConflictNotice(null);

    const parsedTagId = Number(tagId);
    if (!Number.isInteger(parsedTagId) || parsedTagId <= 0) {
      setFormError('请先选择对应的标准技能标签。');
      return;
    }
    if (!originalLabel.trim()) {
      setFormError('请填写履历或测评中的技能原始表述。');
      return;
    }

    let proficiency: number | null = null;
    if (proficiencyInput.trim() !== '') {
      const num = Number(proficiencyInput.trim());
      if (!Number.isFinite(num) || num < 0 || num > 100) {
        setFormError('熟练度需留空（未评分）或填写 0～100 之间的有效数值。');
        return;
      }
      proficiency = num;
    }

    const parsedSourceId = Number(sourceIdInput);
    const parsedSourceVersion = Number(sourceVersionInput);
    if (
      !Number.isInteger(parsedSourceId) ||
      parsedSourceId <= 0 ||
      !Number.isInteger(parsedSourceVersion) ||
      parsedSourceVersion < 1
    ) {
      setFormError('请填写有效的来源编号与来源版本号。');
      return;
    }
    if (!evidenceLabel.trim() || !evidenceExcerpt.trim()) {
      setFormError('请补充来源标题与原文定位摘录，缺证据不可登记技能。');
      return;
    }

    let page: number | null = null;
    if (evidencePageInput.trim() !== '') {
      const parsedPage = Number(evidencePageInput.trim());
      if (!Number.isInteger(parsedPage) || parsedPage < 1) {
        setFormError('页码需为大于 0 的整数，或留空。');
        return;
      }
      page = parsedPage;
    }

    const key = createKey ?? createTalentIdempotencyKey(`skill-${talentId}`);
    if (!createKey) setCreateKey(key);

    setSubmitting(true);
    try {
      await talentsM6Api.createTalentSkill(
        talentId,
        {
          tag_id: parsedTagId,
          original_label: originalLabel.trim(),
          proficiency,
          evidence: {
            talent_id: talentId,
            source_type: sourceType,
            source_id: parsedSourceId,
            source_version: parsedSourceVersion,
            label: evidenceLabel.trim(),
            excerpt: evidenceExcerpt.trim(),
            page,
          },
        },
        key,
      );
      setCreateKey(null);
      setOriginalLabel('');
      setProficiencyInput('');
      setEvidenceLabel('');
      setEvidencePageInput('');
      setEvidenceExcerpt('');
      setFormSuccess(
        '已提交技能登记，当前状态为「待复核」，需由其他有权限人员复核批准后方可作为正式事实采信。',
      );
      await loadAll();
    } catch (err) {
      const classified = classifyTalentError(err);
      if (
        classified.kind === 'forbidden' ||
        classified.kind === 'unauthorized'
      ) {
        setSkills([]);
        setAuthRevokedMsg(classified.message);
        return;
      }
      if (classified.kind === 'conflict') {
        setCreateKey(null);
        setConflictNotice(classified.message);
        await loadAll();
        return;
      }
      setFormError(classified.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleReview = async (
    item: VerifiedTalentSkill,
    status: 'approved' | 'rejected',
  ) => {
    setReviewError(null);
    setConflictNotice(null);
    setFormSuccess(null);

    const guard = canReviewSubmittedRecord(
      item.skill.submitted_by,
      user?.id,
      canManage,
    );
    if (!guard.allowed) {
      setReviewError(guard.reason ?? '无权复核该条记录');
      return;
    }

    const note = (reviewNotes[item.skill.id] ?? '').trim();
    if (!note) {
      setReviewError('请先填写复核原因说明后再提交批准或驳回。');
      return;
    }

    const key =
      reviewKeys[item.skill.id] ??
      createTalentIdempotencyKey(`skill-rev-${item.skill.id}-${status}`);
    if (!reviewKeys[item.skill.id]) {
      setReviewKeys((prev) => ({ ...prev, [item.skill.id]: key }));
    }

    setReviewingId(item.skill.id);
    try {
      await talentsM6Api.reviewTalentSkill(
        talentId,
        item.skill.id,
        { status, note },
        item.skill.row_version,
        key,
      );
      setReviewNotes((prev) => ({ ...prev, [item.skill.id]: '' }));
      setReviewKeys((prev) => {
        const next = { ...prev };
        delete next[item.skill.id];
        return next;
      });
      setFormSuccess(
        status === 'approved'
          ? `已完成技能「${item.skill.original_label}」复核批准，现作为正式事实采信。`
          : `已驳回技能「${item.skill.original_label}」，该记录不作为事实采信。`,
      );
      await loadAll();
    } catch (err) {
      const classified = classifyTalentError(err);
      if (
        classified.kind === 'forbidden' ||
        classified.kind === 'unauthorized'
      ) {
        setSkills([]);
        setAuthRevokedMsg(classified.message);
        return;
      }
      if (classified.kind === 'conflict') {
        setReviewKeys((prev) => {
          const next = { ...prev };
          delete next[item.skill.id];
          return next;
        });
        setConflictNotice(
          '该技能记录已被他人更新，已为您刷新最新状态，请核对后再复核。',
        );
        await loadAll();
        return;
      }
      setReviewError(classified.message);
    } finally {
      setReviewingId(null);
    }
  };

  if (authRevokedMsg) {
    return (
      <div
        role="alert"
        className="flex items-start gap-2.5 rounded-xl border border-border bg-status-danger-bg px-4 py-3 text-xs text-status-danger"
      >
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
        <div>
          <div className="font-semibold">权限重验未通过 · 技能记录已隐藏</div>
          <p className="mt-0.5 leading-relaxed">{authRevokedMsg}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 text-xs">
      {/* 1. 头部与刷新 */}
      <section className="space-y-3 rounded-xl border border-border bg-surface p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-sm font-semibold text-primary">
            <Award className="h-4 w-4 text-accent" />
            <span>{talentName} · 技能明细、熟练度与审核留痕</span>
            {skills.length > 0 && (
              <Badge tone="accent" className="font-mono tabular-nums">
                {skills.length} 项
              </Badge>
            )}
          </div>
          <Button
            variant="secondary"
            size="sm"
            loading={loading}
            onClick={() => void loadAll()}
          >
            <RefreshCw className="h-3 w-3" />
            重新鉴权刷新
          </Button>
        </div>

        <p className="rounded-lg border border-border bg-elevated px-3 py-2 text-secondary">
          每项技能均须绑定本人档案、测评或培养来源证据；未评分保持留空，真实 0 分按实展示。新提交记录须经异人复核批准后方可作为正式事实。
        </p>

        {conflictNotice && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-lg border border-border bg-status-warning-bg px-3 py-2 text-status-warning"
          >
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{conflictNotice}</span>
          </div>
        )}

        {reviewError && <ErrorState message={reviewError} />}

        {formSuccess && (
          <div
            role="status"
            className="flex items-center gap-2 rounded-lg border border-border bg-status-success-bg px-3 py-2 text-status-success"
          >
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
            <span>{formSuccess}</span>
          </div>
        )}

        {loading ? (
          <div className="space-y-2.5" aria-label="正在加载技能记录">
            <SkeletonBlock className="h-24 w-full rounded-xl" />
            <SkeletonBlock className="h-24 w-full rounded-xl" />
          </div>
        ) : errorMsg ? (
          <ErrorState
            title={notConnected ? '技能审核接口待联调' : '加载技能记录失败'}
            message={errorMsg}
            onRetry={() => void loadAll()}
          />
        ) : skills.length === 0 ? (
          <EmptyState
            title="暂无可核验的技能登记记录"
            description="可在下方补充履历或测评中提取的技能原始表述与出处证据，提交后进入异人复核流程。"
          />
        ) : (
          <div className="space-y-3">
            {skills.map((item) => {
              const { skill, proficiency, evidenceValid, isFact, unverifiedReason } =
                item;
              const statusInfo = formatReviewStatus(skill.review_status);
              const tagInfo = tagMap.get(skill.tag_id);
              const guard = canReviewSubmittedRecord(
                skill.submitted_by,
                user?.id,
                canManage,
              );
              const reviewHistory = Array.isArray(skill.reviews)
                ? skill.reviews
                : [];

              return (
                <article
                  key={skill.id}
                  className="space-y-2.5 rounded-xl border border-border bg-elevated p-3.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-semibold text-primary">
                        {skill.original_label}
                      </span>
                      {tagInfo && (
                        <Badge tone="accent">
                          标准标签：{tagInfo.canonical_name}
                        </Badge>
                      )}
                      <Badge tone={statusInfo.tone}>{statusInfo.label}</Badge>
                      <Badge tone="neutral" className="font-mono tabular-nums">
                        v{skill.row_version}
                      </Badge>
                    </div>

                    <div className="flex items-center gap-1.5 font-mono tabular-nums">
                      {proficiency !== null ? (
                        <span className="inline-flex items-center gap-1 text-sm font-bold text-accent">
                          {isFact && (
                            <ShieldCheck className="h-3.5 w-3.5 text-status-success" />
                          )}
                          熟练度 {proficiency} 分
                        </span>
                      ) : (
                        <Badge tone="neutral">熟练度：未评分</Badge>
                      )}
                    </div>
                  </div>

                  {unverifiedReason && (
                    <div className="flex items-center gap-1.5 rounded-md bg-status-warning-bg px-2.5 py-1.5 text-[11px] text-status-warning">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>{unverifiedReason}</span>
                    </div>
                  )}

                  {/* 本人来源证据 */}
                  {evidenceValid ? (
                    <div className="rounded-lg border border-border bg-surface p-2.5 text-[11.5px]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <BookOpen className="h-3 w-3 text-accent" />
                        <Badge tone="accent">
                          {formatEvidenceSourceLabel(skill.evidence.source_type)}
                        </Badge>
                        <span className="font-medium text-primary">
                          {skill.evidence.label}
                        </span>
                        <Badge tone="neutral" className="font-mono tabular-nums">
                          来源 v{skill.evidence.source_version}
                        </Badge>
                        {skill.evidence.page !== null &&
                          skill.evidence.page !== undefined && (
                            <span className="text-muted">
                              第 {skill.evidence.page} 页
                            </span>
                          )}
                      </div>
                      <p className="mt-1 leading-relaxed text-secondary">
                        {skill.evidence.excerpt}
                      </p>
                    </div>
                  ) : (
                    <div className="rounded-lg border border-border bg-status-danger-bg px-2.5 py-2 text-[11px] text-status-danger">
                      该条记录缺少本人有效来源证据，已屏蔽分值与事实采信。
                    </div>
                  )}

                  {/* 审核历史 */}
                  {reviewHistory.length > 0 && (
                    <div className="space-y-1 rounded-lg border border-border bg-surface/80 p-2.5 text-[11px]">
                      <div className="font-semibold text-secondary">
                        复核历史（{reviewHistory.length} 条）
                      </div>
                      {reviewHistory.map((rec, idx) => {
                        const formatted = formatReviewRecord(rec);
                        return (
                          <div
                            key={idx}
                            className="flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-1 text-secondary first:border-t-0 first:pt-0"
                          >
                            <span>
                              <strong className="text-primary">
                                {formatted.statusLabel}
                              </strong>
                              ：{formatted.note}
                            </span>
                            {formatted.timeText && (
                              <span className="font-mono text-muted tabular-nums">
                                {formatted.timeText}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* 待复核操作区（严格执行禁止自审） */}
                  {skill.review_status === 'pending' && (
                    <div className="space-y-2 rounded-lg border border-border bg-surface p-2.5">
                      {guard.allowed ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <Input
                            aria-label={`技能 ${skill.original_label} 复核原因`}
                            value={reviewNotes[skill.id] ?? ''}
                            onChange={(e) => {
                              const val = e.target.value;
                              setReviewNotes((prev) => ({
                                ...prev,
                                [skill.id]: val,
                              }));
                              setReviewKeys((prev) => {
                                const next = { ...prev };
                                delete next[skill.id];
                                return next;
                              });
                            }}
                            placeholder="填写复核原因（例如：已核对测评原件与履历表述一致）"
                            className="h-8 flex-1 text-xs"
                          />
                          <Button
                            variant="primary"
                            size="sm"
                            loading={reviewingId === skill.id}
                            onClick={() => void handleReview(item, 'approved')}
                          >
                            <CheckCircle2 className="h-3.5 w-3.5" />
                            复核批准
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            loading={reviewingId === skill.id}
                            onClick={() => void handleReview(item, 'rejected')}
                          >
                            <XCircle className="h-3.5 w-3.5 text-status-danger" />
                            驳回
                          </Button>
                        </div>
                      ) : (
                        <div className="flex items-center justify-between gap-2 text-[11px] text-secondary">
                          <span>{guard.reason}</span>
                          <Badge tone="neutral">禁止自审</Badge>
                        </div>
                      )}
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* 2. 提交新技能登记（仅 HR/管理员） */}
      {canManage ? (
        <section className="space-y-3 rounded-xl border border-border bg-elevated p-4">
          <div className="flex items-center gap-1.5 font-semibold text-primary">
            <Plus className="h-3.5 w-3.5 text-accent" />
            <span>登记人才技能与出处证据（提交后进入待复核）</span>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="mb-1 block font-medium text-secondary">
                关联标准标签
              </label>
              <Select
                aria-label="关联标准技能标签"
                value={tagId}
                onChange={(e) => {
                  setTagId(e.target.value);
                  setCreateKey(null);
                }}
                className="w-full text-xs"
              >
                <option value="">请选择标准标签</option>
                {tags.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.canonical_name}（{t.category}）
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-secondary">
                履历/测评原始表述
              </label>
              <Input
                aria-label="技能原始表述"
                value={originalLabel}
                onChange={(e) => {
                  setOriginalLabel(e.target.value);
                  setCreateKey(null);
                }}
                placeholder="例如：高可用微服务架构设计"
                className="w-full text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-secondary">
                熟练度（0～100，留空为未评分）
              </label>
              <Input
                aria-label="技能熟练度"
                value={proficiencyInput}
                onChange={(e) => {
                  setProficiencyInput(e.target.value);
                  setCreateKey(null);
                }}
                placeholder="留空表示未评分，0 表示真实零分"
                className="w-full text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-4 gap-3">
            <div>
              <label className="mb-1 block font-medium text-secondary">
                来源类型
              </label>
              <Select
                aria-label="证据来源类型"
                value={sourceType}
                onChange={(e) => {
                  setSourceType(
                    e.target.value as TalentEvidence['source_type'],
                  );
                  setCreateKey(null);
                }}
                className="w-full text-xs"
              >
                <option value="archive">人才档案</option>
                <option value="assessment">能力测评</option>
                <option value="training">培养记录</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block font-medium text-secondary">
                来源记录编号
              </label>
              <Input
                aria-label="证据来源编号"
                value={sourceIdInput}
                onChange={(e) => {
                  setSourceIdInput(e.target.value);
                  setCreateKey(null);
                }}
                className="w-full font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-secondary">
                来源版本
              </label>
              <Input
                aria-label="证据来源版本"
                value={sourceVersionInput}
                onChange={(e) => {
                  setSourceVersionInput(e.target.value);
                  setCreateKey(null);
                }}
                className="w-full font-mono text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-secondary">
                定位页码（可选）
              </label>
              <Input
                aria-label="证据定位页码"
                value={evidencePageInput}
                onChange={(e) => {
                  setEvidencePageInput(e.target.value);
                  setCreateKey(null);
                }}
                placeholder="例如：2"
                className="w-full font-mono text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block font-medium text-secondary">
                出处标题
              </label>
              <Input
                aria-label="证据出处标题"
                value={evidenceLabel}
                onChange={(e) => {
                  setEvidenceLabel(e.target.value);
                  setCreateKey(null);
                }}
                placeholder="例如：2026Q4 架构能力测评报告"
                className="w-full text-xs"
              />
            </div>
            <div>
              <label className="mb-1 block font-medium text-secondary">
                原文摘录
              </label>
              <Input
                aria-label="证据原文摘录"
                value={evidenceExcerpt}
                onChange={(e) => {
                  setEvidenceExcerpt(e.target.value);
                  setCreateKey(null);
                }}
                placeholder="摘录可佐证该技能与熟练度的原文句段"
                className="w-full text-xs"
              />
            </div>
          </div>

          {formError && <ErrorState message={formError} />}

          <div className="flex justify-end">
            <Button
              variant="primary"
              size="sm"
              loading={submitting}
              disabled={notConnected}
              onClick={() => void handleCreateSkill()}
            >
              <Plus className="h-3.5 w-3.5" />
              提交技能登记
            </Button>
          </div>
        </section>
      ) : (
        <div className="flex items-center justify-between rounded-xl border border-border bg-elevated px-4 py-3 text-secondary">
          <span>当前账号为只读查看模式，技能登记与复核由人事专员或管理员操作。</span>
          <Badge tone="neutral">只读权限</Badge>
        </div>
      )}
    </div>
  );
}
