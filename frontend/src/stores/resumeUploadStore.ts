import { create } from 'zustand';
import { authOrgApi, skillsHitlAdminApi, talentApi } from '@/services/api';
import { useAuthStore } from '@/stores/authStore';
import type { PersonStatus, UploadTaskProgressData } from '@/types';

export interface UploadBannerState {
  tone: 'success' | 'warning' | 'danger';
  title: string;
  detail: string;
  hitlCount: number;
}

interface PersistedUploadTask {
  taskId: string;
  queueNames: string[];
  ownerUserId: number;
  total: number;
}

const STORAGE_KEY = 'tc_active_resume_upload_v1';

let activePollToken = 0;

function loadPersistedTask(): PersistedUploadTask | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedUploadTask>;
    if (
      typeof parsed.taskId === 'string' &&
      Array.isArray(parsed.queueNames) &&
      typeof parsed.ownerUserId === 'number' &&
      typeof parsed.total === 'number'
    ) {
      return {
        taskId: parsed.taskId,
        queueNames: parsed.queueNames.filter((x): x is string => typeof x === 'string'),
        ownerUserId: parsed.ownerUserId,
        total: parsed.total,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function savePersistedTask(task: PersistedUploadTask | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!task) {
      window.sessionStorage.removeItem(STORAGE_KEY);
    } else {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(task));
    }
  } catch {
    // ignore storage quota errors
  }
}

function buildCompletionBanner(prog: UploadTaskProgressData): UploadBannerState {
  const createdCount = Math.max(0, prog.done - prog.hitl_count);
  const tone: 'success' | 'warning' | 'danger' =
    prog.done === 0 && prog.failed > 0
      ? 'danger'
      : prog.failed > 0 || prog.hitl_count > 0
        ? 'warning'
        : 'success';
  const title =
    tone === 'success'
      ? `批量解析完成：成功入库 ${createdCount} 份简历档案`
      : tone === 'danger'
        ? `批量解析结束：${prog.failed} 份简历解析失败`
        : `批量解析完成：成功入库 ${createdCount} 份，待审批查重 ${prog.hitl_count} 份，失败 ${prog.failed} 份`;
  const detail =
    prog.hitl_count > 0
      ? '发现疑似重复档案，已自动挂起至审批中心等待 HR 确认合并，原记录未被覆盖。'
      : prog.failed > 0
        ? '可在解析明细中查看具体失败原因并重试失败原件。'
        : '人才数字画像与多维能力标签均已生成，人才列表已自动刷新。';
  return { tone, title, detail, hitlCount: prog.hitl_count };
}

interface ResumeUploadStoreState {
  uploading: boolean;
  taskId: string | null;
  queueNames: string[];
  progress: UploadTaskProgressData | null;
  error: string | null;
  banner: UploadBannerState | null;
  refreshTick: number;
  celebrateTick: number;
  drawerRequested: boolean;
  startUpload: (
    files: File[],
    personStatus: PersonStatus,
    deptId: string,
  ) => Promise<void>;
  resumeIfActive: () => void;
  setError: (msg: string | null) => void;
  dismissBanner: () => void;
  requestOpenDrawer: () => void;
  consumeDrawerRequest: () => void;
  reset: () => void;
}

async function pollTaskLoop(
  taskId: string,
  token: number,
  set: (partial: Partial<ResumeUploadStoreState> | ((s: ResumeUploadStoreState) => Partial<ResumeUploadStoreState>)) => void,
) {
  let prevDone = 0;
  let consecutiveErrors = 0;
  let finalProg: UploadTaskProgressData | null = null;

  try {
    for (let attempt = 0; attempt < 600; attempt += 1) {
      if (activePollToken !== token) return;
      if (!useAuthStore.getState().token) {
        savePersistedTask(null);
        set({ uploading: false });
        return;
      }
      try {
        const prog = await talentApi.getUploadTask(taskId);
        if (activePollToken !== token) return;
        consecutiveErrors = 0;
        finalProg = prog;

        const doneAdvanced = prog.done > prevDone;
        if (doneAdvanced) {
          prevDone = prog.done;
        }
        set((state) => ({
          progress: prog,
          refreshTick: doneAdvanced ? state.refreshTick + 1 : state.refreshTick,
        }));

        if (prog.status === 'completed') {
          break;
        }
      } catch (pollErr) {
        consecutiveErrors += 1;
        if (consecutiveErrors >= 5) {
          throw pollErr;
        }
      }
      await new Promise((r) => setTimeout(r, 1500));
    }

    if (activePollToken !== token) return;
    // Retain only the task reference so a reload reauthorizes and reads completion.
    // Removing it here loses the result when completion races with navigation.

    if (finalProg && finalProg.status === 'completed') {
      const banner = buildCompletionBanner(finalProg);
      set((state) => ({
        uploading: false,
        progress: finalProg,
        banner,
        refreshTick: state.refreshTick + 1,
        celebrateTick:
          finalProg && finalProg.done > 0
            ? state.celebrateTick + 1
            : state.celebrateTick,
      }));

      if (finalProg.hitl_count > 0) {
        try {
          const [pendingRes, notifRes] = await Promise.all([
            skillsHitlAdminApi.listApprovals({ status: 'pending' }),
            authOrgApi.listNotifications(true),
          ]);
          useAuthStore.getState().setPendingApprovalCount(pendingRes.total);
          useAuthStore.getState().setUnreadCount(notifRes.unread_count);
        } catch {
          // ignore badge sync error
        }
      }
    } else {
      set((state) => ({
        uploading: false,
        error: '解析任务仍在后台运行，请稍后刷新人才列表查看结果。',
        refreshTick: state.refreshTick + 1,
      }));
    }
  } catch (err) {
    if (activePollToken !== token) return;
    savePersistedTask(null);
    set({
      uploading: false,
      error: err instanceof Error ? err.message : '简历上传解析失败',
    });
  }
}

export const useResumeUploadStore = create<ResumeUploadStoreState>(
  (set, get) => ({
    uploading: false,
    taskId: null,
    queueNames: [],
    progress: null,
    error: null,
    banner: null,
    refreshTick: 0,
    celebrateTick: 0,
    drawerRequested: false,

    startUpload: async (files, personStatus, deptId) => {
      if (files.length === 0) {
        set({
          error: '请先选择至少 1 份简历文件（PDF / Word / TXT / 扫描图片）',
        });
        return;
      }
      const token = activePollToken + 1;
      activePollToken = token;
      const pickedNames = files.map((f) => f.name);
      const ownerUserId = useAuthStore.getState().user?.id ?? 0;

      set({
        uploading: true,
        taskId: null,
        queueNames: pickedNames,
        error: null,
        banner: null,
        progress: {
          task_id: 'uploading',
          total: files.length,
          done: 0,
          failed: 0,
          hitl_count: 0,
          status: 'pending',
          items: [],
        },
      });

      try {
        const fd = new FormData();
        files.forEach((f) => fd.append('files', f));
        fd.append('person_status', personStatus);
        if (deptId) fd.append('dept_id', deptId);

        const init = await talentApi.uploadResumes(fd);
        if (activePollToken !== token) return;

        savePersistedTask({
          taskId: init.task_id,
          queueNames: pickedNames,
          ownerUserId,
          total: init.file_count,
        });

        set({
          taskId: init.task_id,
          progress: {
            task_id: init.task_id,
            total: init.file_count,
            done: 0,
            failed: 0,
            hitl_count: 0,
            status: 'processing',
            items: [],
          },
        });

        await pollTaskLoop(init.task_id, token, set);
      } catch (err) {
        if (activePollToken !== token) return;
        savePersistedTask(null);
        set({
          uploading: false,
          progress: null,
          error: err instanceof Error ? err.message : '简历上传解析失败',
        });
      }
    },

    resumeIfActive: () => {
      const state = get();
      if (state.uploading) return;
      const currentUser = useAuthStore.getState().user;
      if (!currentUser) return;
      const saved = loadPersistedTask();
      if (!saved) return;
      if (saved.ownerUserId !== currentUser.id) {
        savePersistedTask(null);
        return;
      }
      const token = activePollToken + 1;
      activePollToken = token;
      set({
        uploading: true,
        taskId: saved.taskId,
        queueNames: saved.queueNames,
        error: null,
        banner: null,
        progress: {
          task_id: saved.taskId,
          total: saved.total,
          done: 0,
          failed: 0,
          hitl_count: 0,
          status: 'processing',
          items: [],
        },
      });
      void pollTaskLoop(saved.taskId, token, set);
    },

    setError: (msg) => set({ error: msg }),
    dismissBanner: () => {
      savePersistedTask(null);
      set({ banner: null });
    },
    requestOpenDrawer: () => set({ drawerRequested: true }),
    consumeDrawerRequest: () => set({ drawerRequested: false }),

    reset: () => {
      activePollToken += 1;
      savePersistedTask(null);
      set({
        uploading: false,
        taskId: null,
        queueNames: [],
        progress: null,
        error: null,
        banner: null,
        drawerRequested: false,
      });
    },
  }),
);
