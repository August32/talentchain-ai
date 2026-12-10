import {
  createColumnHelper,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from '@tanstack/react-table';
import {
  ArrowUpRight,
  Award,
  CheckCircle2,
  FileUp,
  MessageSquareText,
  Search,
  Sparkles,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type ChangeEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  FormattedMarkdownText,
  ModalDialog,
  SlideOverDrawer,
  ThinkingStepBar,
} from '@/components/ai/SSEComponents';
import { useUnifiedSSE } from '@/components/ai/useUnifiedSSE';
import { EChartBox } from '@/components/charts/EChartBox';
import { buildCapabilityRadarOption } from '@/components/charts/chartOptions';
import {
  Badge,
  Button,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Select,
  SkeletonBlock,
  Textarea,
  cn,
} from '@/components/ui';
import { authOrgApi, skillsHitlAdminApi, talentApi } from '@/services/api';
import { useAuthStore } from '@/stores/authStore';
import type {
  DepartmentOut,
  EducationLevel,
  PersonStatus,
  SemanticSearchHitItem,
  TalentDetailOut,
  TalentLevel,
  TalentListItemOut,
  UploadTaskProgressData,
} from '@/types';

const columnHelper = createColumnHelper<TalentListItemOut>();

const EDUCATION_OPTIONS: EducationLevel[] = ['博士', '硕士', '本科', '大专', '其他'];
const LEVEL_OPTIONS: TalentLevel[] = ['L1', 'L2', 'L3', 'L4', 'L5'];

const SEMANTIC_EXAMPLES = [
  '查找有政企大模型与 LangGraph 项目落地经验的骨干人才',
  '寻找具备政务数据治理与敏感字段脱敏经验的资深专家',
  '筛选硕士及以上学历且擅长 RAG 向量检索的青年高潜',
];

export function TalentsPage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const setPendingApprovalCount = useAuthStore((s) => s.setPendingApprovalCount);
  const setUnreadCount = useAuthStore((s) => s.setUnreadCount);
  const canEdit = user?.role_code === 'hr' || user?.role_code === 'admin';

  // Filters & table state
  const [departments, setDepartments] = useState<DepartmentOut[]>([]);
  const [talents, setTalents] = useState<TalentListItemOut[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [deptId, setDeptId] = useState<string>('');
  const [personStatus, setPersonStatus] = useState<string>('');
  const [education, setEducation] = useState<string>('');
  const [level, setLevel] = useState<string>('');
  const [keyword, setKeyword] = useState('');

  // Semantic search state
  const [semanticQuery, setSemanticQuery] = useState('');
  const [semanticHits, setSemanticHits] = useState<SemanticSearchHitItem[] | null>(null);
  const [semanticLoading, setSemanticLoading] = useState(false);
  const [semanticError, setSemanticError] = useState<string | null>(null);

  // Selected rows for multi-candidate RAG comparison
  const [selectedIds, setSelectedIds] = useState<number[]>([]);

  // Detail profile drawer
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailLoading, setDetailLoading] = useState(false);
  const [activeTalent, setActiveTalent] = useState<TalentDetailOut | null>(null);
  const [converting, setConverting] = useState(false);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [actionHasApprovalJump, setActionHasApprovalJump] = useState(false);

  // Level change HITL application modal
  const [levelModalOpen, setLevelModalOpen] = useState(false);
  const [targetLevel, setTargetLevel] = useState<TalentLevel>('L4');
  const [submittingLevel, setSubmittingLevel] = useState(false);

  // Batch upload drawer
  const [uploadOpen, setUploadOpen] = useState(false);
  const [uploadFiles, setUploadFiles] = useState<File[]>([]);
  const [uploadStatus, setUploadStatus] = useState<PersonStatus>('candidate_pool');
  const [uploadDeptId, setUploadDeptId] = useState<string>('2');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<UploadTaskProgressData | null>(null);

  // Single / Multi candidate RAG comparison drawer
  const [ragOpen, setRagOpen] = useState(false);
  const [ragTargetIds, setRagTargetIds] = useState<number[]>([]);
  const [ragQuestion, setRagQuestion] = useState(
    '请客观对比所选人才的技术优势、政企项目适配度与潜在培养风险',
  );
  const ragSSE = useUnifiedSSE();

  const fetchTalents = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const [deptRes, listRes] = await Promise.all([
        authOrgApi.listDepartments(),
        talentApi.list({
          page: 1,
          page_size: 50,
          dept_id: deptId ? Number(deptId) : undefined,
          person_status: (personStatus || undefined) as PersonStatus | undefined,
          highest_education: (education || undefined) as EducationLevel | undefined,
          talent_level: (level || undefined) as TalentLevel | undefined,
          keyword: keyword.trim() || undefined,
        }),
      ]);
      setDepartments(deptRes);
      setTalents(listRes.items);
      setTotal(listRes.total);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '加载人才档案列表失败');
    } finally {
      setLoading(false);
    }
  }, [deptId, education, keyword, level, personStatus]);

  useEffect(() => {
    void fetchTalents();
  }, [fetchTalents]);

  const handleOpenDetail = useCallback(async (talentId: number) => {
    setDetailOpen(true);
    setDetailLoading(true);
    setActionNotice(null);
    setActionHasApprovalJump(false);
    try {
      const detail = await talentApi.getDetail(talentId);
      setActiveTalent(detail);
    } catch {
      setActiveTalent(null);
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const handleSemanticSearch = async (queryOverride?: string) => {
    const q = (queryOverride ?? semanticQuery).trim();
    if (!q) {
      setSemanticHits(null);
      return;
    }
    if (queryOverride) {
      setSemanticQuery(queryOverride);
    }
    setSemanticLoading(true);
    setSemanticError(null);
    try {
      const res = await talentApi.semanticSearch({
        query: q,
        top_k: 6,
        person_status: (personStatus || null) as PersonStatus | null,
        dept_id: deptId ? Number(deptId) : null,
      });
      setSemanticHits(res.items);
    } catch (err) {
      setSemanticError(err instanceof Error ? err.message : '语义检索服务异常');
    } finally {
      setSemanticLoading(false);
    }
  };

  const toggleSelectRow = useCallback((id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }, []);

  const handleOpenRag = (ids: number[]) => {
    setRagTargetIds(ids);
    ragSSE.resetStreamState();
    setRagOpen(true);
  };

  const handleRunRag = () => {
    if (ragTargetIds.length === 0 || !ragQuestion.trim()) {
      return;
    }
    void ragSSE.startStreaming('/talents/rag/stream', {
      talent_ids: ragTargetIds,
      question: ragQuestion.trim(),
      session_id: null,
    });
  };

  const handleConvertInService = async () => {
    if (!activeTalent) return;
    setConverting(true);
    setActionNotice(null);
    setActionHasApprovalJump(false);
    try {
      const updated = await talentApi.update(activeTalent.id, {
        person_status: 'in_service',
        user_id: activeTalent.user_id ?? 200 + activeTalent.id,
      });
      setActiveTalent(updated);
      setActionNotice('已转为在职正式员工并绑定内部账号，向量标量元数据同步完成。');
      void fetchTalents();
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : '转正操作失败');
    } finally {
      setConverting(false);
    }
  };

  const handleOpenLevelModal = () => {
    if (!activeTalent) return;
    const currentIdx = LEVEL_OPTIONS.indexOf(activeTalent.talent_level);
    const nextDefault =
      currentIdx >= 0 && currentIdx < LEVEL_OPTIONS.length - 1
        ? LEVEL_OPTIONS[currentIdx + 1]
        : LEVEL_OPTIONS[Math.max(0, currentIdx - 1)];
    setTargetLevel(nextDefault);
    setLevelModalOpen(true);
  };

  const handleSubmitLevelChange = async () => {
    if (!activeTalent || targetLevel === activeTalent.talent_level) return;
    setSubmittingLevel(true);
    setActionNotice(null);
    setActionHasApprovalJump(false);
    try {
      const prevLevel = activeTalent.talent_level;
      const updated = await talentApi.update(activeTalent.id, {
        talent_level: targetLevel,
      });
      setActiveTalent(updated);
      setLevelModalOpen(false);
      setActionHasApprovalJump(true);
      setActionNotice(
        user?.role_code === 'hr'
          ? `已提交「${activeTalent.full_name}」职级调整申请（${prevLevel} → ${targetLevel}）。按政企“经办与复核分离”门禁，原档案保持 ${prevLevel} 不变，需切换【管理决策层（exec_demo）】或【系统管理员（admin_demo）】账号复核批准后生效。`
          : `已提交「${activeTalent.full_name}」职级调整申请（${prevLevel} → ${targetLevel}）。按“经办与复核分离（禁止自审自批）”门禁，请切换【管理决策层（exec_demo）】账号完成异人复核批准。`,
      );
      // 同步刷新左侧菜单待审批角标与顶栏小铃铛计数
      try {
        const [pendingRes, notifRes] = await Promise.all([
          skillsHitlAdminApi.listApprovals({ status: 'pending' }),
          authOrgApi.listNotifications(true),
        ]);
        setPendingApprovalCount(pendingRes.total);
        setUnreadCount(notifRes.unread_count);
      } catch {
        // ignore badge sync error
      }
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : '提交职级调整申请失败');
    } finally {
      setSubmittingLevel(false);
    }
  };

  const handleSoftDelete = async (talentId: number, name: string) => {
    if (!window.confirm(`确认将「${name}」档案移入软删除台账并同步移除 Milvus 检索向量？`)) {
      return;
    }
    try {
      await talentApi.remove(talentId);
      setDetailOpen(false);
      setSelectedIds((prev) => prev.filter((i) => i !== talentId));
      void fetchTalents();
    } catch {
      // ignore
    }
  };

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    setUploadError(null);
    if (picked.length > 20) {
      setUploadError('单次批量上传最多支持 20 份简历，请分批上传。');
      return;
    }
    setUploadFiles(picked);
  };

  const handleUploadSubmit = async () => {
    if (uploadFiles.length === 0) {
      setUploadError('请先选择至少 1 份简历文件（PDF / Word / TXT / 扫描图片）');
      return;
    }
    setUploading(true);
    setUploadError(null);
    setUploadProgress(null);
    try {
      const fd = new FormData();
      uploadFiles.forEach((f) => fd.append('files', f));
      fd.append('person_status', uploadStatus);
      if (uploadDeptId) fd.append('dept_id', uploadDeptId);

      const init = await talentApi.uploadResumes(fd);
      // 轮询异步解析任务进度
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const prog = await talentApi.getUploadTask(init.task_id);
        setUploadProgress(prog);
        if (prog.status === 'completed') {
          break;
        }
        await new Promise((r) => setTimeout(r, 450));
      }
      setUploadFiles([]);
      void fetchTalents();
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : '简历上传解析失败');
    } finally {
      setUploading(false);
    }
  };

  const handleSimulateDuplicateUpload = async () => {
    const fakeDupFile = new File(
      ['张伟 数字化研发部 高级工程师 6.5年经验'],
      '张伟_2026最新履历补充版.pdf',
      { type: 'application/pdf' },
    );
    setUploadFiles([fakeDupFile]);
    setUploadError(null);
  };

  const columns = useMemo(
    () => [
      columnHelper.display({
        id: 'select',
        header: () => <span className="sr-only">勾选</span>,
        cell: ({ row }) => {
          const id = row.original.id;
          const checked = selectedIds.includes(id);
          return (
            <input
              type="checkbox"
              aria-label={`选择 ${row.original.full_name}`}
              checked={checked}
              onClick={(e) => e.stopPropagation()}
              onChange={() => toggleSelectRow(id)}
              className="h-3.5 w-3.5 cursor-pointer rounded-sm border-border accent-accent"
            />
          );
        },
      }),
      columnHelper.accessor('full_name', {
        header: '姓名与身份',
        cell: ({ row }) => {
          const t = row.original;
          const age = t.birth_year ? 2026 - t.birth_year : null;
          return (
            <div className="min-w-[130px]">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-primary">{t.full_name}</span>
                <Badge
                  tone={t.person_status === 'in_service' ? 'accent' : 'neutral'}
                >
                  {t.person_status === 'in_service' ? '在职员工' : '外部储备'}
                </Badge>
              </div>
              <div className="mt-0.5 text-xs text-muted tabular-nums">
                {t.highest_education} · {t.work_years}年
                {age ? ` · ${age}岁` : ''}
              </div>
            </div>
          );
        },
      }),
      columnHelper.accessor('dept_name', {
        header: '部门与岗位快照',
        cell: ({ row }) => (
          <div className="min-w-[150px]">
            <div className="text-sm text-primary">
              {row.original.dept_name ?? '未分配部门'}
            </div>
            <div className="text-xs text-secondary">
              {row.original.job_name ?? '待定岗'}
            </div>
          </div>
        ),
      }),
      columnHelper.accessor('talent_level', {
        header: '能力职级 / 潜力',
        cell: ({ row }) => (
          <div className="flex items-center gap-1.5 tabular-nums">
            <Badge
              tone={
                row.original.talent_level === 'L4' ||
                row.original.talent_level === 'L5'
                  ? 'success'
                  : row.original.talent_level === 'L3'
                    ? 'accent'
                    : 'neutral'
              }
            >
              {row.original.talent_level}
            </Badge>
            <Badge
              tone={row.original.potential_grade === 'A' ? 'warning' : 'neutral'}
            >
              潜力 {row.original.potential_grade}
            </Badge>
          </div>
        ),
      }),
      columnHelper.display({
        id: 'skills',
        header: '核心 AI 画像技能标签',
        cell: ({ row }) => {
          const skills = row.original.profile_tags?.skills ?? [];
          return (
            <div className="flex max-w-[260px] flex-wrap gap-1">
              {skills.slice(0, 3).map((s) => (
                <span
                  key={s}
                  className="rounded-sm bg-subtle px-1.5 py-0.5 text-[11px] text-secondary"
                >
                  {s}
                </span>
              ))}
              {skills.length > 3 && (
                <span className="px-1 text-[11px] text-muted tabular-nums">
                  +{skills.length - 3}
                </span>
              )}
            </div>
          );
        },
      }),
      columnHelper.accessor('phone', {
        header: '脱敏联系方式',
        cell: (info) => (
          <span className="font-mono text-xs text-secondary tabular-nums">
            {info.getValue() ?? '-'}
          </span>
        ),
      }),
      columnHelper.display({
        id: 'actions',
        header: () => <span className="block text-right">操作</span>,
        cell: ({ row }) => (
          <div className="flex justify-end gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              onClick={(e) => {
                e.stopPropagation();
                void handleOpenDetail(row.original.id);
              }}
            >
              数字画像
            </Button>
          </div>
        ),
      }),
    ],
    [handleOpenDetail, selectedIds, toggleSelectRow],
  );

  const table = useReactTable({
    data: talents,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  const inServiceCount = useMemo(
    () => talents.filter((t) => t.person_status === 'in_service').length,
    [talents],
  );
  const backboneCount = useMemo(
    () =>
      talents.filter(
        (t) =>
          t.talent_level === 'L3' ||
          t.talent_level === 'L4' ||
          t.talent_level === 'L5',
      ).length,
    [talents],
  );

  const ragTargetNames = useMemo(() => {
    return ragTargetIds
      .map((id) => talents.find((t) => t.id === id)?.full_name ?? `档案#${id}`)
      .join('、');
  }, [ragTargetIds, talents]);

  return (
    <div className="space-y-5">
      {/* Cursor 杂志风页面头部 */}
      <PageHeader
        trace="agent :: archive_parser · milvus/col_talent_resumes (1024d)"
        title="人才档案与向量数字画像"
        subtitle={
          <>
            当前在库{' '}
            <span className="font-mono font-medium text-primary tabular-nums">
              {total}
            </span>{' '}
            份人才档案（在职{' '}
            <span className="font-mono text-primary tabular-nums">{inServiceCount}</span>{' '}
            / L3+ 核心骨干{' '}
            <span className="font-mono text-primary tabular-nums">{backboneCount}</span>
            ），列表联系方式已按角色域自动掩码。
          </>
        }
        actions={
          <>
            {selectedIds.length > 0 && (
              <Button
                variant="ink"
                onClick={() => handleOpenRag(selectedIds)}
              >
                <MessageSquareText className="h-3.5 w-3.5" />
                多候选人对比研判（
                <span className="font-mono tabular-nums">{selectedIds.length}</span>
                ）
              </Button>
            )}
            {canEdit && (
              <Button
                variant="primary"
                onClick={() => {
                  setUploadProgress(null);
                  setUploadError(null);
                  setUploadOpen(true);
                }}
              >
                <FileUp className="h-3.5 w-3.5" />
                批量上传简历解析
              </Button>
            )}
          </>
        }
      />

      {/* 贴边无套娃工作台主纸页：上方语义检索坞 + 中部筛选栏 + 下部高密度台账表合为一张纯净纸面 */}
      <div className="overflow-hidden rounded-lg border border-border bg-surface">
        {/* 1. 自然语言语义搜人 Composer 检索区 */}
        <div className="border-b border-border bg-elevated px-5 py-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative min-w-[300px] flex-1">
              <Sparkles className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-muted" />
              <Input
                value={semanticQuery}
                onChange={(e) => setSemanticQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleSemanticSearch();
                }}
                placeholder="输入自然语言开展 Milvus 向量语义搜人，如：查找有 3 年以上政企 AI 落地经验的骨干..."
                className="pl-9"
              />
            </div>
            <Button
              variant="ink"
              loading={semanticLoading}
              onClick={() => void handleSemanticSearch()}
            >
              <Search className="h-3.5 w-3.5" />
              语义搜人
            </Button>
            {semanticHits !== null && (
              <Button
                variant="ghost"
                onClick={() => {
                  setSemanticQuery('');
                  setSemanticHits(null);
                  setSemanticError(null);
                }}
              >
                <X className="h-3.5 w-3.5" />
                退出语义结果
              </Button>
            )}
          </div>

          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-xs">
            <span className="font-mono text-[11px] text-muted">examples ::</span>
            {SEMANTIC_EXAMPLES.map((ex) => (
              <button
                key={ex}
                type="button"
                onClick={() => void handleSemanticSearch(ex)}
                className="cursor-pointer rounded-xs border border-border bg-surface px-2 py-0.5 text-xs text-secondary transition-colors duration-150 hover:border-border-strong hover:text-primary"
              >
                {ex}
              </button>
            ))}
          </div>

          {semanticError && (
            <div className="mt-3">
              <ErrorState
                message={semanticError}
                onRetry={() => void handleSemanticSearch()}
              />
            </div>
          )}
        </div>

        {/* 语义命中结果：采用贴边 1px 十字网格行，拒绝卡片套卡片 */}
        {semanticHits !== null && (
          <div className="border-b border-border bg-surface">
            <div className="flex items-center justify-between border-b border-border-soft px-5 py-2 text-xs">
              <div className="flex items-center gap-2">
                <Badge tone="spectrum-read">VECTOR RECALL</Badge>
                <span className="font-medium text-primary">
                  按语义相似度降序召回{' '}
                  <span className="font-mono tabular-nums">{semanticHits.length}</span>{' '}
                  人
                </span>
              </div>
              <span className="font-mono text-[11px] text-muted">
                点击任意行打开全景画像抽屉
              </span>
            </div>

            {semanticHits.length === 0 ? (
              <EmptyState
                title="未检索到符合该语义条件的人才"
                description="可适当放宽学历或部门筛选条件，或上传新的候选人简历。"
              />
            ) : (
              <div className="grid grid-cols-1 divide-y divide-border-soft lg:grid-cols-2 lg:divide-x">
                {semanticHits.map((hit) => (
                  <div
                    key={hit.talent.id}
                    onClick={() => void handleOpenDetail(hit.talent.id)}
                    className="cursor-pointer px-5 py-3.5 transition-colors duration-150 hover:bg-elevated"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-primary">
                          {hit.talent.full_name}
                        </span>
                        <Badge tone="accent">{hit.talent.talent_level}</Badge>
                        <span className="text-xs text-secondary">
                          {hit.talent.dept_name} · {hit.talent.job_name}
                        </span>
                      </div>
                      <Badge tone="spectrum-grep" className="tabular-nums">
                        {hit.similarity_score}%
                      </Badge>
                    </div>
                    <div className="mt-1.5 space-y-0.5 text-xs leading-relaxed text-secondary">
                      {hit.matched_highlights.map((hl, i) => (
                        <p key={i} className="line-clamp-2">
                          {hl}
                        </p>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* 2. 结构化条件筛选栏 + 高密度人才台账表 */}
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-3">
          <Input
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="关键词筛选姓名 / 院校 / 技能..."
            className="w-56"
          />
          <Select
            aria-label="按在职状态筛选"
            value={personStatus}
            onChange={(e) => setPersonStatus(e.target.value)}
          >
            <option value="">全部人才状态</option>
            <option value="in_service">在职正式员工</option>
            <option value="candidate_pool">外部储备候选人</option>
          </Select>
          <Select
            aria-label="按部门筛选"
            value={deptId}
            onChange={(e) => setDeptId(e.target.value)}
          >
            <option value="">全部所属部门</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.dept_name}
              </option>
            ))}
          </Select>
          <Select
            aria-label="按学历筛选"
            value={education}
            onChange={(e) => setEducation(e.target.value)}
          >
            <option value="">全部学历</option>
            {EDUCATION_OPTIONS.map((edu) => (
              <option key={edu} value={edu}>
                {edu}
              </option>
            ))}
          </Select>
          <Select
            aria-label="按职级筛选"
            value={level}
            onChange={(e) => setLevel(e.target.value)}
          >
            <option value="">全部职级</option>
            {LEVEL_OPTIONS.map((lvl) => (
              <option key={lvl} value={lvl}>
                {lvl}
              </option>
            ))}
          </Select>

          {(keyword || deptId || personStatus || education || level) && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setKeyword('');
                setDeptId('');
                setPersonStatus('');
                setEducation('');
                setLevel('');
              }}
            >
              重置条件
            </Button>
          )}
        </div>

        {loading ? (
          <div className="space-y-3 p-5">
            <SkeletonBlock className="h-10 w-full" />
            <SkeletonBlock className="h-12 w-full" />
            <SkeletonBlock className="h-12 w-full" />
            <SkeletonBlock className="h-12 w-full" />
          </div>
        ) : errorMsg ? (
          <div className="p-5">
            <ErrorState message={errorMsg} onRetry={() => void fetchTalents()} />
          </div>
        ) : talents.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title="当前筛选条件下暂无人才档案"
              description="请尝试调整部门/职级筛选，或点击右上角批量上传简历进行 AI 自动建模入库。"
              actionLabel="重置全部筛选"
              onAction={() => {
                setKeyword('');
                setDeptId('');
                setPersonStatus('');
                setEducation('');
                setLevel('');
              }}
            />
          </div>
        ) : (
          <div className="w-full overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                {table.getHeaderGroups().map((hg) => (
                  <tr
                    key={hg.id}
                    className="border-b border-border bg-elevated font-mono text-[11px] font-medium text-muted"
                  >
                    {hg.headers.map((header) => (
                      <th key={header.id} className="px-5 py-2.5 whitespace-nowrap">
                        {header.isPlaceholder
                          ? null
                          : flexRender(
                              header.column.columnDef.header,
                              header.getContext(),
                            )}
                      </th>
                    ))}
                  </tr>
                ))}
              </thead>
              <tbody className="divide-y divide-border-soft">
                {table.getRowModel().rows.map((row) => {
                  const isChecked = selectedIds.includes(row.original.id);
                  return (
                    <tr
                      key={row.id}
                      onClick={() => void handleOpenDetail(row.original.id)}
                      className={cn(
                        'cursor-pointer transition-colors duration-150 hover:bg-elevated',
                        isChecked && 'bg-accent-subtle',
                      )}
                    >
                      {row.getVisibleCells().map((cell) => (
                        <td key={cell.id} className="px-5 py-3 align-middle">
                          {flexRender(
                            cell.column.columnDef.cell,
                            cell.getContext(),
                          )}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* 右侧宽幅人才数字画像抽屉 */}
      <SlideOverDrawer
        open={detailOpen}
        onClose={() => setDetailOpen(false)}
        title={
          activeTalent
            ? `${activeTalent.full_name} · 数字化人才全景画像`
            : '正在加载人才画像...'
        }
        subtitle={
          activeTalent
            ? `${activeTalent.dept_name ?? '未分配部门'} · ${activeTalent.job_name ?? '待定岗'} · ${activeTalent.highest_education}（${activeTalent.school_name ?? '高校'}）`
            : undefined
        }
        widthClass="max-w-3xl"
        footer={
          activeTalent ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => handleOpenRag([activeTalent.id])}
                >
                  <MessageSquareText className="h-3.5 w-3.5 text-accent" />
                  针对此人发起 RAG 研判问答
                </Button>
                {canEdit && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={handleOpenLevelModal}
                  >
                    <Award className="h-3.5 w-3.5 text-accent" />
                    申请调整职级
                  </Button>
                )}
                {canEdit && activeTalent.person_status === 'candidate_pool' && (
                  <Button
                    variant="primary"
                    size="sm"
                    loading={converting}
                    onClick={() => void handleConvertInService()}
                  >
                    <UserCheck className="h-3.5 w-3.5" />
                    一键转正在职绑定
                  </Button>
                )}
              </div>
              {canEdit && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-status-danger hover:bg-status-danger-bg hover:text-status-danger"
                  onClick={() =>
                    void handleSoftDelete(activeTalent.id, activeTalent.full_name)
                  }
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  软删归档
                </Button>
              )}
            </div>
          ) : undefined
        }
      >
        {detailLoading ? (
          <div className="space-y-4">
            <SkeletonBlock className="h-24 w-full" />
            <SkeletonBlock className="h-64 w-full" />
            <SkeletonBlock className="h-32 w-full" />
          </div>
        ) : !activeTalent ? (
          <ErrorState message="无法加载该人才详细画像，请关闭重试。" />
        ) : (
          <div className="space-y-5">
            {actionNotice && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-status-success-bg px-3.5 py-2.5 text-xs font-medium text-status-success">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{actionNotice}</span>
                </div>
                {actionHasApprovalJump && (
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setDetailOpen(false);
                      navigate('/approvals');
                    }}
                  >
                    前往审批中心查看
                    <ArrowUpRight className="h-3.5 w-3.5" />
                  </Button>
                )}
              </div>
            )}

            {/* 基础档案指标栏 + 六维雷达与标签：合并为贴边 1px 细线无套娃面板 */}
            <div className="overflow-hidden rounded-md border border-border bg-surface">
              <div className="grid grid-cols-2 divide-x divide-y divide-border-soft border-b border-border bg-elevated sm:grid-cols-4 sm:divide-y-0">
                <div className="p-3.5">
                  <div className="font-mono text-[11px] text-muted">STATUS · 身份状态</div>
                  <div className="mt-1">
                    <Badge
                      tone={
                        activeTalent.person_status === 'in_service'
                          ? 'spectrum-grep'
                          : 'neutral'
                      }
                    >
                      {activeTalent.person_status === 'in_service'
                        ? '在职正式员工'
                        : '外部储备人才'}
                    </Badge>
                  </div>
                </div>
                <div className="p-3.5">
                  <div className="font-mono text-[11px] text-muted">LEVEL · 职级潜力</div>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm font-semibold text-primary tabular-nums">
                      {activeTalent.talent_level} / 潜力 {activeTalent.potential_grade}
                    </span>
                    {canEdit && (
                      <button
                        type="button"
                        onClick={handleOpenLevelModal}
                        className="cursor-pointer rounded-xs border border-border-strong bg-surface px-1.5 py-0.5 text-[11px] font-medium text-primary transition-colors duration-150 hover:border-accent hover:text-accent"
                      >
                        申请调级
                      </button>
                    )}
                  </div>
                </div>
                <div className="p-3.5">
                  <div className="font-mono text-[11px] text-muted">TENURE · 年限出生</div>
                  <div className="mt-1 font-mono text-sm font-semibold text-primary tabular-nums">
                    {activeTalent.work_years} 年 / {activeTalent.birth_year ?? '-'}
                  </div>
                </div>
                <div className="p-3.5">
                  <div className="font-mono text-[11px] text-muted">
                    PHONE · {canEdit ? 'HR全显' : '脱敏'}
                  </div>
                  <div className="mt-1 font-mono text-sm text-primary tabular-nums">
                    {activeTalent.phone ?? '-'}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 divide-y divide-border md:grid-cols-2 md:divide-x md:divide-y-0">
                <div className="p-4">
                  <div className="mb-1 font-mono text-[11px] text-muted">
                    CAPABILITY RADAR · 六维动态画像
                  </div>
                  <EChartBox
                    height={230}
                    option={buildCapabilityRadarOption(activeTalent.radar_scores)}
                  />
                </div>

                <div className="space-y-3.5 p-4">
                  <div className="font-mono text-[11px] text-muted">
                    PROFILE TAGS · 百级多维标签
                  </div>
                  <div>
                    <div className="mb-1.5 text-[11px] text-secondary">核心专业技能</div>
                    <div className="flex flex-wrap gap-1.5">
                      {(activeTalent.profile_tags?.skills ?? []).map((sk) => (
                        <Badge key={sk} tone="accent">
                          {sk}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="mb-1.5 text-[11px] text-secondary">行业域与潜力特征</div>
                    <div className="flex flex-wrap gap-1.5">
                      {(activeTalent.profile_tags?.domain_tags ?? []).map((tg) => (
                        <Badge key={tg} tone="neutral">
                          {tg}
                        </Badge>
                      ))}
                    </div>
                  </div>
                  <div>
                    <div className="mb-1.5 text-[11px] text-secondary">AI 推荐适配岗位</div>
                    <div className="flex flex-wrap gap-1.5">
                      {(activeTalent.profile_tags?.fit_positions ?? []).map((fp) => (
                        <Badge key={fp} tone="spectrum-read">
                          {fp}
                        </Badge>
                      ))}
                    </div>
                  </div>
                </div>
              </div>

              {activeTalent.ai_summary && (
                <div className="border-t border-border bg-elevated px-4 py-3.5">
                  <div className="font-mono text-[11px] text-muted">
                    AI SUMMARY · 综合研判小结
                  </div>
                  <p className="mt-1 max-w-3xl text-[13px] leading-relaxed text-secondary">
                    {activeTalent.ai_summary}
                  </p>
                </div>
              )}
            </div>

            {/* 工作履历与重点项目经历：采用无框 1px 细线列表替代嵌套盒子 */}
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
              <div>
                <h3 className="border-b border-border pb-2 font-mono text-[11px] text-muted">
                  WORK EXPERIENCE · 结构化工作履历
                </h3>
                <div className="divide-y divide-border-soft">
                  {activeTalent.work_experiences.map((w, idx) => (
                    <div key={idx} className="py-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-primary">{w.company}</span>
                        <span className="font-mono text-[11px] text-muted tabular-nums">
                          {w.period}
                        </span>
                      </div>
                      <div className="mt-0.5 font-medium text-secondary">{w.title}</div>
                      <p className="mt-1 leading-relaxed text-secondary">
                        {w.highlights}
                      </p>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <h3 className="border-b border-border pb-2 font-mono text-[11px] text-muted">
                  KEY PROJECTS · 重点项目与技术栈
                </h3>
                <div className="divide-y divide-border-soft">
                  {activeTalent.project_experiences.map((p, idx) => (
                    <div key={idx} className="py-3 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-primary">{p.name}</span>
                        <Badge tone="neutral">{p.role}</Badge>
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {p.tech_stack.map((ts) => (
                          <span
                            key={ts}
                            className="rounded-xs bg-subtle px-1.5 py-0.5 font-mono text-[10px] text-secondary"
                          >
                            {ts}
                          </span>
                        ))}
                      </div>
                      <p className="mt-1 leading-relaxed text-secondary">
                        {p.summary}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}
      </SlideOverDrawer>

      {/* 批量上传简历与异步进度抽屉 */}
      <SlideOverDrawer
        open={uploadOpen}
        onClose={() => setUploadOpen(false)}
        title="多格式简历批量上传与智能查重解析"
        subtitle="支持 PDF / Word(.docx) / TXT / 扫描件图片（单次 <= 20 份，单文件 <= 20MB）"
        widthClass="max-w-xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setUploadOpen(false)}>
              关闭
            </Button>
            <Button
              variant="primary"
              loading={uploading}
              onClick={() => void handleUploadSubmit()}
            >
              启动 archive_parser 解析入库
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-secondary">
                导入人才身份归类
              </label>
              <Select
                className="w-full"
                value={uploadStatus}
                onChange={(e) => setUploadStatus(e.target.value as PersonStatus)}
              >
                <option value="candidate_pool">外部储备候选人</option>
                <option value="in_service">在职员工档案更新</option>
              </Select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-secondary">
                默认归属 / 意向部门
              </label>
              <Select
                className="w-full"
                value={uploadDeptId}
                onChange={(e) => setUploadDeptId(e.target.value)}
              >
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.dept_name}
                  </option>
                ))}
              </Select>
            </div>
          </div>

          <div className="rounded-lg border border-dashed border-border-strong bg-elevated p-5 text-center">
            <FileUp className="mx-auto h-7 w-7 text-accent" />
            <div className="mt-2 text-sm font-medium text-primary">
              选择本地多格式简历文件（支持多选）
            </div>
            <p className="mt-1 text-xs text-secondary">
              发现与在库档案高度相似或同名履历时，LangGraph 将自动挂起生成合并审批草稿，绝不静默覆盖原记录。
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
              <label className="inline-flex h-8 cursor-pointer items-center justify-center rounded-md border border-border bg-surface px-3 text-xs font-medium text-primary hover:bg-subtle">
                浏览本地文件
                <input
                  type="file"
                  multiple
                  accept=".pdf,.docx,.txt,.png,.jpg,.jpeg"
                  className="sr-only"
                  onChange={handleFileChange}
                />
              </label>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void handleSimulateDuplicateUpload()}
              >
                装填演示样本（触发张伟查重挂起）
              </Button>
            </div>
          </div>

          {uploadFiles.length > 0 && (
            <div className="space-y-1.5 rounded-md border border-border bg-surface p-3">
              <div className="text-xs font-medium text-secondary">
                待上传队列（<span className="font-mono tabular-nums">{uploadFiles.length}</span> 份）
              </div>
              {uploadFiles.map((f, idx) => (
                <div
                  key={`${f.name}-${idx}`}
                  className="flex items-center justify-between text-xs text-primary"
                >
                  <span className="truncate">{f.name}</span>
                  <span className="font-mono text-muted tabular-nums">
                    {(f.size / 1024).toFixed(1)} KB
                  </span>
                </div>
              ))}
            </div>
          )}

          {uploadError && (
            <ErrorState title="上传校验未通过" message={uploadError} />
          )}

          {uploadProgress && (
            <div className="space-y-2.5 rounded-lg border border-border bg-elevated p-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-primary">
                  异步解析进度（{uploadProgress.status === 'completed' ? '已完成' : '解析中'}）
                </span>
                <span className="font-mono text-secondary tabular-nums">
                  入库 {uploadProgress.done} / 待审批查重 {uploadProgress.hitl_count} / 失败{' '}
                  {uploadProgress.failed}
                </span>
              </div>
              <div className="space-y-1.5">
                {uploadProgress.items.map((item, idx) => (
                  <div
                    key={idx}
                    className="flex items-center justify-between gap-2 rounded-md border border-border bg-surface px-3 py-2 text-xs"
                  >
                    <span className="truncate font-medium text-primary">
                      {item.filename}
                    </span>
                    <div className="flex shrink-0 items-center gap-2">
                      {item.result_status === 'awaiting_approval' ? (
                        <>
                          <Badge tone="warning">疑似重复 · 待 HR 确认合并</Badge>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setUploadOpen(false);
                              navigate('/approvals');
                            }}
                          >
                            前往审批
                          </Button>
                        </>
                      ) : item.result_status === 'completed' ? (
                        <Badge tone="success">已建档入库</Badge>
                      ) : (
                        <Badge tone="danger">{item.error_msg ?? '解析失败'}</Badge>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </SlideOverDrawer>

      {/* 单档案 / 多候选人对比流式 RAG 问答抽屉 */}
      <SlideOverDrawer
        open={ragOpen}
        onClose={() => {
          ragSSE.stopStreaming();
          setRagOpen(false);
        }}
        title="人才档案事实 RAG 对比研判"
        subtitle={`当前比对对象：${ragTargetNames}`}
        widthClass="max-w-2xl"
      >
        <div className="space-y-4">
          <div className="space-y-2">
            <label className="block text-xs font-medium text-secondary">
              提问指令（基于所选人才真实履历与能力雷达流式作答，不编造事实）
            </label>
            <Textarea
              value={ragQuestion}
              onChange={(e) => setRagQuestion(e.target.value)}
              rows={3}
            />
            <div className="flex items-center justify-between">
              <div className="flex flex-wrap gap-1.5 text-xs">
                <button
                  type="button"
                  onClick={() =>
                    setRagQuestion('总结核心技术优势、短板弱项及近期培养重点')
                  }
                  className="cursor-pointer rounded-sm border border-border bg-elevated px-2 py-0.5 text-secondary hover:border-accent hover:text-accent"
                >
                  优劣势与培养重点
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setRagQuestion('若需立即顶岗 AI智能体架构师，谁的综合匹配风险更低？')
                  }
                  className="cursor-pointer rounded-sm border border-border bg-elevated px-2 py-0.5 text-secondary hover:border-accent hover:text-accent"
                >
                  关键岗位顶岗风险比选
                </button>
              </div>
              <Button
                variant="primary"
                size="sm"
                loading={ragSSE.isStreaming}
                onClick={handleRunRag}
              >
                发起流式研判
              </Button>
            </div>
          </div>

          <ThinkingStepBar
            currentStep={ragSSE.currentStep}
            stepHistory={ragSSE.stepHistory}
            isStreaming={ragSSE.isStreaming}
            onStop={ragSSE.stopStreaming}
          />

          {ragSSE.error && (
            <ErrorState
              message={ragSSE.error.message}
              onRetry={handleRunRag}
            />
          )}

          {ragSSE.streamedText ? (
            <div className="rounded-lg border border-border bg-elevated p-5">
              <FormattedMarkdownText text={ragSSE.streamedText} />
              {ragSSE.doneStats && (
                <div className="mt-4 flex items-center gap-4 border-t border-border pt-2.5 font-mono text-[11px] text-muted tabular-nums">
                  <span>
                    Tokens:{' '}
                    {ragSSE.doneStats.token_usage.prompt_tokens +
                      ragSSE.doneStats.token_usage.completion_tokens}
                  </span>
                  <span>耗时: {ragSSE.doneStats.latency_ms} ms</span>
                </div>
              )}
            </div>
          ) : (
            !ragSSE.isStreaming && (
              <EmptyState
                title="点击上方「发起流式研判」开始分析"
                description="系统将提取所选档案的结构化工作项目经历与最新测评雷达分，流式生成对比结论。"
              />
            )
          )}
        </div>
      </SlideOverDrawer>

      {/* 申请调整人才能力职级（触发 HITL 人工审批门禁）弹窗 */}
      <ModalDialog
        open={levelModalOpen && Boolean(activeTalent)}
        onClose={() => setLevelModalOpen(false)}
        title="申请调整人才能力职级"
        subtitle="按政企“经办与复核分离”内控门禁，人工提交的职级调整申请须由【管理决策层】或【系统管理员】（非发起人本人）复核批准后正式落库生效。"
        maxWidthClass="max-w-md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setLevelModalOpen(false)}>
              取消
            </Button>
            <Button
              variant="primary"
              loading={submittingLevel}
              disabled={!activeTalent || targetLevel === activeTalent.talent_level}
              onClick={() => void handleSubmitLevelChange()}
            >
              提交职级调整审批
            </Button>
          </>
        }
      >
        {activeTalent && (
          <div className="space-y-4">
            <div className="rounded-md border border-border bg-elevated p-3.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-primary">
                  {activeTalent.full_name}
                </span>
                <span className="text-secondary">
                  {activeTalent.dept_name ?? '未分配部门'} ·{' '}
                  {activeTalent.job_name ?? '待定岗'}
                </span>
              </div>
              <div className="mt-2 flex items-center gap-2 text-secondary">
                <span>当前在库职级：</span>
                <Badge tone="neutral" className="font-mono tabular-nums">
                  {activeTalent.talent_level}
                </Badge>
                <span className="text-muted">→</span>
                <span>拟申请新职级：</span>
                <Badge tone="accent" className="font-mono tabular-nums">
                  {targetLevel}
                </Badge>
              </div>
            </div>

            <div>
              <label className="mb-2 block text-xs font-medium text-secondary">
                选择拟调整的目标能力职级（L1 初级 ～ L5 首席领军）
              </label>
              <div className="grid grid-cols-5 gap-2">
                {LEVEL_OPTIONS.map((lvl) => {
                  const isCurrent = lvl === activeTalent.talent_level;
                  const isSelected = lvl === targetLevel;
                  return (
                    <button
                      key={lvl}
                      type="button"
                      disabled={isCurrent}
                      onClick={() => setTargetLevel(lvl)}
                      className={cn(
                        'flex flex-col items-center justify-center rounded-md border px-2 py-2.5 font-mono text-xs font-semibold tabular-nums transition-colors duration-150',
                        isCurrent
                          ? 'cursor-not-allowed border-border bg-subtle text-muted'
                          : isSelected
                            ? 'cursor-pointer border-accent bg-accent-subtle text-accent'
                            : 'cursor-pointer border-border bg-surface text-primary hover:border-accent hover:bg-elevated',
                      )}
                    >
                      <span>{lvl}</span>
                      <span className="mt-0.5 font-sans text-[10px] font-normal">
                        {isCurrent ? '当前' : isSelected ? '拟申请' : '可选'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
