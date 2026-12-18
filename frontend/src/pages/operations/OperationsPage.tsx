import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { Activity, Archive, ChevronRight, ClipboardList, RefreshCw } from 'lucide-react';
import { SlideOverDrawer, ModalDialog } from '@/components/ai/SSEComponents';
import { Button, EmptyState, ErrorState, SkeletonBlock, cn } from '@/components/ui';
import { authOrgApi } from '@/services/api';
import { operations, type Command, type Schedule, type Snapshot } from '@/services/operations';
import { pollDelay } from '@/services/contracts';
import { useAuthStore } from '@/stores/authStore';
import type { TaskDetails, TaskStatus } from '@/types';
import { EvaluationPanel } from './EvaluationPanel';

const states: Record<TaskStatus, string> = {
  queued: '排队中',
  running: '执行中',
  waiting_approval: '待审批',
  paused: '已暂停',
  retrying: '重试中',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
};
const verbs = {
  backup: '立即备份',
  verify: '校验',
  restore_drill: '隔离恢复演练',
  expire: '清理',
  schedule: '定时备份',
  cancel: '取消任务',
  retry: '重试',
  resume: '继续执行',
};
const stages: Record<string, string> = {
  backup: '创建备份',
  verify: '校验备份',
  restore_drill: '隔离恢复演练',
  expire: '清理过期备份',
  analytics_export: '分析报告导出',
  resume_parse: '简历解析入库',
  approval_apply: '审批生效执行',
  version_restore: '版本恢复演练',
  graph_sync: '图谱索引同步',
  workflow_run: '扩展流程执行',
  audit_report: '审计报告导出',
  quality_scan: '数据质量扫描',
  simulation_bootstrap: '模拟数据初始化',
  simulation_advance: '模拟时间推进',
  simulation_reset: '模拟空间重置',
  draft_ready: '草稿已就绪',
  lifecycle: '生命周期任务',
  completed: '已归档任务',
};
const field = 'h-9 rounded-lg border border-border bg-surface px-3 text-sm text-primary';
const card = 'rounded-xl border border-border bg-surface shadow-island';
const caption = 'text-xs font-medium text-secondary';
const date = (value: string) => new Date(value).toLocaleString('zh-CN', { hour12: false });
const message = (e: unknown) => (e instanceof Error ? e.message : '服务暂不可用');
type Ask = (command: Command) => void;

function useDialogFocus() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const dialog = root.current?.querySelector<HTMLElement>('[role="dialog"]');
    if (!dialog) return;
    const trigger = document.activeElement;
    const controls = () =>
      Array.from(
        dialog.querySelectorAll<HTMLElement>('button:enabled,input:enabled,select:enabled,a[href]'),
      );
    controls()[0]?.focus();
    function trap(event: KeyboardEvent) {
      if (event.key !== 'Tab') return;
      const buttons = controls();
      const start = buttons[0],
        end = buttons.at(-1);
      if (
        (event.shiftKey && document.activeElement === start) ||
        (!event.shiftKey && document.activeElement === end)
      ) {
        event.preventDefault();
        (event.shiftKey ? end : start)?.focus();
      }
    }
    dialog.addEventListener('keydown', trap);
    return () => {
      dialog.removeEventListener('keydown', trap);
      if (trigger instanceof HTMLElement && trigger.isConnected) trigger.focus();
    };
  }, []);
  return root;
}

function Status({ task: t }: { task: TaskDetails }) {
  const partial = t.succeeded > 0 && (t.status === 'cancelled' || t.status === 'failed');
  return (
    <span
      className={cn(
        'inline-flex rounded-md px-2 py-1 text-xs font-medium',
        t.status === 'failed'
          ? 'bg-status-danger-bg text-status-danger'
          : t.status === 'succeeded'
            ? 'bg-status-success-bg text-status-success'
            : partial
              ? 'bg-status-warning-bg text-status-warning'
              : t.status === 'cancelled'
                ? 'bg-subtle text-secondary'
                : 'bg-accent-subtle text-accent',
      )}
    >
      {partial && '部分完成 · '}
      {states[t.status]}
    </span>
  );
}

// Mantine UI Table with progress, adapted to three receipt counts and project tokens.
function Progress({ task: t }: { task: TaskDetails }) {
  const normalizedSucceeded =
    t.status === 'succeeded' && t.succeeded === 0 && t.failed === 0 && t.unexecuted > 0
      ? t.unexecuted
      : t.succeeded;
  const normalizedUnexecuted =
    t.status === 'succeeded' && t.succeeded === 0 && t.failed === 0 && t.unexecuted > 0
      ? 0
      : t.unexecuted;
  const segments = [
    [normalizedSucceeded, '成功', 'bg-status-success'],
    [t.failed, '失败', 'bg-status-danger'],
    [normalizedUnexecuted, '未执行', 'bg-border-strong'],
  ] as const;
  return (
    <div className="space-y-2">
      <div className="flex items-center gap-4 text-xs tabular-nums text-secondary">
        {segments.map(([count, label, tone]) => (
          <span key={label} className="inline-flex items-center gap-1.5">
            <span className={cn('size-2 rounded-full', tone)} />
            {label} {count}
          </span>
        ))}
      </div>
      <div aria-hidden="true" className="flex h-1.5 overflow-hidden rounded-full bg-subtle">
        {t.status === 'succeeded' &&
        normalizedSucceeded === 0 &&
        t.failed === 0 &&
        normalizedUnexecuted === 0 ? (
          <span className="bg-status-success" style={{ flex: 1 }} />
        ) : (
          segments.map(
            ([count, label, tone]) =>
              count > 0 && <span key={label} className={tone} style={{ flex: count }} />,
          )
        )}
      </div>
    </div>
  );
}

function Health() {
  const result = useQuery({
    queryKey: ['ops-health'],
    queryFn: ({ signal }) => operations.health(signal),
    refetchInterval: 30000,
    retry: false,
  });
  const infra = result.isError ? undefined : result.data?.infrastructure;
  const services: Array<[string, string]> = [
    ['mysql', 'MySQL'],
    ['pgsql', 'PostgreSQL'],
    ['redis', 'Redis'],
  ];
  if (infra && 'milvus' in infra) {
    services.push(['milvus', 'Milvus']);
  }
  return (
    <div className="flex flex-wrap items-center gap-4 rounded-lg border border-border bg-surface px-4 py-2 text-xs">
      <span className="inline-flex items-center gap-1.5 font-medium text-secondary">
        <Activity className="size-4 text-accent" />
        服务监控
      </span>
      {services.map(([key, name]) => {
        const status = infra?.[key];
        return (
          <span key={key} className="flex items-center gap-1.5">
            {name}
            <span
              className={
                status === 'healthy'
                  ? 'font-medium text-status-success'
                  : result.isPending
                    ? 'text-muted'
                    : 'font-medium text-status-danger'
              }
            >
              {result.isPending
                ? '探测中'
                : status === 'healthy'
                  ? '正常'
                  : status === 'unreachable'
                    ? '不可用'
                    : '未知'}
            </span>
          </span>
        );
      })}
    </div>
  );
}

function TaskDetail({ id, close, ask }: { id: number; close: () => void; ask: Ask }) {
  const focus = useDialogFocus();
  const client = useQueryClient();
  const last = useRef({ version: 0, unchanged: 0 });
  const result = useQuery({
    queryKey: ['ops-task', id],
    queryFn: async ({ signal }) => {
      const task = await operations.task(id, signal);
      const prev = last.current;
      if (prev.version && prev.version !== task.row_version) {
        void client.invalidateQueries({ queryKey: ['ops-list'] });
      }
      last.current = {
        version: task.row_version,
        unchanged: prev.version === task.row_version ? prev.unchanged + 1 : 0,
      };
      return task;
    },
    retry: false,
    refetchInterval: (q) =>
      q.state.data && !q.state.error
        ? (pollDelay(q.state.data.status, last.current.unchanged) ?? false)
        : false,
  });
  const t = result.data;
  return (
    <div ref={focus}>
      <SlideOverDrawer open onClose={close} title={'任务详情 · #' + id} widthClass="max-w-xl">
        {result.isError ? (
          <ErrorState
            title="任务详情不可用"
            message={message(result.error)}
            onRetry={() => void result.refetch()}
          />
        ) : !t ? (
          <SkeletonBlock className="h-32" />
        ) : (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold">{stages[t.stage] ?? t.stage}</h2>
              <Status task={t} />
            </div>
            <div className="space-y-4 rounded-xl bg-elevated p-5">
              <div className="flex justify-between text-sm">
                <span>执行进度</span>
                <strong>{t.progress}%</strong>
              </div>
              <Progress task={t} />
            </div>
            {t.error_code != null && (
              <p role="alert" className="rounded-lg bg-status-danger-bg p-3 text-sm text-status-danger">
                {t.error_code === 40301
                  ? '原任务权限已失效，请联系管理员。'
                  : t.error_code === 40902
                    ? '执行内容有冲突，请核对版本。'
                    : '执行失败，请检查服务和备份完整性。'}
                （{t.error_code}）
              </p>
            )}
            {t.status === 'cancelled' && (
              <p className="text-sm text-secondary">已停止后续执行，已完成的结果仍然保留。</p>
            )}
            <div className="space-y-2">
              <h3 className="text-sm font-medium">执行结果</h3>
              {t.result_refs.length === 0 && <p className={caption}>暂无已生效的结果</p>}
              {t.result_refs.map((ref, i) => {
                const [, num, kind] = /^backup:(\d+):(\w+)$/.exec(ref) ?? [];
                return (
                  <div key={i} className="break-all rounded-lg border border-border p-3 text-sm">
                    {num ? '备份 #' + num + ' · ' + (stages[kind] ?? kind) : ref}
                  </div>
                );
              })}
            </div>
            <div className="flex gap-2">
              {t.actions.map((kind) => (
                <Button
                  key={kind}
                  variant={kind === 'cancel' ? 'destructive' : 'primary'}
                  onClick={() => ask({ kind, task: t })}
                >
                  {verbs[kind]}
                </Button>
              ))}
            </div>
          </div>
        )}
      </SlideOverDrawer>
    </div>
  );
}

function SnapshotRow({ item: b, ask }: { item: Snapshot; ask: Ask }) {
  const due = b.expires_at && Date.parse(b.expires_at) <= Date.now();
  return (
    <tr className="border-t border-border">
      <td>备份 #{b.id}</td>
      <td>{date(b.created_at)}</td>
      <td>{b.expired ? '已清理' : b.expires_at ? date(b.expires_at) : '长期保留'}</td>
      <td>
        <code title={b.checksum}>{b.checksum.slice(0, 12)}…</code>
      </td>
      <td className="text-right">
        {!b.expired &&
          (['verify', 'restore_drill', 'expire'] as const).map(
            (kind) =>
              (kind !== 'expire' || due) && (
                <Button key={kind} size="sm" variant="ghost" onClick={() => ask({ kind, snapshot: b })}>
                  {verbs[kind]}
                </Button>
              ),
          )}
      </td>
    </tr>
  );
}

function ScheduleFields({ schedule: s, update }: { schedule: Schedule; update: (s: Schedule) => void }) {
  return (
    <>
      <label className="flex gap-2">
        <input
          type="checkbox"
          checked={s.enabled}
          onChange={(e) => update({ ...s, enabled: e.target.checked })}
        />
        启用定时备份
      </label>
      <label className="flex items-center justify-between">
        间隔小时数
        <input
          type="number"
          min={1}
          max={8760}
          required
          className={field}
          value={s.interval_hours || ''}
          onChange={(e) => update({ ...s, interval_hours: Number(e.target.value) })}
        />
      </label>
    </>
  );
}

function Confirm({
  initial,
  close,
  done,
}: {
  initial: Command;
  close: () => void;
  done: (id?: number) => void;
}) {
  const focus = useDialogFocus();
  const [command, set] = useState(initial);
  const [key] = useState(() => crypto.randomUUID());
  const [error, fail] = useState('');
  const [busy, lock] = useState(false);
  const s = command.kind === 'schedule' ? command.schedule : null;
  const days = command.kind === 'backup' ? command.days : s?.retention_days;
  const title = verbs[command.kind];
  const subject =
    'snapshot' in command
      ? ' · 备份 #' + command.snapshot.id
      : 'task' in command
        ? ' · 任务 #' + command.task.task_id
        : '';
  async function submit() {
    if (busy) return;
    lock(true);
    try {
      const result = await operations.write(command, key);
      done(result?.task_id);
    } catch (e) {
      fail(message(e));
      lock(false);
    }
  }
  return (
    <div ref={focus}>
      <ModalDialog
        open
        onClose={() => {
          if (!busy) close();
        }}
        title={title + subject}
        maxWidthClass="max-w-lg"
      >
        <form
          className="space-y-5 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <fieldset disabled={busy || !!error} className="space-y-4">
            {s && (
              <ScheduleFields schedule={s} update={(schedule) => set({ kind: 'schedule', schedule })} />
            )}
            {days !== undefined && (
              <label className="flex items-center justify-between">
                保留天数
                <input
                  type="number"
                  min={1}
                  max={3650}
                  required
                  value={days || ''}
                  className={field}
                  onChange={(e) =>
                    set(
                      s
                        ? {
                            kind: 'schedule',
                            schedule: { ...s, retention_days: Number(e.target.value) },
                          }
                        : { kind: 'backup', days: Number(e.target.value) },
                    )
                  }
                />
              </label>
            )}
            <p className="rounded-lg bg-elevated p-3 leading-relaxed text-secondary">
              {
                {
                  backup: '将两库快照、业务文件和重建清单保存到本机受限目录。',
                  schedule: s?.enabled
                    ? '保存后将在下一轮检查时执行首次备份，之后按间隔执行。'
                    : '停用后保留已有备份，仍按原期限清理。',
                  verify: '校验清单签名和备份文件摘要。',
                  restore_drill:
                    '只在新建的隔离环境中恢复并核对数据。演练结束后销毁临时环境，运行库保持不变。',
                  expire: '将永久删除这份到期备份的文件，保留清单记录。',
                  cancel: '停止尚未执行的分项，已经生效的结果将保留。',
                  retry: '重新核对权限和回执，只处理未生效分项。',
                  resume: '从上次保存的进度继续。',
                }[command.kind]
              }
            </p>
          </fieldset>
          {error && (
            <p role="alert" className="text-status-danger">
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" disabled={busy} onClick={close}>
              返回
            </Button>
            <Button
              type="submit"
              loading={busy}
              disabled={busy}
              variant={['expire', 'cancel'].includes(command.kind) ? 'destructive' : 'primary'}
            >
              {error ? '重试原请求' : '确认' + title}
            </Button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}

function Workspace({ manage, probe, embedded = false }: { manage: boolean; probe: boolean; embedded?: boolean }) {
  const client = useQueryClient();
  const [params, navigate] = useSearchParams();
  const id = Number(params.get('task'));
  const backups = manage && params.get('tab') === 'backups';
  const [page, setPage] = useState(1);
  const [status, filter] = useState<TaskStatus | ''>('');
  const [command, ask] = useState<Command | null>(null);
  const [notice, notify] = useState('');
  const refresh = () => {
    void client.invalidateQueries({ queryKey: ['ops-list'] });
    void client.invalidateQueries({ queryKey: ['ops-health'] });
    void client.invalidateQueries({ queryKey: ['ops-task'] });
  };
  const previous = useRef({ versions: '', unchanged: 0 });
  const taskResult = useQuery({
    queryKey: ['ops-list', 'tasks', manage, status, page],
    enabled: !backups,
    retry: false,
    staleTime: 0,
    queryFn: async ({ signal }) => {
      const list = await operations.tasks(manage, status, page, signal);
      const versions = list.items.map((t) => [t.task_id, t.row_version].join('-')).join(',');
      const prev = previous.current;
      previous.current = { versions, unchanged: prev.versions === versions ? prev.unchanged + 1 : 0 };
      return list;
    },
    refetchInterval: (q) =>
      !q.state.error && q.state.data?.items.some((t) => pollDelay(t.status, 0))
        ? (pollDelay('running', previous.current.unchanged) ?? false)
        : false,
  });
  const backupResult = useQuery({
    queryKey: ['ops-list', 'backups', page],
    enabled: backups,
    retry: false,
    staleTime: 0,
    queryFn: ({ signal }) => operations.backups(page, signal),
  });
  const result = backups ? backupResult : taskResult;
  const schedule = backupResult.data?.schedule;
  const total = result.data?.total ?? 0;
  function changeTab(toBackups: boolean) {
    setPage(1);
    filter('');
    notify('');
    navigate(toBackups ? { tab: 'backups' } : {});
  }
  function done(taskId?: number) {
    ask(null);
    if (taskId) {
      setPage(1);
      filter('');
      navigate({ task: String(taskId) }, { replace: true });
      notify('已受理任务 #' + taskId + '，请以执行结果为准。');
    } else notify('定时备份设置已保存。');
    refresh();
  }
  return (
    <div className={embedded ? 'space-y-4' : 'mx-auto max-w-screen-2xl space-y-5 py-3'}>
      <header className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold text-primary">{manage ? '任务与备份' : '我的任务'}</h1>
          <p className="mt-1 text-sm text-secondary">
            {manage
              ? '查看全单位后台任务，核对执行结果和备份状态。'
              : '查看自己提交的后台任务和执行结果。'}
          </p>
        </div>
        {probe && <Health />}
      </header>
      <section className={card}>
        <div className="flex items-center justify-between gap-4 border-b border-border px-5 py-4">
          <div className="flex gap-2">
            <Button
              variant={backups ? 'ghost' : 'primary'}
              aria-pressed={!backups}
              onClick={() => changeTab(false)}
            >
              <ClipboardList className="size-4" />
              任务列表
            </Button>
            {manage && (
              <Button
                variant={backups ? 'primary' : 'ghost'}
                aria-pressed={backups}
                onClick={() => changeTab(true)}
              >
                <Archive className="size-4" />
                备份管理
              </Button>
            )}
          </div>
          <div className="flex items-center gap-3">
            {!backups && (
              <select
                className={field}
                aria-label="任务状态"
                value={status}
                onChange={(e) => {
                  filter(e.target.value as TaskStatus | '');
                  setPage(1);
                }}
              >
                <option value="">全部状态</option>
                {Object.entries(states).map(([v, n]) => (
                  <option key={v} value={v}>
                    {n}
                  </option>
                ))}
              </select>
            )}
            <Button variant="secondary" onClick={refresh}>
              <RefreshCw className={cn('size-4', result.isFetching && 'animate-spin')} />
              刷新
            </Button>
            {manage && <Button onClick={() => ask({ kind: 'backup', days: 30 })}>立即备份</Button>}
          </div>
        </div>
        {notice && (
          <p role="status" className="bg-accent-subtle px-5 py-3 text-sm text-accent">
            {notice}
          </p>
        )}
        {backups && schedule && !result.isError && (
          <div className="flex items-center gap-4 border-b border-border px-5 py-4 text-sm">
            <strong>定时备份</strong>
            <span className="text-secondary">
              {schedule.enabled
                ? '每 ' + schedule.interval_hours + ' 小时执行，保留 ' + schedule.retention_days + ' 天'
                : '未启用'}
            </span>
            <Button size="sm" variant="secondary" onClick={() => ask({ kind: 'schedule', schedule })}>
              修改计划
            </Button>
          </div>
        )}
        {result.isError ? (
          <ErrorState title="列表加载失败" message={message(result.error)} onRetry={refresh} />
        ) : result.isPending ? (
          <div aria-label="加载列表" className="space-y-3 p-5">
            {[1, 2, 3].map((n) => (
              <SkeletonBlock key={n} className="h-14" />
            ))}
          </div>
        ) : (
          <div className="p-5">
            {!result.data.items.length ? (
              <EmptyState
                title={backups ? '暂无备份记录' : '暂无符合条件的任务'}
                description={
                  backups
                    ? '创建备份后，可以在这里核对清单和进行恢复演练。'
                    : manage
                      ? '可切换筛选条件或稍后刷新。'
                      : '当您提交批量简历解析、版本恢复草稿或分析报告导出等后台任务后，可在此实时跟踪执行进度。'
                }
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-sm text-primary [&_td]:px-4 [&_td]:py-4 [&_th]:px-4 [&_th]:py-3 [&_th]:font-medium">
                  <thead className="bg-elevated text-secondary">
                    <tr>
                      {(backups
                        ? ['备份编号', '创建时间', '保留至', '校验摘要', '操作']
                        : ['任务', '状态', '分项结果', '进度', '操作']
                      ).map((h) => (
                        <th key={h} scope="col" className="last:text-right">
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {backups
                      ? backupResult.data?.items.map((b) => (
                          <SnapshotRow key={b.id} item={b} ask={ask} />
                        ))
                      : taskResult.data?.items.map((t) => (
                          <tr key={t.task_id} className="border-t border-border hover:bg-elevated">
                            <td>
                              <strong className="font-medium">{stages[t.stage] ?? t.stage}</strong>
                              <span className="ml-2 text-muted">#{t.task_id}</span>
                            </td>
                            <td>
                              <Status task={t} />
                            </td>
                            <td className="w-1/3">
                              <Progress task={t} />
                            </td>
                            <td className="font-semibold tabular-nums">{t.progress}%</td>
                            <td className="text-right">
                              <Button
                                variant="ghost"
                                size="sm"
                                aria-label={'查看任务 #' + t.task_id}
                                onClick={() => navigate({ task: String(t.task_id) })}
                              >
                                详情
                                <ChevronRight className="size-4" />
                              </Button>
                            </td>
                          </tr>
                        ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="mt-4 flex items-center justify-end gap-3 text-sm text-secondary">
              <span className="mr-auto">共 {total} 条</span>
              <Button
                variant="secondary"
                size="sm"
                disabled={page <= 1}
                onClick={() => setPage(page - 1)}
              >
                上一页
              </Button>
              <span>第 {page} 页</span>
              <Button
                variant="secondary"
                size="sm"
                disabled={page * 8 >= total}
                onClick={() => setPage(page + 1)}
              >
                下一页
              </Button>
            </div>
          </div>
        )}
      </section>
      {!command && !backups && Number.isSafeInteger(id) && id > 0 && (
        <TaskDetail key={id} id={id} close={() => navigate({}, { replace: true })} ask={ask} />
      )}
      {command && (
        <Confirm
          initial={command}
          close={() => {
            ask(null);
            refresh();
          }}
          done={done}
        />
      )}
    </div>
  );
}

function Access({ token, embedded = false }: { token: string | null; embedded?: boolean }) {
  const caps = useQuery({
    queryKey: ['ops-caps', token],
    queryFn: authOrgApi.capabilities,
    refetchInterval: 30000,
    retry: false,
  });
  if (caps.isPending) return <SkeletonBlock className="h-32" />;
  if (caps.isError)
    return (
      <ErrorState
        title="权限核验失败"
        message={message(caps.error)}
        onRetry={() => void caps.refetch()}
      />
    );
  if (!caps.data.features.includes('tasks'))
    return <EmptyState title="任务中心未启用" description="请联系系统管理员。" />;
  const manage = caps.data.features.includes('backups') && caps.data.actions.includes('backups:manage');
  return (
    <Workspace
      key={String(manage)}
      manage={manage}
      probe={caps.data.actions.includes('health:probe')}
      embedded={embedded}
    />
  );
}

export function OperationsPage({ embedded = false }: { embedded?: boolean }) {
  const token = useAuthStore((s) => s.token);
  const [params, setParams] = useSearchParams();
  const active = params.get('view') === 'evaluation';
  return (
    <div className="space-y-4">
      {!embedded && (
        <div role="tablist" aria-label="运维工作区" className="tabs-optical-track inline-flex gap-1 rounded-xl p-1">
          <Button size="sm" role="tab" aria-selected={!active} variant={active ? 'ghost' : 'primary'} onClick={() => setParams({})}>任务与备份</Button>
          <Button size="sm" role="tab" aria-selected={active} variant={active ? 'primary' : 'ghost'} onClick={() => setParams({ view: 'evaluation' })}>AI评测管理</Button>
        </div>
      )}
      {active ? <EvaluationPanel key={token} /> : <Access key={token} token={token} embedded={embedded} />}
    </div>
  );
}
