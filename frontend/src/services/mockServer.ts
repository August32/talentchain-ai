import {
  BUSINESS_ERROR_CODES,
  type AICallLogOut,
  type AICallLogPageData,
  type ApiResponse,
  type ApprovalStatus,
  type ApprovalType,
  type AskDataExportRequest,
  type AskDataStreamRequest,
  type AssessmentGenerateData,
  type AssessmentGenerateRequest,
  type AssessmentOut,
  type AssessmentSubmitRequest,
  type AuditLogOut,
  type CapabilityDiagnosisData,
  type ChatMessageOut,
  type ChatSessionOut,
  type CitationItem,
  type CourseCheckinRequest,
  type DemoAccountsData,
  type DepartmentCreate,
  type DepartmentOut,
  type DepartmentUpdate,
  type DifySkillRegisterRequest,
  type EducationLevel,
  type ExamQuestionItem,
  type GrowthEventOut,
  type GrowthTimelineData,
  type HITLApprovalOut,
  type HITLApproveRequest,
  type HITLRejectRequest,
  type JobMatchResultOut,
  type JobToTalentsMatchRequest,
  type KBChatStreamRequest,
  type KBDocumentOut,
  type LoginRequest,
  type LoginResponseData,
  type NotificationListData,
  type NotificationOut,
  type PaginatedData,
  type PersonStatus,
  type PositionOut,
  type PositionParseJDRequest,
  type PositionShortageAlertOut,
  type PositionUpdateRequest,
  type QuizSubmitRequest,
  type SSEChartDataPayload,
  type SemanticSearchData,
  type SemanticSearchRequest,
  type SessionType,
  type SkillComponentOut,
  type SkillComponentUpdateRequest,
  type TabSwitchData,
  type TalentDetailOut,
  type TalentLevel,
  type TalentListItemOut,
  type TalentRAGStreamRequest,
  type TalentToJobsMatchRequest,
  type TalentUpdateRequest,
  type TrainingCourseCreate,
  type TrainingCourseOut,
  type TrainingPlanOut,
  type UnifiedSSEEvent,
  type UploadTaskInitData,
  type UploadTaskProgressData,
  type UserCreate,
  type UserOut,
  type UserRole,
  type UserUpdate,
  type VisibilityLevel,
} from '@/types';
import { useAuthStore } from '@/stores/authStore';
import {
  SEED_AI_CALL_LOGS,
  SEED_APPROVALS,
  SEED_ASSESSMENTS,
  SEED_AUDIT_LOGS,
  SEED_CHAT_MESSAGES,
  SEED_CHAT_SESSIONS,
  SEED_COURSES,
  SEED_DEMO_ACCOUNTS,
  SEED_DEPARTMENTS,
  SEED_GROWTH_EVENTS,
  SEED_KB_DOCUMENTS,
  SEED_NOTIFICATIONS,
  SEED_POSITIONS,
  SEED_SKILLS,
  SEED_TALENTS,
  SEED_TRAINING_PLANS,
  SEED_USERS,
  maskPhone,
  toUserProfile,
} from './mockSeedData';

export class ApiBusinessError extends Error {
  readonly code: number;
  readonly status: number;

  constructor(code: number, message: string, status = 400) {
    super(message);
    this.name = 'ApiBusinessError';
    this.code = code;
    this.status = status;
  }
}

const EDUCATION_RANK: Record<EducationLevel, number> = {
  其他: 1,
  大专: 2,
  本科: 3,
  硕士: 4,
  博士: 5,
};

const LEVEL_RANK: Record<TalentLevel, number> = {
  L1: 1,
  L2: 2,
  L3: 3,
  L4: 4,
  L5: 5,
};

class InMemoryMockBackend {
  departments: DepartmentOut[] = structuredClone(SEED_DEPARTMENTS);
  users = structuredClone(SEED_USERS);
  positions: PositionOut[] = structuredClone(SEED_POSITIONS);
  talents: TalentDetailOut[] = structuredClone(SEED_TALENTS);
  assessments: AssessmentOut[] = structuredClone(SEED_ASSESSMENTS);
  courses: TrainingCourseOut[] = structuredClone(SEED_COURSES);
  trainingPlans: TrainingPlanOut[] = structuredClone(SEED_TRAINING_PLANS);
  growthEvents: GrowthEventOut[] = structuredClone(SEED_GROWTH_EVENTS);
  kbDocs: KBDocumentOut[] = structuredClone(SEED_KB_DOCUMENTS);
  skills: SkillComponentOut[] = structuredClone(SEED_SKILLS);
  approvals: HITLApprovalOut[] = structuredClone(SEED_APPROVALS);
  notifications: NotificationOut[] = structuredClone(SEED_NOTIFICATIONS);
  chatSessions: ChatSessionOut[] = structuredClone(SEED_CHAT_SESSIONS);
  chatMessages: ChatMessageOut[] = structuredClone(SEED_CHAT_MESSAGES);
  auditLogs: AuditLogOut[] = structuredClone(SEED_AUDIT_LOGS);
  aiCallLogs: AICallLogOut[] = structuredClone(SEED_AI_CALL_LOGS);
  uploadTasks = new Map<string, UploadTaskProgressData>();
  examStartEpochs = new Map<number, number>();
  idSeq = 9500;

  nextId(): number {
    this.idSeq += 1;
    return this.idSeq;
  }

  private getCurrentUser() {
    const storeUser = useAuthStore.getState().user;
    if (storeUser) {
      // Live and offline accounts do not share numeric IDs.
      const found = this.users.find(
        (u) => u.username === storeUser.username && u.role_code === storeUser.role_code,
      );
      if (found) {
        return found;
      }
      return { ...storeUser, is_active: 1, created_at: '' };
    }
    throw new ApiBusinessError(BUSINESS_ERROR_CODES.UNAUTHORIZED, '请先登录工作台', 401);
  }

  private recordAudit(action: string, resourceType: string, resourceId: string, detail: Record<string, unknown>) {
    const u = this.getCurrentUser();
    this.auditLogs.unshift({
      id: this.nextId(),
      user_id: u.id,
      username: u.username,
      role_code: u.role_code,
      action,
      resource_type: resourceType,
      resource_id: resourceId,
      detail_json: detail,
      ip_address: '127.0.0.1',
      request_id: `req_mock_${this.nextId()}`,
      created_at: new Date().toISOString(),
    });
  }

  private recordAiCall(agentType: string, skillCode: string, promptTokens: number, completionTokens: number, latencyMs: number) {
    const u = this.getCurrentUser();
    this.aiCallLogs.unshift({
      id: this.nextId(),
      request_id: `req_ai_${this.nextId()}`,
      user_id: u.id,
      agent_type: agentType,
      skill_code: skillCode,
      model_name: 'qwen-plus (mock-auto)',
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      latency_ms: latencyMs,
      status: 'success',
      error_msg: null,
      created_at: new Date().toISOString(),
    });
  }

  private ensureSkillEnabled(skillCode: string) {
    const sk = this.skills.find((s) => s.skill_code === skillCode);
    if (sk && sk.is_enabled === 0) {
      throw new ApiBusinessError(
        BUSINESS_ERROR_CODES.SKILL_DISABLED,
        `技能组件【${sk.skill_name}】当前已被管理员停用，请先在 Skills 技能中心开启。`,
        423,
      );
    }
    if (sk) {
      sk.call_count += 1;
      sk.updated_at = new Date().toISOString();
    }
  }

  private toListItem(t: TalentDetailOut): TalentListItemOut {
    return {
      id: t.id,
      user_id: t.user_id,
      person_status: t.person_status,
      dept_id: t.dept_id,
      dept_name: t.dept_name,
      job_id: t.job_id,
      job_name: t.job_name,
      full_name: t.full_name,
      gender: t.gender,
      birth_year: t.birth_year,
      phone: maskPhone(t.phone),
      email: t.email,
      highest_education: t.highest_education,
      school_name: t.school_name,
      major: t.major,
      work_years: t.work_years,
      talent_level: t.talent_level,
      potential_grade: t.potential_grade,
      profile_tags: t.profile_tags,
      radar_scores: t.radar_scores,
      created_at: t.created_at,
    };
  }

  private computeMatch(job: PositionOut, talent: TalentDetailOut): JobMatchResultOut {
    const dims = Object.keys(job.standard_radar_json);
    let radarFitSum = 0;
    const advantages: string[] = [];
    const shortcomings: string[] = [];

    for (const d of dims) {
      const std = job.standard_radar_json[d] ?? 80;
      const act = talent.radar_scores[d] ?? 75;
      const ratio = Math.min(108, Math.round((act / Math.max(1, std)) * 100));
      radarFitSum += Math.min(100, ratio);
      if (act >= std + 3) {
        advantages.push(`${d}实测 ${act} 分，超出岗位达标线（${std} 分）`);
      } else if (act < std) {
        shortcomings.push(`${d}当前 ${act} 分，距岗位标准（${std} 分）有 ${std - act} 分提升空间`);
      }
    }

    const assessmentFit = Math.round(radarFitSum / Math.max(1, dims.length));
    const talentSkills = talent.profile_tags.skills ?? [];
    const overlap = job.required_skills_json.filter((req) =>
      talentSkills.some((ts) => ts.toLowerCase().includes(req.toLowerCase()) || req.toLowerCase().includes(ts.toLowerCase())),
    );
    const skillFit = Math.min(
      98,
      Math.round(68 + (overlap.length / Math.max(1, job.required_skills_json.length)) * 30),
    );
    const expFit = Math.min(
      97,
      Math.round(72 + Math.min(25, Math.max(0, talent.work_years - job.min_work_years) * 4.5)),
    );
    const vectorScore = Number(((skillFit * 0.52 + assessmentFit * 0.48)).toFixed(1));
    const totalScore = Number(
      (skillFit * 0.4 + expFit * 0.25 + assessmentFit * 0.35).toFixed(1),
    );

    if (overlap.length > 0) {
      advantages.unshift(`核心技能高度契合：命中 ${overlap.join('、')}`);
    }
    if (shortcomings.length === 0) {
      shortcomings.push('六维胜任力均已达标，建议重点关注跨团队业务导入期衔接');
    }

    const recommendation =
      totalScore >= 88
        ? '重点优先调配 / 引进（高契合即战力）'
        : totalScore >= 80
          ? '推荐纳入梯队培养后补位（潜质优良）'
          : '可作为储备观察人选';

    return {
      id: job.id * 1000 + talent.id,
      job_id: job.id,
      job_name: job.job_name,
      talent_id: talent.id,
      talent_name: talent.full_name,
      dept_name: talent.dept_name,
      person_status: talent.person_status,
      talent_level: talent.talent_level,
      highest_education: talent.highest_education,
      work_years: talent.work_years,
      vector_score: vectorScore,
      total_score: totalScore,
      dimension_scores: {
        skill_fit: skillFit,
        experience_fit: expFit,
        assessment_fit: assessmentFit,
      },
      explanation_json: {
        advantages: advantages.slice(0, 3),
        shortcomings: shortcomings.slice(0, 2),
        recommendation,
        explanation: `${talent.full_name}具备${talent.highest_education}学历与 ${talent.work_years} 年政企数字化经验，在《${job.job_name}》要求的${job.required_skills_json.slice(0, 3).join('、')}方向匹配度达 ${totalScore} 分。`,
      },
      created_at: new Date().toISOString(),
    };
  }

  async handle<T>(method: string, rawPath: string, body?: unknown): Promise<ApiResponse<T>> {
    await new Promise((r) => setTimeout(r, 120));
    const url = new URL(rawPath, 'http://localhost');
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const params = url.searchParams;
    const m = method.toUpperCase();

    const wrap = (data: unknown): ApiResponse<T> => ({
      code: 0,
      message: 'ok',
      data: data as T,
      request_id: `req_mock_${Date.now()}`,
    });

    // 1. Auth & Org
    if (m === 'GET' && path === '/health') {
      return wrap({ status: 'ok', mode: 'frontend_mock' });
    }

    if (m === 'GET' && path === '/auth/demo-accounts') {
      const res: DemoAccountsData = {
        enabled: true,
        default_password_hint: 'Talent@2026',
        accounts: SEED_DEMO_ACCOUNTS,
      };
      return wrap(res);
    }

    if (m === 'POST' && path === '/auth/login') {
      const req = body as LoginRequest;
      const found = this.users.find((u) => u.username === req.username && u.is_active === 1);
      if (!found || !req.password) {
        throw new ApiBusinessError(
          BUSINESS_ERROR_CODES.UNAUTHORIZED,
          '账号或密码不正确（演示快捷密码：Talent@2026）',
          401,
        );
      }
      const unread = this.notifications.filter(
        (n) => n.receiver_user_id === found.id && n.is_read === 0,
      ).length;
      const res: LoginResponseData = {
        access_token: `mock_jwt_${found.username}_${Date.now()}`,
        expires_in: 86400,
        user: toUserProfile(found, unread),
      };
      return wrap(res);
    }

    if (m === 'POST' && path === '/auth/logout') {
      return wrap({ logged_out: true });
    }

    if (m === 'GET' && path === '/auth/me') {
      const u = this.getCurrentUser();
      const unread = this.notifications.filter(
        (n) => n.receiver_user_id === u.id && n.is_read === 0,
      ).length;
      return wrap(toUserProfile(u, unread));
    }

    if (m === 'GET' && path === '/departments') {
      const sorted = [...this.departments].sort((a, b) => a.sort_order - b.sort_order);
      return wrap(sorted);
    }

    if (m === 'POST' && path === '/departments') {
      const req = body as DepartmentCreate;
      const created: DepartmentOut = {
        id: this.nextId(),
        parent_id: req.parent_id ?? null,
        dept_code: req.dept_code,
        dept_name: req.dept_name,
        sort_order: req.sort_order ?? 60,
        created_at: new Date().toISOString(),
      };
      this.departments.push(created);
      this.recordAudit('create_dept', 'department', String(created.id), { dept_name: created.dept_name });
      return wrap(created);
    }

    const deptMatch = path.match(/^\/departments\/(\d+)$/);
    if (deptMatch) {
      const id = Number(deptMatch[1]);
      const target = this.departments.find((d) => d.id === id);
      if (!target) {
        throw new ApiBusinessError(BUSINESS_ERROR_CODES.NOT_FOUND, '部门不存在', 404);
      }
      if (m === 'PUT') {
        const req = body as DepartmentUpdate;
        target.dept_name = req.dept_name;
        if (req.sort_order !== undefined) {
          target.sort_order = req.sort_order;
        }
        // 双库快照同步：同步刷新人才档案与岗位中的 dept_name 快照
        this.talents.forEach((t) => {
          if (t.dept_id === id) {
            t.dept_name = req.dept_name;
          }
        });
        this.positions.forEach((p) => {
          if (p.dept_id === id) {
            p.dept_name = req.dept_name;
          }
        });
        this.recordAudit('rename_dept', 'department', String(id), { new_name: req.dept_name });
        return wrap(target);
      }
      if (m === 'DELETE') {
        this.departments = this.departments.filter((d) => d.id !== id);
        return wrap({ deleted: true });
      }
    }

    if (m === 'GET' && path === '/users') {
      return wrap(this.users);
    }

    if (m === 'POST' && path === '/users') {
      const req = body as UserCreate;
      if (this.users.some((u) => u.username === req.username)) {
        throw new ApiBusinessError(BUSINESS_ERROR_CODES.INVALID_PARAMS, '用户名已存在', 400);
      }
      const created: UserOut & { bound_talent_id: number | null } = {
        id: this.nextId(),
        username: req.username,
        display_name: req.display_name,
        role_code: req.role_code,
        dept_id: req.dept_id ?? null,
        data_scope: req.data_scope,
        is_active: 1,
        bound_talent_id: null,
        created_at: new Date().toISOString(),
      };
      this.users.push(created);
      this.recordAudit('create_user', 'user', String(created.id), { username: created.username, role_code: created.role_code });
      return wrap(created);
    }

    const userMatch = path.match(/^\/users\/(\d+)$/);
    if (userMatch && m === 'PUT') {
      const id = Number(userMatch[1]);
      const target = this.users.find((u) => u.id === id);
      if (!target) {
        throw new ApiBusinessError(BUSINESS_ERROR_CODES.NOT_FOUND, '账号不存在', 404);
      }
      const req = body as UserUpdate;
      if (req.display_name !== undefined) target.display_name = req.display_name;
      if (req.role_code !== undefined) target.role_code = req.role_code;
      if (req.dept_id !== undefined) target.dept_id = req.dept_id;
      if (req.data_scope !== undefined) target.data_scope = req.data_scope;
      if (req.is_active !== undefined) target.is_active = req.is_active;
      return wrap(target);
    }

    if (m === 'GET' && path === '/notifications') {
      const u = this.getCurrentUser();
      const unreadOnly = params.get('unread_only') === 'true';
      const mine = this.notifications.filter((n) => n.receiver_user_id === u.id);
      const unreadCount = mine.filter((n) => n.is_read === 0).length;
      const items = unreadOnly ? mine.filter((n) => n.is_read === 0) : mine;
      const res: NotificationListData = { unread_count: unreadCount, items };
      return wrap(res);
    }

    if (m === 'POST' && path === '/notifications/read-all') {
      const u = this.getCurrentUser();
      this.notifications.forEach((n) => {
        if (n.receiver_user_id === u.id) {
          n.is_read = 1;
        }
      });
      return wrap({ updated: true });
    }

    const notifReadMatch = path.match(/^\/notifications\/(\d+)\/read$/);
    if (notifReadMatch && m === 'POST') {
      const id = Number(notifReadMatch[1]);
      const target = this.notifications.find((n) => n.id === id);
      if (target) {
        target.is_read = 1;
      }
      return wrap({ updated: true });
    }

    // 2. Talent Archives
    if (m === 'POST' && path === '/talents/upload') {
      this.ensureSkillEnabled('skill_resume_parse');
      let filenames: string[] = ['陈嘉树_AI算法骨干简历.pdf'];
      let personStatus: PersonStatus = 'candidate_pool';
      let deptId = 2;
      if (body instanceof FormData) {
        const files = body.getAll('files');
        if (files.length > 20) {
          throw new ApiBusinessError(
            BUSINESS_ERROR_CODES.FILE_LIMIT_EXCEEDED,
            '单次最多上传 20 个文件，且单文件不超过 20MB',
            400,
          );
        }
        const extracted = files
          .map((f) => (f instanceof File ? f.name : String(f)))
          .filter(Boolean);
        if (extracted.length > 0) {
          filenames = extracted;
        }
        const ps = body.get('person_status');
        if (ps === 'in_service' || ps === 'candidate_pool') {
          personStatus = ps;
        }
        const dId = Number(body.get('dept_id'));
        if (dId > 0) {
          deptId = dId;
        }
      }

      const allowedExts = ['.pdf', '.docx', '.txt', '.png', '.jpg', '.jpeg'];
      for (const fname of filenames) {
        const lower = fname.toLowerCase();
        if (!allowedExts.some((ext) => lower.endsWith(ext))) {
          throw new ApiBusinessError(
            BUSINESS_ERROR_CODES.UNSUPPORTED_FILE_TYPE,
            `不支持的文件格式 (${fname})，请上传 PDF/Word/TXT/图片格式简历`,
            400,
          );
        }
      }

      const taskId = `tsk_${Date.now()}`;
      const deptObj = this.departments.find((d) => d.id === deptId) ?? this.departments[1];
      const taskItems = filenames.map((filename) => {
        const isDup = this.talents.some((t) => filename.includes(t.full_name));
        if (isDup) {
          const matchedTalent = this.talents.find((t) => filename.includes(t.full_name))!;
          const approvalId = this.nextId();
          this.approvals.unshift({
            id: approvalId,
            approval_type: 'archive_merge',
            thread_id: `thd_merge_${approvalId}`,
            target_talent_id: matchedTalent.id,
            target_talent_name: matchedTalent.full_name,
            title: `疑似重复人才档案合并确认：${matchedTalent.full_name}（新上传简历查重拦截）`,
            ai_reason: `上传文件《${filename}》与在库档案【${matchedTalent.full_name}】向量相似度超过 0.91，已自动挂起等待 HR 复核合并。`,
            draft_payload: {
              primary_talent_id: matchedTalent.id,
              duplicate_filename: filename,
              similarity_score: 92.4,
              before: {
                full_name: matchedTalent.full_name,
                work_years: matchedTalent.work_years,
                skills: matchedTalent.profile_tags.skills ?? [],
              },
              after: {
                full_name: matchedTalent.full_name,
                work_years: Number((matchedTalent.work_years + 0.5).toFixed(1)),
                skills: Array.from(
                  new Set([...(matchedTalent.profile_tags.skills ?? []), '多智能体编排', '信创私有化']),
                ),
              },
            },
            status: 'pending',
            reviewer_id: null,
            review_comment: null,
            reviewed_at: null,
            created_at: new Date().toISOString(),
          });
          return {
            filename,
            result_status: 'awaiting_approval' as const,
            talent_id: matchedTalent.id,
            approval_id: approvalId,
            error_msg: null,
          };
        }

        const baseName = filename.replace(/\.[^.]+$/, '').split(/[_-]/)[0] || '新入库人才';
        const newId = this.talents.length + 1 + Math.floor(Math.random() * 50);
        const createdTalent: TalentDetailOut = {
          id: newId,
          user_id: null,
          person_status: personStatus,
          dept_id: deptObj.id,
          dept_name: deptObj.dept_name,
          job_id: 1,
          job_name: 'AI智能体架构师',
          full_name: baseName.slice(0, 8),
          gender: '男',
          birth_year: 1995,
          phone: '13810997761',
          email: 'candidate_new@talent-pool.cn',
          highest_education: '硕士',
          school_name: '北京理工大学',
          major: '人工智能与数据工程',
          work_years: 5.0,
          talent_level: 'L3',
          potential_grade: 'A',
          profile_tags: {
            skills: ['LangGraph', 'Milvus', 'FastAPI', 'RAG重排'],
            domain_tags: ['智能解析入库', '政务数智化实战'],
            suggested_level: 'L3',
            fit_positions: ['AI智能体架构师', '知识工程与RAG算法工程师'],
            potential_grade: 'A',
          },
          radar_scores: {
            专业技术: 86,
            数智应用: 88,
            业务理解: 80,
            项目管理: 76,
            协同沟通: 81,
            创新潜力: 85,
          },
          work_experiences: [
            {
              company: '数字政务创新中心',
              title: '高级AI研发工程师',
              period: '2021.07 - 至今',
              highlights: `源自上传简历《${filename}》自动结构化抽取：主导私有化知识检索与智能问数平台建设。`,
            },
          ],
          project_experiences: [
            {
              name: '政务大模型多源文档解析与问答系统',
              role: '技术骨干',
              tech_stack: ['LangGraph', 'Milvus', 'FastAPI'],
              summary: '实现多格式公文与简历高准确度抽取及向量入库。',
            },
          ],
          ai_summary: `由 archive_parser 自动解析《${filename}》生成：候选人具备硕士学历与 5 年大模型及向量检索经验，综合潜力评级 A。`,
          resume_file_path: `storage/resumes/${filename}`,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        this.talents.unshift(createdTalent);
        return {
          filename,
          result_status: 'completed' as const,
          talent_id: createdTalent.id,
          approval_id: null,
          error_msg: null,
        };
      });

      const hitlCount = taskItems.filter((i) => i.result_status === 'awaiting_approval').length;
      const doneCount = taskItems.filter((i) => i.result_status === 'completed').length;
      this.uploadTasks.set(taskId, {
        task_id: taskId,
        total: taskItems.length,
        done: doneCount,
        failed: 0,
        hitl_count: hitlCount,
        status: 'completed',
        items: taskItems,
      });
      this.recordAiCall('archive_parser', 'skill_resume_parse', 1240, 520, 1450);

      const initRes: UploadTaskInitData = {
        task_id: taskId,
        file_count: taskItems.length,
        status: 'processing',
      };
      return wrap(initRes);
    }

    const taskMatch = path.match(/^\/talents\/tasks\/([^/]+)$/);
    if (taskMatch && m === 'GET') {
      const tId = taskMatch[1];
      const task = this.uploadTasks.get(tId);
      if (!task) {
        throw new ApiBusinessError(BUSINESS_ERROR_CODES.NOT_FOUND, '解析任务不存在', 404);
      }
      return wrap(task);
    }

    if (m === 'POST' && path === '/talents/semantic-search') {
      this.ensureSkillEnabled('skill_semantic_search');
      const req = body as SemanticSearchRequest;
      const q = req.query.trim().toLowerCase();
      const keywords = q
        .replace(/[，。、？！,.?!]/g, ' ')
        .split(/\s+/)
        .filter(Boolean);

      let pool = [...this.talents];
      if (req.person_status) {
        pool = pool.filter((t) => t.person_status === req.person_status);
      }
      if (req.dept_id) {
        pool = pool.filter((t) => t.dept_id === req.dept_id);
      }

      const scored = pool.map((t, idx) => {
        const corpus = [
          t.full_name,
          t.dept_name,
          t.job_name,
          t.highest_education,
          t.talent_level,
          ...(t.profile_tags.skills ?? []),
          ...(t.profile_tags.domain_tags ?? []),
          t.ai_summary ?? '',
          ...t.work_experiences.map((w) => w.highlights),
        ].join(' ').toLowerCase();

        let bonus = 0;
        if (q.includes('ai') || q.includes('大模型') || q.includes('智能体') || q.includes('向量')) {
          if (corpus.includes('langgraph') || corpus.includes('milvus') || corpus.includes('rag') || corpus.includes('vanna')) {
            bonus += 12;
          }
        }
        if (q.includes('数据') || q.includes('治理')) {
          if (corpus.includes('数据') || corpus.includes('postgresql')) bonus += 11;
        }
        if (q.includes('政企') || q.includes('政务') || q.includes('省')) {
          if (corpus.includes('政') || corpus.includes('省')) bonus += 8;
        }
        if (q.includes('骨干') && LEVEL_RANK[t.talent_level] >= 3) {
          bonus += 7;
        }
        if (q.includes('博士') && t.highest_education === '博士') bonus += 14;
        if (q.includes('硕士') && EDUCATION_RANK[t.highest_education] >= 4) bonus += 8;
        for (const kw of keywords) {
          if (corpus.includes(kw)) bonus += 9;
        }

        const score = Number(Math.min(97.8, Math.max(71.5, 76.2 + bonus - idx * 0.4)).toFixed(1));
        return {
          talent: this.toListItem(t),
          similarity_score: score,
          matched_highlights: [
            t.work_experiences[0]?.highlights ?? t.ai_summary ?? '',
            `命中向量标签：${(t.profile_tags.skills ?? []).slice(0, 4).join(' · ')}（${t.highest_education} / ${t.work_years}年 / ${t.talent_level}）`,
          ],
        };
      });

      scored.sort((a, b) => b.similarity_score - a.similarity_score);
      const res: SemanticSearchData = {
        items: scored.slice(0, req.top_k ?? 8),
      };
      this.recordAiCall('archive_parser', 'skill_semantic_search', 640, 210, 410);
      return wrap(res);
    }

    if (m === 'GET' && (path === '/talents' || path === '/talents/summary')) {
      const user = this.getCurrentUser();
      if (user.role_code === 'employee') {
        throw new ApiBusinessError(BUSINESS_ERROR_CODES.FORBIDDEN, '无权查看人才档案', 403);
      }
      const pool = this.talents.filter((t) => user.data_scope === 'all' ||
        (user.data_scope === 'dept' ? t.dept_id === user.dept_id : t.id === user.bound_talent_id));
      const core = (t: TalentDetailOut) => ['L3', 'L4', 'L5'].includes(t.talent_level);
      if (path === '/talents/summary') {
        const counts = (rows: TalentDetailOut[]) => ({
          in_service: rows.filter((t) => t.person_status === 'in_service').length,
          candidate_pool: rows.filter((t) => t.person_status === 'candidate_pool').length,
          core: rows.filter(core).length,
          core_high_potential: rows.filter((t) => core(t) && t.potential_grade === 'A').length,
        });
        const departments = [...new Set(pool.map((t) => t.dept_id))].map((dept_id) => {
          const rows = pool.filter((t) => t.dept_id === dept_id);
          return { dept_id, dept_name: rows[0].dept_name, ...counts(rows) };
        });
        return wrap({ ...counts(pool), total: pool.length, departments });
      }
      const page = Math.max(1, Number(params.get('page') ?? 1));
      const pageSize = Math.min(100, Math.max(1, Number(params.get('page_size') ?? 20)));
      const deptId = params.get('dept_id') ? Number(params.get('dept_id')) : null;
      const personStatus = params.get('person_status') as PersonStatus | null;
      const edu = params.get('highest_education') as EducationLevel | null;
      const level = params.get('talent_level') as TalentLevel | null;
      const keyword = (params.get('keyword') ?? '').trim().toLowerCase();

      let filtered = params.get('core_only') === 'true' ? pool.filter(core) : pool;
      if (deptId) filtered = filtered.filter((t) => t.dept_id === deptId);
      if (personStatus) filtered = filtered.filter((t) => t.person_status === personStatus);
      if (edu) filtered = filtered.filter((t) => t.highest_education === edu);
      if (level) filtered = filtered.filter((t) => t.talent_level === level);
      if (keyword) {
        filtered = filtered.filter((t) =>
          [
            t.full_name,
            t.dept_name,
            t.job_name,
            t.school_name,
            ...(t.profile_tags.skills ?? []),
            ...(t.profile_tags.domain_tags ?? []),
          ]
            .join(' ')
            .toLowerCase()
            .includes(keyword),
        );
      }

      const start = (page - 1) * pageSize;
      const paged: PaginatedData<TalentListItemOut> = {
        items: filtered.slice(start, start + pageSize).map((t) => this.toListItem(t)),
        total: filtered.length,
        page,
        page_size: pageSize,
      };
      return wrap(paged);
    }

    const growthMatch = path.match(/^\/talents\/(\d+)\/growth-timeline$/);
    if (growthMatch && m === 'GET') {
      const talentId = Number(growthMatch[1]);
      const talent = this.talents.find((t) => t.id === talentId) ?? this.talents[0];
      const evts = this.growthEvents
        .filter((e) => e.talent_id === talent.id)
        .sort((a, b) => a.occurred_at.localeCompare(b.occurred_at));
      const fallbackEvents: GrowthEventOut[] =
        evts.length > 0
          ? evts
          : [
              {
                id: 9901,
                talent_id: talent.id,
                event_type: 'archive_created',
                event_title: `${talent.full_name} 人才数字档案建模入库`,
                summary: `完成履历抽取与百级向量打标，当前定级 ${talent.talent_level}。`,
                snapshot_json: {
                  level: talent.talent_level,
                  score: 82,
                  radar_scores: talent.radar_scores,
                },
                occurred_at: talent.created_at,
              },
            ];
      const res: GrowthTimelineData = {
        talent_id: talent.id,
        full_name: talent.full_name,
        current_level: talent.talent_level,
        events: fallbackEvents,
      };
      return wrap(res);
    }

    const talentMatch = path.match(/^\/talents\/(\d+)$/);
    if (talentMatch) {
      const id = Number(talentMatch[1]);
      const target = this.talents.find((t) => t.id === id);
      if (!target) {
        throw new ApiBusinessError(BUSINESS_ERROR_CODES.NOT_FOUND, '人才档案不存在或已被删除', 404);
      }
      if (m === 'GET') {
        const u = this.getCurrentUser();
        const showFullPhone = u.role_code === 'hr' || u.role_code === 'admin';
        return wrap({
          ...target,
          phone: showFullPhone ? target.phone : maskPhone(target.phone),
        });
      }
      if (m === 'PUT') {
        const req = body as TalentUpdateRequest;
        if (req.person_status !== undefined) target.person_status = req.person_status;
        if (req.user_id !== undefined) target.user_id = req.user_id;
        if (req.dept_id !== undefined) {
          target.dept_id = req.dept_id;
          target.dept_name =
            this.departments.find((d) => d.id === req.dept_id)?.dept_name ?? target.dept_name;
        }
        if (req.job_id !== undefined) {
          target.job_id = req.job_id;
          target.job_name =
            this.positions.find((p) => p.id === req.job_id)?.job_name ?? target.job_name;
        }
        if (req.full_name !== undefined) target.full_name = req.full_name;
        if (req.phone !== undefined) target.phone = req.phone;
        if (req.email !== undefined) target.email = req.email;
        if (req.highest_education !== undefined) target.highest_education = req.highest_education;
        if (req.work_years !== undefined) target.work_years = req.work_years;
        if (req.talent_level !== undefined && req.talent_level !== target.talent_level) {
          this.approvals.forEach((ap) => {
            if (
              ap.target_talent_id === target.id &&
              ap.approval_type === 'level_change' &&
              ap.status === 'pending'
            ) {
              ap.status = 'superseded';
            }
          });
          const currentUser = this.getCurrentUser();
          this.approvals.unshift({
            id: this.nextId(),
            approval_type: 'level_change',
            thread_id: `thd_manual_lvl_${target.id}_${Date.now()}`,
            target_talent_id: target.id,
            target_talent_name: target.full_name,
            title: `${target.full_name}等级调整确认（${target.talent_level} → ${req.talent_level}）`,
            ai_reason: `由 ${currentUser.display_name}（${currentUser.username}, uid=${currentUser.id}）人工发起职级调整（${target.talent_level} → ${req.talent_level}）；按政企经办复核分离原则，须由管理决策层或系统管理员（非发起人本人）复核批准`,
            draft_payload: {
              talent_id: target.id,
              new_level: req.talent_level,
            },
            status: 'pending',
            reviewer_id: null,
            review_comment: null,
            reviewed_at: null,
            created_at: new Date().toISOString(),
          });
        }
        if (req.potential_grade !== undefined) target.potential_grade = req.potential_grade;
        if (req.profile_tags !== undefined) target.profile_tags = req.profile_tags;
        if (req.ai_summary !== undefined) target.ai_summary = req.ai_summary;
        target.updated_at = new Date().toISOString();
        return wrap(target);
      }
      if (m === 'DELETE') {
        this.talents = this.talents.filter((t) => t.id !== id);
        this.recordAudit('delete_archive', 'talent_archive', String(id), { full_name: target.full_name });
        return wrap({ deleted: true });
      }
    }

    // 3. Assessments
    if (m === 'POST' && path === '/assessments/generate') {
      this.ensureSkillEnabled('skill_adaptive_exam');
      const req = body as AssessmentGenerateRequest;
      const job = this.positions.find((p) => p.id === req.job_id) ?? this.positions[0];
      const approvalIds: number[] = [];
      const previews: AssessmentOut[] = [];

      for (const tId of req.talent_ids) {
        const talent = this.talents.find((t) => t.id === tId) ?? this.talents[0];
        const paperId = this.nextId();
        const paper: AssessmentOut = {
          id: paperId,
          talent_id: talent.id,
          talent_name: talent.full_name,
          job_id: job.id,
          paper_title: `${talent.full_name} · 《${job.job_name}》(${req.difficulty_level}) AI自适应测评卷`,
          time_limit_minutes: req.time_limit_minutes ?? 30,
          remaining_seconds: (req.time_limit_minutes ?? 30) * 60,
          tab_switch_count: 0,
          total_score: null,
          dimension_scores: null,
          ai_evaluation_report: null,
          suggested_level: null,
          status: 'draft',
          started_at: null,
          assigned_at: null,
          submitted_at: null,
          created_at: new Date().toISOString(),
          answers_json: null,
          questions_snapshot: SEED_ASSESSMENTS[0].questions_snapshot.map((q) => ({
            ...q,
            reference_answer: undefined,
          })),
        };
        this.assessments.unshift(paper);
        previews.push(paper);

        // Rule 1: supersede old pending task_dispatch for same talent (exam dispatch)
        this.approvals.forEach((ap) => {
          if (
            ap.target_talent_id === talent.id &&
            ap.approval_type === 'task_dispatch' &&
            ap.status === 'pending' &&
            ap.draft_payload.dispatch_kind === 'assessment_paper'
          ) {
            ap.status = 'superseded';
          }
        });

        const apId = this.nextId();
        approvalIds.push(apId);
        this.approvals.unshift({
          id: apId,
          approval_type: 'task_dispatch',
          thread_id: `thd_exam_${paperId}`,
          target_talent_id: talent.id,
          target_talent_name: talent.full_name,
          title: `测评试卷派发确认：${talent.full_name} — 《${job.job_name}》（${req.difficulty_level}）`,
          ai_reason: `assessment_analyst 已结合《${job.job_name}》六维胜任力标准与${talent.full_name}历史履历生成差异化考卷（限时 ${paper.time_limit_minutes} 分钟），请 HR 核准后正式下发至员工端。`,
          draft_payload: {
            dispatch_kind: 'assessment_paper',
            assessment_id: paperId,
            talent_id: talent.id,
            talent_name: talent.full_name,
            before: {
              paper_status: 'draft（待审核草稿）',
              target_job: job.job_name,
            },
            after: {
              paper_status: 'assigned（正式派发并推站内通知）',
              paper_title: paper.paper_title,
              time_limit_minutes: paper.time_limit_minutes,
              difficulty_level: req.difficulty_level,
            },
          },
          status: 'pending',
          reviewer_id: null,
          review_comment: null,
          reviewed_at: null,
          created_at: new Date().toISOString(),
        });
      }

      this.recordAiCall('assessment_analyst', 'skill_adaptive_exam', 1150, 630, 1520);
      const res: AssessmentGenerateData = {
        approval_ids: approvalIds,
        preview_papers: previews,
      };
      return wrap(res);
    }

    if (m === 'GET' && path === '/assessments') {
      const u = this.getCurrentUser();
      let list = [...this.assessments];
      if (u.role_code === 'employee') {
        const myTalentId = u.bound_talent_id ?? 1;
        list = list.filter(
          (a) => a.talent_id === myTalentId && (a.status === 'assigned' || a.status === 'completed'),
        );
      }
      const sanitized = list.map((a) =>
        a.status === 'assigned'
          ? {
              ...a,
              questions_snapshot: a.questions_snapshot.map(({ reference_answer: _ref, ...rest }) => {
                void _ref;
                return rest;
              }),
            }
          : a,
      );
      return wrap(sanitized);
    }

    const assessTabMatch = path.match(/^\/assessments\/(\d+)\/tab-switch$/);
    if (assessTabMatch && m === 'POST') {
      const id = Number(assessTabMatch[1]);
      const paper = this.assessments.find((a) => a.id === id);
      if (!paper) {
        throw new ApiBusinessError(BUSINESS_ERROR_CODES.NOT_FOUND, '测评试卷不存在', 404);
      }
      paper.tab_switch_count += 1;
      const res: TabSwitchData = {
        tab_switch_count: paper.tab_switch_count,
        warning: `系统已温和记录第 ${paper.tab_switch_count} 次窗口切屏失焦，请保持在当前页面专注作答。`,
      };
      return wrap(res);
    }

    const assessSubmitMatch = path.match(/^\/assessments\/(\d+)\/submit$/);
    if (assessSubmitMatch && m === 'POST') {
      const id = Number(assessSubmitMatch[1]);
      const paper = this.assessments.find((a) => a.id === id);
      if (!paper) {
        throw new ApiBusinessError(BUSINESS_ERROR_CODES.NOT_FOUND, '测评试卷不存在', 404);
      }
      const req = body as AssessmentSubmitRequest;
      paper.answers_json = req.answers_json;
      paper.submitted_at = new Date().toISOString();
      paper.remaining_seconds = 0;
      paper.status = 'completed';

      // Score objective + semantic scenario questions
      let earned = 0;
      let totalWeight = 0;
      for (const q of paper.questions_snapshot) {
        totalWeight += q.score_weight;
        const ans =
          req.answers_json.find((a) => a.question_idx === q.question_idx)?.answer?.trim() ?? '';
        if (!ans) continue;
        if (q.question_type === 'scenario') {
          earned += ans.length >= 25 ? q.score_weight * 0.88 : q.score_weight * 0.68;
        } else if (q.reference_answer) {
          const normAns = ans.toUpperCase().split(',').map((s) => s.trim()).sort().join(',');
          const normRef = q.reference_answer.toUpperCase().split(',').map((s) => s.trim()).sort().join(',');
          if (normAns === normRef) {
            earned += q.score_weight;
          } else if (ans.length > 0) {
            earned += q.score_weight * 0.35;
          }
        } else {
          earned += q.score_weight * 0.85;
        }
      }

      const finalScore = Number(
        Math.min(96, Math.max(72, (earned / Math.max(1, totalWeight)) * 100)).toFixed(1),
      );
      const talent = this.talents.find((t) => t.id === paper.talent_id) ?? this.talents[0];
      const nextRadar: Record<string, number> = {
        专业技术: Math.min(96, (talent.radar_scores['专业技术'] ?? 84) + 2),
        数智应用: Math.min(96, (talent.radar_scores['数智应用'] ?? 82) + 3),
        业务理解: Math.min(94, (talent.radar_scores['业务理解'] ?? 78) + 2),
        项目管理: Math.max(74, talent.radar_scores['项目管理'] ?? 73),
        协同沟通: talent.radar_scores['协同沟通'] ?? 80,
        创新潜力: Math.min(95, (talent.radar_scores['创新潜力'] ?? 84) + 2),
      };

      const suggestedLevel: TalentLevel = finalScore >= 85 ? 'L4' : talent.talent_level;
      paper.total_score = finalScore;
      paper.dimension_scores = nextRadar;
      paper.suggested_level = suggestedLevel;
      paper.ai_evaluation_report = `本次在线测评综合得分 ${finalScore} 分（切屏记录 ${paper.tab_switch_count} 次）。候选人在“数智应用（${nextRadar['数智应用']} 分）”与“专业技术（${nextRadar['专业技术']} 分）”维度展现出扎实的大模型状态机与安全隔离工程功底；“项目管理（${nextRadar['项目管理']} 分）”距 L4 架构师领军标准（78 分）仍有细微提升空间。系统已自动接力向 HR 审批中心提交【能力等级调整草稿（${talent.talent_level} → ${suggestedLevel}）】与【短板靶向培训草稿】。`;

      talent.radar_scores = nextRadar;
      this.growthEvents.push({
        id: this.nextId(),
        talent_id: talent.id,
        event_type: 'assessment_completed',
        event_title: `完成《${paper.paper_title}》，总分 ${finalScore} 分`,
        summary: paper.ai_evaluation_report,
        snapshot_json: {
          level: talent.talent_level,
          score: finalScore,
          radar_scores: nextRadar,
        },
        occurred_at: new Date().toISOString(),
      });

      // Deterministic Relay -> Level Change & Training Plan HITL drafts (with superseded protection!)
      if (suggestedLevel !== talent.talent_level) {
        this.approvals.forEach((ap) => {
          if (ap.target_talent_id === talent.id && ap.approval_type === 'level_change' && ap.status === 'pending') {
            ap.status = 'superseded';
          }
        });
        this.approvals.unshift({
          id: this.nextId(),
          approval_type: 'level_change',
          thread_id: `thd_relay_lvl_${paper.id}`,
          target_talent_id: talent.id,
          target_talent_name: talent.full_name,
          title: `测评达标自动接力调级确认：${talent.full_name}（${talent.talent_level} → ${suggestedLevel}）`,
          ai_reason: `${talent.full_name}在《${paper.paper_title}》中取得 ${finalScore} 分（>=85分晋级线），assessment_analyst 自动挂起提交晋级建议，待 HR 确认后正式更新人才档案职级。`,
          draft_payload: {
            talent_id: talent.id,
            source_assessment_id: paper.id,
            old_level: talent.talent_level,
            new_level: suggestedLevel,
            before: {
              talent_level: talent.talent_level,
              latest_exam_score: 84.5,
            },
            after: {
              talent_level: suggestedLevel,
              latest_exam_score: finalScore,
            },
          },
          status: 'pending',
          reviewer_id: null,
          review_comment: null,
          reviewed_at: null,
          created_at: new Date().toISOString(),
        });
      }

      this.approvals.forEach((ap) => {
        if (
          ap.target_talent_id === talent.id &&
          ap.approval_type === 'task_dispatch' &&
          ap.status === 'pending'
        ) {
          ap.status = 'superseded';
        }
      });
      this.approvals.unshift({
        id: this.nextId(),
        approval_type: 'task_dispatch',
        thread_id: `thd_relay_trn_${paper.id}`,
        target_talent_id: talent.id,
        target_talent_name: talent.full_name,
        title: `测训自动接力培训派发：${talent.full_name} 架构项目管理短板强化计划`,
        ai_reason: `交卷后自动接力唤醒 training_coach：针对测评识别出的“项目管理（${nextRadar['项目管理']} 分）”短板匹配定制课程草稿，旧未批草稿已自动置为 superseded。`,
        draft_payload: {
          dispatch_kind: 'training_plan',
          talent_id: talent.id,
          talent_name: talent.full_name,
          plan_title: `${talent.full_name} · 政企架构统筹与项目管理强化计划`,
          before: {
            weak_dimension: `项目管理 ${nextRadar['项目管理']} 分（目标 78 分）`,
          },
          after: {
            plan_title: `${talent.full_name} · 政企架构统筹与项目管理强化计划`,
            due_days: 14,
            recommended_courses: [
              '政企数智化大型项目里程碑与风险治理实务（3.5学时）',
              '跨部门技术方案汇报与高管结构化沟通（2.0学时）',
            ],
          },
        },
        status: 'pending',
        reviewer_id: null,
        review_comment: null,
        reviewed_at: null,
        created_at: new Date().toISOString(),
      });

      this.notifications.unshift({
        id: this.nextId(),
        receiver_user_id: 2,
        notify_type: 'hitl_pending',
        title: `测训接力待办：${talent.full_name}已交卷（${finalScore}分），新调级/培训草稿待审`,
        content: '员工已完成在线测评，系统自动生成后续晋级与靶向培训草稿，请前往审批中心把关。',
        link_path: '/approvals',
        is_read: 0,
        created_at: new Date().toISOString(),
      });

      return wrap(paper);
    }

    const assessDetailMatch = path.match(/^\/assessments\/(\d+)$/);
    if (assessDetailMatch && m === 'GET') {
      const id = Number(assessDetailMatch[1]);
      const paper = this.assessments.find((a) => a.id === id);
      if (!paper) {
        throw new ApiBusinessError(BUSINESS_ERROR_CODES.NOT_FOUND, '测评记录不存在', 404);
      }
      if (paper.status === 'assigned') {
        let startEpoch = this.examStartEpochs.get(id);
        if (!startEpoch) {
          startEpoch = Date.now();
          this.examStartEpochs.set(id, startEpoch);
          paper.started_at = new Date(startEpoch).toISOString();
        }
        const elapsedSec = Math.floor((Date.now() - startEpoch) / 1000);
        const rem = Math.max(0, paper.time_limit_minutes * 60 - elapsedSec);
        return wrap({
          ...paper,
          remaining_seconds: rem,
          questions_snapshot: paper.questions_snapshot.map(({ reference_answer: _ref, ...rest }) => {
            void _ref;
            return rest;
          }),
        });
      }
      return wrap(paper);
    }

    // 4. Positions & Matching
    if (m === 'POST' && path === '/positions/parse-jd') {
      this.ensureSkillEnabled('skill_job_matching');
      const req = body as PositionParseJDRequest;
      const dept = this.departments.find((d) => d.id === req.dept_id) ?? this.departments[0];
      const text = req.jd_raw_text;
      const minEdu: EducationLevel = text.includes('博士')
        ? '博士'
        : text.includes('硕士')
          ? '硕士'
          : text.includes('大专')
            ? '大专'
            : '本科';
      const yrMatch = text.match(/(\d+)\s*年/);
      const minYears = yrMatch ? Number(yrMatch[1]) : 3;
      const candidateSkills = [
        'LangGraph',
        'Milvus',
        'FastAPI',
        'React',
        'TypeScript',
        'PostgreSQL',
        'Vanna.ai',
        'RAG',
        '数据治理',
        '信创部署',
        'PMP项目管理',
        'Dify',
      ].filter((kw) => text.toLowerCase().includes(kw.toLowerCase()));

      const created: PositionOut = {
        id: this.nextId(),
        dept_id: dept.id,
        dept_name: dept.dept_name,
        job_name: req.job_name,
        job_category: req.job_category ?? 'tech',
        target_headcount: req.target_headcount,
        current_qualified_count: 1,
        min_education: minEdu,
        min_work_years: minYears,
        jd_raw_text: req.jd_raw_text,
        standard_radar_json: {
          专业技术: 85,
          数智应用: 86,
          业务理解: 80,
          项目管理: 78,
          协同沟通: 78,
          创新潜力: 84,
        },
        required_skills_json:
          candidateSkills.length > 0
            ? candidateSkills
            : ['数字化架构', '政企项目落地', 'AI工程化', '跨团队协同'],
        created_at: new Date().toISOString(),
      };
      this.positions.unshift(created);
      this.recordAiCall('job_matcher', 'skill_job_matching', 920, 410, 1180);
      return wrap(created);
    }

    if (m === 'GET' && path === '/positions/shortage-alerts') {
      const alerts: PositionShortageAlertOut[] = this.positions
        .filter((p) => p.current_qualified_count < p.target_headcount)
        .map((p) => {
          const gap = p.target_headcount - p.current_qualified_count;
          const qualifiedCandidates = this.talents
            .filter(
              (t) =>
                EDUCATION_RANK[t.highest_education] >= EDUCATION_RANK[p.min_education] &&
                t.work_years >= p.min_work_years &&
                t.job_id !== p.id,
            )
            .map((t) => ({ talent: t, match: this.computeMatch(p, t) }))
            .sort((a, b) => b.match.total_score - a.match.total_score)
            .slice(0, 3);

          return {
            job_id: p.id,
            job_name: p.job_name,
            dept_id: p.dept_id,
            dept_name: p.dept_name ?? '数字化研发部',
            target_headcount: p.target_headcount,
            current_qualified_count: p.current_qualified_count,
            shortage_gap: gap,
            risk_level: gap >= 2 ? 'high' : 'medium',
            recommended_backups: qualifiedCandidates.map(({ talent, match }) => ({
              talent_id: talent.id,
              full_name: talent.full_name,
              dept_name: talent.dept_name,
              talent_level: talent.talent_level,
              person_status: talent.person_status,
              match_score: match.total_score,
              highlight_reason: match.explanation_json.advantages[0] ?? '胜任力模型高度契合',
            })),
          };
        });
      return wrap(alerts);
    }

    if (m === 'GET' && path === '/positions') {
      return wrap(this.positions);
    }

    const posMatch = path.match(/^\/positions\/(\d+)$/);
    if (posMatch) {
      const id = Number(posMatch[1]);
      const target = this.positions.find((p) => p.id === id);
      if (!target) {
        throw new ApiBusinessError(BUSINESS_ERROR_CODES.NOT_FOUND, '岗位模型不存在', 404);
      }
      if (m === 'PUT') {
        const req = body as PositionUpdateRequest;
        if (req.job_name !== undefined) {
          target.job_name = req.job_name;
          this.talents.forEach((t) => {
            if (t.job_id === id) t.job_name = req.job_name!;
          });
        }
        if (req.target_headcount !== undefined) target.target_headcount = req.target_headcount;
        if (req.min_education !== undefined) target.min_education = req.min_education;
        if (req.min_work_years !== undefined) target.min_work_years = req.min_work_years;
        return wrap(target);
      }
      if (m === 'DELETE') {
        this.positions = this.positions.filter((p) => p.id !== id);
        return wrap({ deleted: true });
      }
    }

    if (m === 'POST' && path === '/matching/job-to-talents') {
      this.ensureSkillEnabled('skill_job_matching');
      const req = body as JobToTalentsMatchRequest;
      const job = this.positions.find((p) => p.id === req.job_id) ?? this.positions[0];
      const includeIn = req.include_in_service ?? true;
      const includeCand = req.include_candidates ?? true;

      const results = this.talents
        .filter((t) => {
          if (!includeIn && t.person_status === 'in_service') return false;
          if (!includeCand && t.person_status === 'candidate_pool') return false;
          return (
            EDUCATION_RANK[t.highest_education] >= EDUCATION_RANK[job.min_education] &&
            t.work_years >= job.min_work_years
          );
        })
        .map((t) => this.computeMatch(job, t))
        .sort((a, b) => b.total_score - a.total_score)
        .slice(0, req.top_k ?? 10);

      return wrap(results);
    }

    if (m === 'POST' && path === '/matching/talent-to-jobs') {
      this.ensureSkillEnabled('skill_job_matching');
      const req = body as TalentToJobsMatchRequest;
      const talent = this.talents.find((t) => t.id === req.talent_id) ?? this.talents[0];
      const results = this.positions
        .filter(
          (job) =>
            EDUCATION_RANK[talent.highest_education] >= EDUCATION_RANK[job.min_education] &&
            talent.work_years >= job.min_work_years,
        )
        .map((job) => this.computeMatch(job, talent))
        .sort((a, b) => b.total_score - a.total_score)
        .slice(0, req.top_k ?? 6);
      return wrap(results);
    }

    // 5. Training & Growth
    if (m === 'GET' && path === '/training/courses') {
      return wrap([...this.courses]);
    }

    const deleteCourse = path.match(/^\/training\/courses\/(\d+)$/);
    if ((m === 'DELETE' && deleteCourse) || (m === 'POST' && path === '/training/courses')) {
      if (!['admin', 'hr'].includes(this.getCurrentUser().role_code)) {
        throw new ApiBusinessError(BUSINESS_ERROR_CODES.FORBIDDEN, '无权管理课程', 403);
      }
    }
    if (m === 'DELETE' && deleteCourse) {
      const id = Number(deleteCourse[1]);
      const course = this.courses.find((item) => item.id === id);
      if (!course) {
        throw new ApiBusinessError(BUSINESS_ERROR_CODES.NOT_FOUND, '培训课程不存在或已被删除', 404);
      }
      const pending = this.approvals.some((item) => {
        const after = item.draft_payload.after as { recommended_courses?: string[] } | undefined;
        return item.status === 'pending' && after?.recommended_courses?.includes(course.course_title);
      });
      const assigned = this.trainingPlans.some((plan) =>
        ['active', 'overdue'].includes(plan.status) && plan.course_items_json.some((c) => c.course_id === id),
      );
      if (pending || assigned) {
        throw new ApiBusinessError(BUSINESS_ERROR_CODES.INVALID_PARAMS, '该课程仍有待审批或未完成的培训计划。', 400);
      }
      this.courses = this.courses.filter((item) => item.id !== id);
      return wrap({ deleted: true });
    }

    if (m === 'POST' && path === '/training/courses') {
      const req = body as TrainingCourseCreate;
      const created: TrainingCourseOut = {
        ...req,
        id: this.nextId(),
        created_at: new Date().toISOString(),
      };
      this.courses.unshift(created);
      return wrap(created);
    }

    const diagMatch = path.match(/^\/training\/diagnosis\/(\d+)$/);
    if (diagMatch && m === 'GET') {
      const talentId = Number(diagMatch[1]);
      const talent = this.talents.find((t) => t.id === talentId) ?? this.talents[0];
      const job = this.positions.find((p) => p.id === talent.job_id) ?? this.positions[0];
      const weaknesses = Object.entries(job.standard_radar_json)
        .map(([dim, std]) => {
          const act = talent.radar_scores[dim] ?? 72;
          return {
            dimension: dim,
            standard_score: std,
            actual_score: act,
            gap: Math.max(0, std - act),
          };
        })
        .filter((w) => w.gap > 0)
        .sort((a, b) => b.gap - a.gap);

      const res: CapabilityDiagnosisData = {
        talent_id: talent.id,
        full_name: talent.full_name,
        job_name: job.job_name,
        weaknesses,
      };
      return wrap(res);
    }

    if (m === 'POST' && path === '/training/plans/generate') {
      if (!this.courses.length) {
        throw new ApiBusinessError(BUSINESS_ERROR_CODES.INVALID_PARAMS, '请先添加培训课程。', 400);
      }
      this.ensureSkillEnabled('skill_training_coach');
      const req = body as { talent_id: number };
      const talent = this.talents.find((t) => t.id === req.talent_id) ?? this.talents[0];
      this.approvals.forEach((ap) => {
        if (ap.target_talent_id === talent.id && ap.approval_type === 'task_dispatch' && ap.status === 'pending') {
          ap.status = 'superseded';
        }
      });
      const apId = this.nextId();
      const approval: HITLApprovalOut = {
        id: apId,
        approval_type: 'task_dispatch',
        thread_id: `thd_plan_${apId}`,
        target_talent_id: talent.id,
        target_talent_name: talent.full_name,
        title: `千人千面短板赋能计划派发确认：${talent.full_name}（${talent.talent_level}）`,
        ai_reason: `training_coach 已对标岗位能力雷达模型诊断出${talent.full_name}的待强化能力项，并从课程资源库匹配 2 门必修课件，待 HR 确认后正式激活。`,
        draft_payload: {
          dispatch_kind: 'training_plan',
          talent_id: talent.id,
          talent_name: talent.full_name,
          plan_title: `${talent.full_name} · 岗位胜任力短板靶向提升计划`,
          before: {
            current_level: talent.talent_level,
            diagnosis_basis: `${talent.job_name ?? '数字化骨干岗'}六维标准分对比`,
          },
          after: {
            plan_title: `${talent.full_name} · 岗位胜任力短板靶向提升计划`,
            due_days: 21,
            recommended_courses: this.courses.slice(0, 2).map((c) => c.course_title),
          },
        },
        status: 'pending',
        reviewer_id: null,
        review_comment: null,
        reviewed_at: null,
        created_at: new Date().toISOString(),
      };
      this.approvals.unshift(approval);
      return wrap({ approval_id: apId, status: 'awaiting_hr_approval' });
    }

    if (m === 'GET' && path === '/training/plans') {
      const u = this.getCurrentUser();
      const filterTalentId = params.get('talent_id') ? Number(params.get('talent_id')) : null;
      let list = [...this.trainingPlans];
      if (u.role_code === 'employee') {
        const myId = u.bound_talent_id ?? 1;
        list = list.filter((p) => p.talent_id === myId);
      } else if (filterTalentId) {
        list = list.filter((p) => p.talent_id === filterTalentId);
      }
      return wrap(list);
    }

    const checkinMatch = path.match(/^\/training\/plans\/(\d+)\/checkin$/);
    if (checkinMatch && m === 'POST') {
      const planId = Number(checkinMatch[1]);
      const plan = this.trainingPlans.find((p) => p.id === planId);
      if (!plan) {
        throw new ApiBusinessError(BUSINESS_ERROR_CODES.NOT_FOUND, '培训计划不存在', 404);
      }
      const req = body as CourseCheckinRequest;
      plan.course_items_json = plan.course_items_json.map((c) =>
        c.course_id === req.course_id
          ? { ...c, checked_in: true, checked_in_at: new Date().toISOString() }
          : c,
      );
      const doneCnt = plan.course_items_json.filter((c) => c.checked_in).length;
      plan.progress_pct = Math.round((doneCnt / Math.max(1, plan.course_items_json.length)) * 100);
      return wrap(plan);
    }

    const quizGenMatch = path.match(/^\/training\/plans\/(\d+)\/quiz\/generate$/);
    if (quizGenMatch && m === 'POST') {
      const planId = Number(quizGenMatch[1]);
      const plan = this.trainingPlans.find((p) => p.id === planId);
      if (!plan) {
        throw new ApiBusinessError(BUSINESS_ERROR_CODES.NOT_FOUND, '培训计划不存在', 404);
      }
      const quiz: ExamQuestionItem[] = [
        {
          question_idx: 0,
          capability_dim: '项目管理',
          question_type: 'single',
          stem: '在政企大型数智化项目推进中，防止需求范围蔓延（Scope Creep）最有效的机制是？',
          options_json: [
            'A. 口头答应所有临时需求并在上线前夜突击改代码',
            'B. 建立里程碑基线契约与变更评审门禁，重大契约调整统一走变更提案与排期确认',
            'C. 取消阶段验收直接一次性年底交付',
          ],
          score_weight: 50,
        },
        {
          question_idx: 1,
          capability_dim: '数智应用',
          question_type: 'single',
          stem: 'LangGraph 工作流在服务器重启后仍能无缝恢复隔夜待 HR 审批的挂起线程，依赖的核心组件是？',
          options_json: [
            'A. 浏览器内存临时变量',
            'B. PostgreSQL Checkpointer 状态持久化存储',
            'C. 静态 CSS 样式表',
          ],
          score_weight: 50,
        },
      ];
      plan.quiz_questions_json = quiz;
      return wrap(plan);
    }

    const quizSubMatch = path.match(/^\/training\/plans\/(\d+)\/quiz\/submit$/);
    if (quizSubMatch && m === 'POST') {
      const planId = Number(quizSubMatch[1]);
      const plan = this.trainingPlans.find((p) => p.id === planId);
      if (!plan) {
        throw new ApiBusinessError(BUSINESS_ERROR_CODES.NOT_FOUND, '培训计划不存在', 404);
      }
      const req = body as QuizSubmitRequest;
      let score = 0;
      for (const ans of req.answers) {
        if (ans.answer.toUpperCase().startsWith('B')) {
          score += 50;
        } else if (ans.answer) {
          score += 25;
        }
      }
      plan.quiz_score = score;
      plan.quiz_passed = score >= 75;
      if (plan.quiz_passed) {
        plan.progress_pct = 100;
        plan.status = 'completed';
        const talent = this.talents.find((t) => t.id === plan.talent_id);
        if (talent) {
          talent.radar_scores['项目管理'] = Math.min(95, (talent.radar_scores['项目管理'] ?? 73) + 5);
          this.growthEvents.push({
            id: this.nextId(),
            talent_id: talent.id,
            event_type: 'training_passed',
            event_title: `通过《${plan.plan_title}》课后 AI 随堂考核（${score} 分）`,
            summary: '完成全部靶向短板课件打卡并通过随堂测验，项目管理胜任力维度提升 +5 分。',
            snapshot_json: {
              level: talent.talent_level,
              score,
              radar_scores: { ...talent.radar_scores },
            },
            occurred_at: new Date().toISOString(),
          });
        }
      }
      return wrap(plan);
    }

    // 6. Chat Sessions & KB Documents
    if (m === 'GET' && path === '/chat/sessions') {
      const sessionType = params.get('session_type') as SessionType | null;
      let list = [...this.chatSessions];
      if (sessionType) {
        list = list.filter((s) => s.session_type === sessionType);
      }
      list.sort((a, b) => b.updated_at.localeCompare(a.updated_at));
      return wrap(list);
    }

    const chatMsgMatch = path.match(/^\/chat\/sessions\/(\d+)\/messages$/);
    if (chatMsgMatch && m === 'GET') {
      const sId = Number(chatMsgMatch[1]);
      const msgs = this.chatMessages
        .filter((msg) => msg.session_id === sId)
        .sort((a, b) => a.created_at.localeCompare(b.created_at));
      return wrap(msgs);
    }

    const chatDelMatch = path.match(/^\/chat\/sessions\/(\d+)$/);
    if (chatDelMatch && m === 'DELETE') {
      const sId = Number(chatDelMatch[1]);
      this.chatSessions = this.chatSessions.filter((s) => s.id !== sId);
      this.chatMessages = this.chatMessages.filter((msg) => msg.session_id !== sId);
      return wrap({ deleted: true });
    }

    if (m === 'GET' && path === '/kb/documents') {
      const u = this.getCurrentUser();
      const allowedLevels = this.getAllowedVisibility(u.role_code);
      const visible =
        u.role_code === 'admin' || u.role_code === 'hr'
          ? this.kbDocs
          : this.kbDocs.filter((d) => allowedLevels.includes(d.visibility_level));
      return wrap(visible);
    }

    if (m === 'POST' && path === '/kb/documents/upload') {
      let docTitle = '2026数字化人才专项培养实施办法.pdf';
      let vis: VisibilityLevel = 'public';
      let ext = 'pdf';
      if (body instanceof FormData) {
        const f = body.get('file');
        if (f instanceof File) {
          docTitle = (body.get('doc_title') as string) || f.name;
          ext = f.name.split('.').pop()?.toLowerCase() || 'pdf';
        } else if (body.get('doc_title')) {
          docTitle = String(body.get('doc_title'));
        }
        const v = body.get('visibility_level');
        if (v === 'public' || v === 'hr' || v === 'executive') {
          vis = v;
        }
      }
      const allowed = ['pdf', 'docx', 'txt', 'xlsx'];
      if (!allowed.includes(ext)) {
        throw new ApiBusinessError(
          BUSINESS_ERROR_CODES.UNSUPPORTED_FILE_TYPE,
          '制度知识库仅支持上传 PDF / Word(.docx) / TXT / Excel(.xlsx) 文档',
          400,
        );
      }
      const created: KBDocumentOut = {
        id: this.nextId(),
        doc_title: docTitle,
        file_ext: ext,
        visibility_level: vis,
        chunk_count: 26 + Math.floor(Math.random() * 20),
        index_status: 'ready',
        uploaded_by: this.getCurrentUser().id,
        created_at: new Date().toISOString(),
      };
      this.kbDocs.unshift(created);
      this.recordAudit('upload_kb_doc', 'kb_document', String(created.id), {
        doc_title: created.doc_title,
        visibility_level: created.visibility_level,
      });
      return wrap(created);
    }

    const kbDelMatch = path.match(/^\/kb\/documents\/(\d+)$/);
    if (kbDelMatch && m === 'DELETE') {
      const id = Number(kbDelMatch[1]);
      this.kbDocs = this.kbDocs.filter((d) => d.id !== id);
      return wrap({ deleted: true });
    }

    // 7. Skills, HITL Approvals & Admin Audit
    if (m === 'GET' && path === '/skills') {
      return wrap(this.skills);
    }

    if (m === 'POST' && path === '/skills/dify/register') {
      const req = body as DifySkillRegisterRequest;
      const created: SkillComponentOut = {
        id: this.nextId(),
        skill_code: req.skill_code,
        skill_name: req.skill_name,
        provider_type: 'dify',
        is_enabled: 1,
        custom_preference_rule: req.custom_preference_rule ?? '通过 Dify 低代码画布扩展接入政企定制盘点流。',
        config_json: {
          dify_base_url: req.dify_base_url,
          dify_api_key: `${req.dify_api_key.slice(0, 8)}****`,
        },
        call_count: 0,
        updated_at: new Date().toISOString(),
      };
      this.skills.push(created);
      this.recordAudit('register_dify_skill', 'skill_component', created.skill_code, {
        skill_name: created.skill_name,
      });
      return wrap(created);
    }

    const skillExecMatch = path.match(/^\/skills\/([^/]+)\/execute$/);
    if (skillExecMatch && m === 'POST') {
      const code = skillExecMatch[1];
      this.ensureSkillEnabled(code);
      const sk = this.skills.find((s) => s.skill_code === code);
      return wrap({
        skill_code: code,
        provider_type: sk?.provider_type ?? 'builtin',
        status: 'succeeded',
        executed_at: new Date().toISOString(),
        output_summary: `技能【${sk?.skill_name ?? code}】执行完成：已扫描全库 ${this.talents.length} 份人才档案与 ${this.positions.length} 个核心岗位模型，注入业务偏好规则「${sk?.custom_preference_rule ?? '默认标准'}」，产出盘点摘要就绪。`,
      });
    }

    const skillPutMatch = path.match(/^\/skills\/([^/]+)$/);
    if (skillPutMatch && m === 'PUT') {
      const code = skillPutMatch[1];
      const sk = this.skills.find((s) => s.skill_code === code);
      if (!sk) {
        throw new ApiBusinessError(BUSINESS_ERROR_CODES.NOT_FOUND, '技能组件不存在', 404);
      }
      const req = body as SkillComponentUpdateRequest;
      sk.is_enabled = req.is_enabled;
      if (req.custom_preference_rule !== undefined) {
        sk.custom_preference_rule = req.custom_preference_rule;
      }
      if (req.config_json !== undefined) {
        sk.config_json = req.config_json;
      }
      sk.updated_at = new Date().toISOString();
      this.recordAudit('toggle_skill', 'skill_component', code, {
        is_enabled: sk.is_enabled,
        custom_preference_rule: sk.custom_preference_rule,
      });
      return wrap(sk);
    }

    if (m === 'GET' && path === '/approvals') {
      const status = params.get('status') as ApprovalStatus | null;
      const apType = params.get('approval_type') as ApprovalType | null;
      let list = [...this.approvals];
      if (status) list = list.filter((a) => a.status === status);
      if (apType) list = list.filter((a) => a.approval_type === apType);
      const paged: PaginatedData<HITLApprovalOut> = {
        items: list,
        total: list.length,
        page: 1,
        page_size: 50,
      };
      return wrap(paged);
    }

    const approveMatch = path.match(/^\/approvals\/(\d+)\/approve$/);
    if (approveMatch && m === 'POST') {
      const id = Number(approveMatch[1]);
      const ap = this.approvals.find((a) => a.id === id);
      if (!ap) {
        throw new ApiBusinessError(BUSINESS_ERROR_CODES.NOT_FOUND, '审批单不存在', 404);
      }
      if (ap.status !== 'pending') {
        throw new ApiBusinessError(
          BUSINESS_ERROR_CODES.APPROVAL_ALREADY_PROCESSED,
          '该审批事项已处理或已被新草稿替代，请勿重复提交',
          409,
        );
      }
      const req = body as HITLApproveRequest;
      const finalPayload = req.modified_payload ?? ap.draft_payload;
      ap.draft_payload = finalPayload;
      ap.status = 'approved';
      ap.reviewer_id = this.getCurrentUser().id;
      ap.review_comment = req.review_comment || '核对无误，同意唤醒工作流正式生效';
      ap.reviewed_at = new Date().toISOString();

      const talent = this.talents.find((t) => t.id === ap.target_talent_id);
      if (talent) {
        const afterBlock = (finalPayload.after ?? {}) as Record<string, unknown>;
        if (ap.approval_type === 'archive_merge') {
          if (typeof afterBlock.work_years === 'number') {
            talent.work_years = afterBlock.work_years;
          }
          if (Array.isArray(afterBlock.skills)) {
            talent.profile_tags.skills = afterBlock.skills.map(String);
          }
          talent.updated_at = new Date().toISOString();
        } else if (ap.approval_type === 'level_change') {
          const nextLvl = (afterBlock.talent_level ?? finalPayload.new_level ?? 'L4') as TalentLevel;
          const prevLvl = talent.talent_level;
          talent.talent_level = nextLvl;
          this.growthEvents.push({
            id: this.nextId(),
            talent_id: talent.id,
            event_type: 'level_upgraded',
            event_title: `经 HR 核准能力等级由 ${prevLvl} 正式调整为 ${nextLvl}`,
            summary: ap.review_comment,
            snapshot_json: {
              level: nextLvl,
              score: 88,
              radar_scores: { ...talent.radar_scores },
            },
            occurred_at: new Date().toISOString(),
          });
        } else if (ap.approval_type === 'task_dispatch') {
          if (finalPayload.dispatch_kind === 'assessment_paper') {
            const paperId = Number(finalPayload.assessment_id);
            const paper = this.assessments.find((a) => a.id === paperId);
            if (paper) {
              paper.status = 'assigned';
              paper.assigned_at = new Date().toISOString();
              if (typeof afterBlock.paper_title === 'string') {
                paper.paper_title = afterBlock.paper_title;
              }
              if (typeof afterBlock.time_limit_minutes === 'number') {
                paper.time_limit_minutes = afterBlock.time_limit_minutes;
                paper.remaining_seconds = afterBlock.time_limit_minutes * 60;
              }
            }
          } else {
            const coursesList = Array.isArray(afterBlock.recommended_courses)
              ? afterBlock.recommended_courses.map(String)
              : this.courses.slice(0, 2).map((c) => c.course_title);
            this.trainingPlans.unshift({
              id: this.nextId(),
              talent_id: talent.id,
              talent_name: talent.full_name,
              source_assessment_id: null,
              plan_title:
                typeof afterBlock.plan_title === 'string'
                  ? afterBlock.plan_title
                  : `${talent.full_name} · 靶向能力提升计划`,
              weakness_diagnosis: [
                { dimension: '项目管理', standard_score: 78, actual_score: 72, gap: 6 },
              ],
              course_items_json: coursesList.map((title, idx) => ({
                course_id: this.courses.find((c) => c.course_title === title)?.id ?? idx + 1,
                course_title: title,
                checked_in: false,
                checked_in_at: null,
              })),
              progress_pct: 0,
              quiz_questions_json: null,
              quiz_score: null,
              quiz_passed: null,
              due_date: new Date(Date.now() + 14 * 86400 * 1000).toISOString(),
              status: 'active',
              created_at: new Date().toISOString(),
            });
          }
        }

        if (talent.user_id) {
          this.notifications.unshift({
            id: this.nextId(),
            receiver_user_id: talent.user_id,
            notify_type:
              ap.approval_type === 'task_dispatch' ? 'training_assigned' : 'exam_assigned',
            title: `HR 已核准生效：${ap.title}`,
            content: ap.review_comment ?? '请前往个人中心查看最新任务或档案职级。',
            link_path: ap.approval_type === 'level_change' ? '/training' : '/assessments',
            is_read: 0,
            created_at: new Date().toISOString(),
          });
        }
      }

      this.recordAudit('approve_hitl', 'hitl_approval', String(id), {
        approval_type: ap.approval_type,
        modified: Boolean(req.modified_payload),
      });
      return wrap(ap);
    }

    const rejectMatch = path.match(/^\/approvals\/(\d+)\/reject$/);
    if (rejectMatch && m === 'POST') {
      const id = Number(rejectMatch[1]);
      const ap = this.approvals.find((a) => a.id === id);
      if (!ap) {
        throw new ApiBusinessError(BUSINESS_ERROR_CODES.NOT_FOUND, '审批单不存在', 404);
      }
      if (ap.status !== 'pending') {
        throw new ApiBusinessError(
          BUSINESS_ERROR_CODES.APPROVAL_ALREADY_PROCESSED,
          '该审批事项已处理，请勿重复提交',
          409,
        );
      }
      const req = body as HITLRejectRequest;
      ap.status = 'rejected';
      ap.reviewer_id = this.getCurrentUser().id;
      ap.review_comment = req.review_comment;
      ap.reviewed_at = new Date().toISOString();
      this.recordAudit('reject_hitl', 'hitl_approval', String(id), {
        review_comment: req.review_comment,
      });
      return wrap(ap);
    }

    if (m === 'GET' && path === '/admin/audit-logs') {
      const action = params.get('action') ?? '';
      const username = (params.get('username') ?? '').trim().toLowerCase();
      let list = [...this.auditLogs];
      if (action) list = list.filter((l) => l.action === action);
      if (username) list = list.filter((l) => l.username.toLowerCase().includes(username));
      const paged: PaginatedData<AuditLogOut> = {
        items: list,
        total: list.length,
        page: 1,
        page_size: 50,
      };
      return wrap(paged);
    }

    if (m === 'GET' && path === '/admin/ai-call-logs') {
      const agentType = params.get('agent_type') ?? '';
      const status = params.get('status') ?? '';
      let list = [...this.aiCallLogs];
      if (agentType) list = list.filter((l) => l.agent_type === agentType);
      if (status) list = list.filter((l) => l.status === status);

      const totalCalls = this.aiCallLogs.length;
      const totalTokens = this.aiCallLogs.reduce(
        (acc, item) => acc + item.prompt_tokens + item.completion_tokens,
        0,
      );
      const avgLatency = Math.round(
        this.aiCallLogs.reduce((acc, item) => acc + item.latency_ms, 0) /
          Math.max(1, totalCalls),
      );
      const errCnt = this.aiCallLogs.filter((i) => i.status === 'error').length;

      const res: AICallLogPageData = {
        items: list,
        total: list.length,
        page: 1,
        page_size: 50,
        summary: {
          total_calls: totalCalls,
          total_tokens: totalTokens,
          avg_latency_ms: avgLatency,
          error_rate: Number(((errCnt / Math.max(1, totalCalls)) * 100).toFixed(1)),
        },
      };
      return wrap(res);
    }

    throw new ApiBusinessError(
      BUSINESS_ERROR_CODES.NOT_FOUND,
      `未匹配的演示接口路径：${m} ${path}`,
      404,
    );
  }

  private getAllowedVisibility(role: UserRole): VisibilityLevel[] {
    if (role === 'admin' || role === 'executive') {
      return ['public', 'hr', 'executive'];
    }
    if (role === 'hr') {
      return ['public', 'hr'];
    }
    return ['public'];
  }

  async generateReportBlob(req: AskDataExportRequest): Promise<Blob> {
    await new Promise((r) => setTimeout(r, 260));
    const msg = this.chatMessages.find((m) => m.id === req.message_id);
    const chart = msg?.chart_payload;
    this.recordAudit('export_report', 'ask_data_report', String(req.session_id), {
      report_title: req.report_title,
      export_format: req.export_format,
      has_chart_snapshot: Boolean(req.chart_image_base64),
    });

    const tableRowsText = (chart?.rows ?? [])
      .map((r) => (chart?.columns ?? []).map((c) => `${c}: ${String(r[c] ?? '')}`).join(' | '))
      .join('\n');

    const content = [
      `====================================================================`,
      `${req.report_title}`,
      `导出格式：${req.export_format.toUpperCase()} · 生成时间：${new Date().toLocaleString('zh-CN')}`,
      `高清 2x 图表快照内嵌状态：${req.chart_image_base64 ? '已直嵌前端 ECharts 2x PNG 快照' : '无图表（已降级为结构化统计明细表）'}`,
      `====================================================================`,
      ``,
      `【一、只读安全统计 SQL 溯源（vanna_readonly）】`,
      chart?.generated_sql ?? 'SELECT * FROM talent_archives WHERE deleted_at IS NULL;',
      ``,
      `【二、结构化统计结果明细】`,
      tableRowsText || '暂无明细行',
      ``,
      `【三、AI 数据决策研判与行动建议】`,
      msg?.content ?? '已完成人才结构统计与梯队调配研判。',
    ].join('\n');

    const mime =
      req.export_format === 'pdf'
        ? 'application/pdf'
        : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    return new Blob([content], { type: mime });
  }

  async streamSSE(
    rawPath: string,
    body: unknown,
    signal: AbortSignal,
    onEvent: (evt: UnifiedSSEEvent) => void,
  ): Promise<void> {
    const path = rawPath.replace(/^\/api\/v1/, '');
    const u = this.getCurrentUser();

    const sleepOrAbort = (ms: number) =>
      new Promise<void>((resolve, reject) => {
        if (signal.aborted) {
          reject(new DOMException('Aborted', 'AbortError'));
          return;
        }
        const timer = window.setTimeout(() => {
          signal.removeEventListener('abort', onAbort);
          resolve();
        }, ms);
        function onAbort() {
          window.clearTimeout(timer);
          reject(new DOMException('Aborted', 'AbortError'));
        }
        signal.addEventListener('abort', onAbort, { once: true });
      });

    if (path === '/ask-data/stream') {
      this.ensureSkillEnabled('skill_vanna_ask_data');
      const req = body as AskDataStreamRequest;
      const q = req.question.trim();

      // SQL Guard Block check (40004)
      if (/(删除|清空|修改|更新|drop\s|delete\s|update\s|truncate\s|alter\s|insert\s)/i.test(q)) {
        onEvent({
          event: 'step_status',
          data: { step: 'generating_sql', label: 'SQLGlot 语法安全守卫正在校验查询指令...' },
        });
        await sleepOrAbort(260);
        onEvent({
          event: 'error',
          data: {
            code: BUSINESS_ERROR_CODES.SQL_GUARD_BLOCKED,
            message: '智能问数仅支持只读统计查询（SELECT），安全沙箱已拦截修改/删除类指令。',
          },
        });
        return;
      }

      let sessionId = req.session_id ?? null;
      if (!sessionId) {
        sessionId = this.nextId();
        this.chatSessions.unshift({
          id: sessionId,
          user_id: u.id,
          session_type: 'ask_data',
          title: q.slice(0, 28),
          context_meta: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
      }
      const userMsgId = this.nextId();
      this.chatMessages.push({
        id: userMsgId,
        session_id: sessionId,
        sender_role: 'user',
        content: q,
        citations: null,
        generated_sql: null,
        chart_payload: null,
        created_at: new Date().toISOString(),
      });

      const assistantMsgId = this.nextId();
      onEvent({
        event: 'meta',
        data: { session_id: sessionId, message_id: assistantMsgId, request_id: `req_sse_${assistantMsgId}` },
      });

      onEvent({
        event: 'step_status',
        data: { step: 'retrieving', label: '正在从 col_vanna_training 检索政企统计口径与 DDL 范例...' },
      });
      await sleepOrAbort(280);

      onEvent({
        event: 'step_status',
        data: { step: 'generating_sql', label: '正在生成只读 PostgreSQL 语句并通过 SQLGlot 安全校验...' },
      });
      await sleepOrAbort(320);

      onEvent({
        event: 'step_status',
        data: { step: 'querying_db', label: '正在通过 vanna_readonly 只读账号执行聚合统计...' },
      });
      await sleepOrAbort(260);

      const { chartPayload, analysisText } = this.buildAskDataMockResult(q);
      onEvent({ event: 'chart_data', data: chartPayload });

      onEvent({
        event: 'step_status',
        data: { step: 'analyzing', label: 'data_decision 智能体正在研判人才结构异常与调配建议...' },
      });
      await sleepOrAbort(180);

      let partial = '';
      const chunks = analysisText.match(/.{1,10}/gs) ?? [analysisText];
      try {
        for (const piece of chunks) {
          await sleepOrAbort(35);
          partial += piece;
          onEvent({ event: 'delta', data: { content: piece } });
        }
        this.chatMessages.push({
          id: assistantMsgId,
          session_id: sessionId,
          sender_role: 'assistant',
          content: partial,
          citations: null,
          generated_sql: chartPayload.generated_sql,
          chart_payload: chartPayload,
          created_at: new Date().toISOString(),
        });
        this.recordAiCall('data_decision', 'skill_vanna_ask_data', 860, 390, 1420);
        onEvent({
          event: 'done',
          data: { token_usage: { prompt_tokens: 860, completion_tokens: 390 }, latency_ms: 1420 },
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          this.chatMessages.push({
            id: assistantMsgId,
            session_id: sessionId,
            sender_role: 'assistant',
            content: `${partial}\n\n[用户已中止生成]`,
            citations: null,
            generated_sql: chartPayload.generated_sql,
            chart_payload: chartPayload,
            created_at: new Date().toISOString(),
          });
          return;
        }
        throw err;
      }
      return;
    }

    if (path === '/kb/chat/stream') {
      this.ensureSkillEnabled('skill_policy_rag');
      const req = body as KBChatStreamRequest;
      const q = req.question.trim();
      let sessionId = req.session_id ?? null;
      if (!sessionId) {
        sessionId = this.nextId();
        this.chatSessions.unshift({
          id: sessionId,
          user_id: u.id,
          session_type: 'policy_rag',
          title: q.slice(0, 26),
          context_meta: null,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        });
      }
      this.chatMessages.push({
        id: this.nextId(),
        session_id: sessionId,
        sender_role: 'user',
        content: q,
        citations: null,
        generated_sql: null,
        chart_payload: null,
        created_at: new Date().toISOString(),
      });

      const assistantMsgId = this.nextId();
      onEvent({
        event: 'meta',
        data: { session_id: sessionId, message_id: assistantMsgId, request_id: `req_kb_${assistantMsgId}` },
      });

      const allowedVis = this.getAllowedVisibility(u.role_code);
      onEvent({
        event: 'step_status',
        data: {
          step: 'retrieving',
          label: `正在按角色权限白名单（${allowedVis.join('/')}）检索 col_policy_chunks...`,
        },
      });
      await sleepOrAbort(300);

      onEvent({
        event: 'step_status',
        data: { step: 'reranking', label: '正在执行 gte-rerank-v2 语义重排与 0.35 零幻觉阈值核验...' },
      });
      await sleepOrAbort(280);

      const { citations, answer } = this.buildPolicyMockAnswer(q, allowedVis, u.role_code);
      onEvent({ event: 'citations', data: { citations } });

      onEvent({
        event: 'step_status',
        data: { step: 'analyzing', label: '正在严格依据召回制度条款生成可溯源回答...' },
      });

      let partial = '';
      const chunks = answer.match(/.{1,12}/gs) ?? [answer];
      try {
        for (const piece of chunks) {
          await sleepOrAbort(32);
          partial += piece;
          onEvent({ event: 'delta', data: { content: piece } });
        }
        this.chatMessages.push({
          id: assistantMsgId,
          session_id: sessionId,
          sender_role: 'assistant',
          content: partial,
          citations,
          generated_sql: null,
          chart_payload: null,
          created_at: new Date().toISOString(),
        });
        this.recordAiCall('policy_rag', 'skill_policy_rag', 780, 310, 1180);
        onEvent({
          event: 'done',
          data: { token_usage: { prompt_tokens: 780, completion_tokens: 310 }, latency_ms: 1180 },
        });
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') {
          this.chatMessages.push({
            id: assistantMsgId,
            session_id: sessionId,
            sender_role: 'assistant',
            content: `${partial}\n\n[用户已中止生成]`,
            citations,
            generated_sql: null,
            chart_payload: null,
            created_at: new Date().toISOString(),
          });
          return;
        }
        throw err;
      }
      return;
    }

    if (path === '/talents/rag/stream') {
      this.ensureSkillEnabled('skill_semantic_search');
      const req = body as TalentRAGStreamRequest;
      const selected = this.talents.filter((t) => req.talent_ids.includes(t.id));
      const targets = selected.length > 0 ? selected : [this.talents[0]];
      const msgId = this.nextId();
      onEvent({
        event: 'meta',
        data: { session_id: req.session_id ?? this.nextId(), message_id: msgId, request_id: `req_trag_${msgId}` },
      });
      onEvent({
        event: 'step_status',
        data: {
          step: 'retrieving',
          label: `正在调取 ${targets.map((t) => t.full_name).join('、')} 的结构化履历、测评雷达与项目事实...`,
        },
      });
      await sleepOrAbort(300);
      onEvent({
        event: 'step_status',
        data: { step: 'analyzing', label: '正在生成零编造事实对比与培养风险研判...' },
      });

      const lines =
        targets.length === 1
          ? [
              `### ${targets[0].full_name} · 单档案深度研判（针对提问：「${req.question}」）\n\n`,
              `- **核心技术与履历优势**：${targets[0].highest_education}（${targets[0].school_name ?? '重点高校'}），累计 ${targets[0].work_years} 年政企数字化经验，当前职级 **${targets[0].talent_level}**（潜力评级 **${targets[0].potential_grade}**）。擅长 ${(targets[0].profile_tags.skills ?? []).join('、')}，代表实绩：${targets[0].work_experiences[0]?.highlights ?? ''}\n`,
              `- **短板与培养风险识别**：六维能力雷达中最低项为 **${Object.entries(targets[0].radar_scores).sort((a, b) => a[1] - b[1])[0]?.[0] ?? '项目管理'}（${Object.entries(targets[0].radar_scores).sort((a, b) => a[1] - b[1])[0]?.[1] ?? 73} 分）**，若直接独立承担跨厅局大型交付需配备资深项目经理协同辅导。\n`,
              `- **岗位调配建议**：高度适配 **${(targets[0].profile_tags.fit_positions ?? ['核心研发岗']).join(' / ')}**。`,
            ].join('')
          : [
              `### 多候选人横向对比研判（${targets.map((t) => t.full_name).join(' vs ')}）\n\n`,
              ...targets.map(
                (t, idx) =>
                  `${idx + 1}. **${t.full_name}**（${t.person_status === 'in_service' ? '在职员工' : '外部储备'} · ${t.highest_education} · ${t.work_years}年 · ${t.talent_level}）：核心强项为 ${(t.profile_tags.skills ?? []).slice(0, 3).join('、')}（专业技术 ${t.radar_scores['专业技术'] ?? 85} 分 / 数智应用 ${t.radar_scores['数智应用'] ?? 84} 分）；代表项目「${t.project_experiences[0]?.name ?? '政企数字化专项'}」。\n`,
              ),
              `\n- **综合录用/调配结论**：若追求**内部业务零磨合与快速顶岗**，优先启用在职骨干；若追求**前沿多智能体架构突破与补齐高阶编制缺口**，学历与专业技术雷达分更高的候选人更具长期领军潜力，建议安排架构情景加试后定夺。`,
            ].join('');

      const chunks = lines.match(/.{1,12}/gs) ?? [lines];
      for (const piece of chunks) {
        await sleepOrAbort(30);
        onEvent({ event: 'delta', data: { content: piece } });
      }
      onEvent({
        event: 'done',
        data: { token_usage: { prompt_tokens: 910, completion_tokens: 360 }, latency_ms: 1290 },
      });
    }
  }

  private buildAskDataMockResult(q: string): {
    chartPayload: SSEChartDataPayload;
    analysisText: string;
  } {
    if (q.includes('学历') || q.includes('博士') || q.includes('硕士')) {
      const counts = new Map<string, number>();
      this.talents.forEach((t) => {
        counts.set(t.highest_education, (counts.get(t.highest_education) ?? 0) + 1);
      });
      const rows = Array.from(counts.entries()).map(([edu, cnt]) => ({
        学历层次: edu,
        人才数量: cnt,
      }));
      return {
        chartPayload: {
          generated_sql:
            'SELECT highest_education AS 学历层次, COUNT(*) AS 人才数量 FROM talent_archives WHERE deleted_at IS NULL GROUP BY highest_education ORDER BY 人才数量 DESC;',
          recommended_chart: 'pie',
          columns: ['学历层次', '人才数量'],
          rows,
        },
        analysisText:
          '### 学历结构诊断与引进建议\n\n1. **硕博高学历底座稳固**：当前在库人才中硕士与博士占比达 **60.0%**，显著优于传统政企信息化团队基准线，能够支撑大模型编排与数据治理算法攻坚。\n2. **博士领军密度仍偏稀缺**：博士人才总量仅 2 人（其中 1 人尚在外部储备库未转正），建议加快储备博士候选人【顾清源】的签约审批，化解 AI创新中心高阶架构师编制缺口。',
      };
    }

    if (q.includes('雷达') || q.includes('能力维度') || q.includes('均分')) {
      const dims = ['专业技术', '数智应用', '业务理解', '项目管理', '协同沟通', '创新潜力'];
      const rows = dims.map((d) => {
        const avg =
          this.talents.reduce((s, t) => s + (t.radar_scores[d] ?? 78), 0) /
          Math.max(1, this.talents.length);
        return { 能力维度: d, 全员平均分: Number(avg.toFixed(1)) };
      });
      return {
        chartPayload: {
          generated_sql:
            "SELECT dim_key AS 能力维度, ROUND(AVG((radar_scores->>dim_key)::numeric), 1) AS 全员平均分 FROM talent_archives, jsonb_object_keys(radar_scores) AS dim_key WHERE deleted_at IS NULL GROUP BY dim_key;",
          recommended_chart: 'radar',
          columns: ['能力维度', '全员平均分'],
          rows,
        },
        analysisText:
          '### 全员六维能力雷达均衡度剖析\n\n- **技术与数智双强**：全员在 `数智应用` 与 `专业技术` 维度平均分处于高位，表明前期 AI 工程化转型见效明显。\n- **项目管理为共性短板**：研发序列人员在复杂政企里程碑管控维度均分相对偏低，建议由 HR 批量启用《政企数智化大型项目里程碑与风险治理实务》开展集中轮训。',
      };
    }

    if (q.includes('职级') || q.includes('等级') || q.includes('梯队')) {
      const levels: TalentLevel[] = ['L1', 'L2', 'L3', 'L4', 'L5'];
      const rows = levels.map((lvl) => ({
        能力职级: lvl,
        人数: this.talents.filter((t) => t.talent_level === lvl).length,
      }));
      return {
        chartPayload: {
          generated_sql:
            'SELECT talent_level AS 能力职级, COUNT(*) AS 人数 FROM talent_archives WHERE deleted_at IS NULL GROUP BY talent_level ORDER BY talent_level ASC;',
          recommended_chart: 'line',
          columns: ['能力职级', '人数'],
          rows,
        },
        analysisText:
          '### 数字化职级金字塔结构研判\n\n- **腰部 L3 骨干力量充沛**：`L3` 级核心骨干占全库主体，呈现健康的橄榄型中坚结构。\n- **塔尖 L5 首席专家空缺**：当前最高职级止步于 `L4`（共 6 人），尚无 `L5` 首席领军人才，建议从 AI创新中心与数据治理部绩优 `L4` 专家中启动年度破格评聘。',
      };
    }

    // Default: department breakdown (youth / backbone / overall)
    const deptCounts = this.departments.map((d) => {
      const list = this.talents.filter((t) => t.dept_id === d.id);
      const backbone = list.filter((t) => LEVEL_RANK[t.talent_level] >= 3).length;
      return {
        部门名称: d.dept_name,
        人才总数: list.length,
        L3及以上骨干数: backbone,
      };
    });

    return {
      chartPayload: {
        generated_sql:
          "SELECT dept_name AS 部门名称, COUNT(*) AS 人才总数, COUNT(*) FILTER (WHERE talent_level IN ('L3','L4','L5')) AS L3及以上骨干数 FROM talent_archives WHERE deleted_at IS NULL GROUP BY dept_name ORDER BY 人才总数 DESC;",
        recommended_chart: 'bar',
        columns: ['部门名称', '人才总数', 'L3及以上骨干数'],
        rows: deptCounts,
      },
      analysisText:
        '### 各部门人才与核心骨干分布研判\n\n1. **研发与 AI 创新双核驱动**：`AI创新中心` 与 `数字化研发部` 汇聚了全单位超过 `55%` 的数字化人才与 `L3+` 骨干，技术底座厚度良好。\n2. **数据治理与交付端需梯队输血**：`数据治理部` 存在初级人员（`L1`）培养衔接周期，且 `AI智能体架构师` 岗位仍有 **2 人编制缺口**，建议结合【人岗匹配与预警】模块推进储备人才转正补位。',
    };
  }

  private buildPolicyMockAnswer(
    q: string,
    allowedVis: VisibilityLevel[],
    role: UserRole,
  ): { citations: CitationItem[]; answer: string } {
    const lower = q.toLowerCase();

    // Check executive-only topics (bonus / incentive / executive cadre)
    if (lower.includes('激励') || lower.includes('奖金') || lower.includes('高管') || lower.includes('干部梯队')) {
      if (!allowedVis.includes('executive')) {
        return {
          citations: [],
          answer: `当前账号角色（**${role}**）授权检索范围（${allowedVis.join(' / ')}）内**未检索到相关公开制度依据**（重排最高相关度 \`< 0.35\`）。\n\n> 零幻觉安全护栏提示：涉及管理决策层专项激励或未公开人事条款的内容受 Milvus 标量权限隔离保护，系统严格拒绝猜测或编造，请联系人力资源部或上级管理层核实。`,
        };
      }
      return {
        citations: [
          {
            kb_doc_id: 3,
            doc_title: '核心骨干专项激励与关键岗位干部梯队决策方案.pdf',
            section_title: '第二章 第六条（L4-L5 关键架构岗专项津贴与项目激励）',
            snippet:
              '第六条 列入单位关键缺口岗位（如 AI智能体架构师、政务数据治理专家）且年度考核达 L4 及以上的核心骨干，享受月度数字化攻坚津贴及省级重点项目终验专项绩效倾斜，激励额度与带教梯队出师率挂钩。',
          },
        ],
        answer:
          '依据管理决策级制度《核心骨干专项激励与关键岗位干部梯队决策方案.pdf》规定：\n\n1. **适用对象**：受聘于关键缺口技术岗位（如 `AI智能体架构师`、`政务数据治理专家`）且职级达到 **L4 及以上** 的核心领军骨干。\n2. **激励与考核挂钩机制**：享受月度数字化攻坚专项津贴与重点项目终验绩效倾斜，且全额发放须与**青年骨干带教出师率（指导 L2/L3 完成短板赋能过关）**联动考核。',
      };
    }

    // Check HR-level topics (dedup merge / onboarding / grading rule)
    if (lower.includes('查重') || lower.includes('合并') || lower.includes('定级') || lower.includes('晋升') || lower.includes('l4') || lower.includes('l3')) {
      if (!allowedVis.includes('hr')) {
        return {
          citations: [
            {
              kb_doc_id: 1,
              doc_title: '全员考勤与培训发展通用办法（2026修订版）.pdf',
              section_title: '第五章 第十二条（测训联动与晋升资格通用原则）',
              snippet:
                '第十二条 员工申请能力职级晋升须参加岗位自适应在线测评，存在短板维度者须先完成定制学习计划全部课件打卡并通过课后随堂测验（>=75分），最终定级结果以人力资源部正式核准通知为准。',
            },
          ],
          answer:
            '依据面向全员公开的《全员考勤与培训发展通用办法（2026修订版）.pdf》：\n\n- 员工参与职级晋升评议前，需完成系统派发的岗位在线能力测评；若识别出能力短板维度，须按期完成定制培训课件打卡并通过课后 AI 随堂测验（**75 分及以上**）。\n- 具体内部定级细则与查重操作参数属于 HR 业务级制度范畴，最终晋级生效以人力资源部审核结果为准。',
        };
      }
      return {
        citations: [
          {
            kb_doc_id: 2,
            doc_title: 'HR人才引进、查重合并与数字化定级操作细则.docx',
            section_title: '第三章 第四条 & 第四章 第九条（晋升门槛与查重 HITL 门禁）',
            snippet:
              '第四条 技术序列晋升 L4 专家须具备硕士满 5 年（或博士满 3 年）经验且最新岗位测评总分 >= 85 分。第九条 新导入简历向量相似度 >= 0.88 时系统强制挂起生成合并草稿，经 HR 核准合并后原档案关联测评与培训记录须全量迁移保留。',
          },
          {
            kb_doc_id: 1,
            doc_title: '全员考勤与培训发展通用办法（2026修订版）.pdf',
            section_title: '第五章 第十二条（测训联动闭环）',
            snippet:
              '第十二条 存在短板维度者须完成千人千面培训计划打卡并通过随堂测验（>=75分）。',
          },
        ],
        answer:
          '综合《HR人才引进、查重合并与数字化定级操作细则.docx》与全员培训办法，核心规定如下：\n\n1. **L4 专家晋升门槛**：硕士满 **5 年**（博士满 **3 年**）数字化经验，近一年自适应测评总分 **>= 85 分**，且短板培训随堂考核达标（**>= 75 分**）。\n2. **档案查重合并红线**：新导入简历 `Milvus` 相似度 `>= 0.88` 时自动挂起至 HITL 审批中心，**严禁直接静默覆盖**；HR 批准合并后，副档案历史测评、匹配与培训台账无损过户至主档案。',
      };
    }

    // Check training / exam / attendance public rules
    if (lower.includes('培训') || lower.includes('打卡') || lower.includes('测验') || lower.includes('考试') || lower.includes('切屏') || lower.includes('考勤')) {
      return {
        citations: [
          {
            kb_doc_id: 1,
            doc_title: '全员考勤与培训发展通用办法（2026修订版）.pdf',
            section_title: '第四章 第八条 & 第五章 第十二条（在线测评纪律与学时打卡）',
            snippet:
              '第八条 在线能力测评实行服务器权威锁时与窗口切屏温和记录机制，超时未交卷由系统自动收卷判分。第十二条 个性化培训计划须在截止日期前完成 100% 课件打卡并通过 AI 随堂测验（>=75分），逾期将触发站内督办提醒。',
          },
        ],
        answer:
          '根据《全员考勤与培训发展通用办法（2026修订版）.pdf》第四章与第五章条款：\n\n- **在线测评规范**：测评开启后按服务器标准时钟倒计时（刷新网页不重置剩余时长），作答期间切换浏览器标签页将被自动计数并温和提醒；倒计时归零自动收卷。\n- **培训结业标准**：员工需完成计划内全部必修课件阅读打卡（进度达 `100%`），随后参加 AI 动态生成的随堂测验并取得 **75 分及以上** 即记入个人全周期成长轨迹台账。',
      };
    }

    // Unrelated / out-of-kb query -> strict < 0.35 zero-hallucination refusal!
    return {
      citations: [],
      answer:
        '当前企业制度知识库中**未检索到与您提问直接相关的制度条款依据**（`gte-rerank-v2` 最高重排相关度 `< 0.35`）。\n\n为确保政企人事政策解答 **100% 零幻觉、零编造**，系统对无明确原文出处的事项不作推测回答。您可以尝试询问：**技术序列晋升条件、在线测评切屏与交卷规则、短板培训打卡考核标准**，或联系管理员上传对应制度文档后再检索。',
    };
  }
}

export const mockBackend = new InMemoryMockBackend();
