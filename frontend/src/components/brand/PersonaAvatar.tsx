import {
  Briefcase,
  Code2,
  Cpu,
  Crown,
  Database,
  Layers,
  Shield,
  Users,
} from 'lucide-react';
import { cn } from '@/components/ui/utils';
import type { PersonStatus, UserRole } from '@/types';

export type AvatarVariant = 'admin' | 'exec' | 'hr' | 'emp' | 'frontend';

const ROLE_VISUAL: Record<
  UserRole,
  { toneClass: string; icon: typeof Shield; label: string }
> = {
  admin: {
    toneClass: 'avatar-tone-admin',
    icon: Shield,
    label: '系统管理员',
  },
  executive: {
    toneClass: 'avatar-tone-exec',
    icon: Crown,
    label: '管理决策层',
  },
  hr: {
    toneClass: 'avatar-tone-hr',
    icon: Users,
    label: 'HR 专员',
  },
  employee: {
    toneClass: 'avatar-tone-emp',
    icon: Code2,
    label: '研发/业务员工',
  },
};

function resolveJobVisual(jobName?: string | null): {
  toneClass: string;
  icon: typeof Cpu;
} {
  const j = (jobName ?? '').toLowerCase();
  if (j.includes('前端') || j.includes('可视化') || j.includes('设计') || j.includes('ui')) {
    return { toneClass: 'avatar-tone-frontend', icon: Layers };
  }
  if (j.includes('数据') || j.includes('治理') || j.includes('分析')) {
    return { toneClass: 'avatar-tone-emp', icon: Database };
  }
  if (j.includes('政务') || j.includes('方案') || j.includes('产品') || j.includes('业务') || j.includes('项目')) {
    return { toneClass: 'avatar-tone-exec', icon: Briefcase };
  }
  if (j.includes('安全') || j.includes('运维') || j.includes('管理') || j.includes('总监')) {
    return { toneClass: 'avatar-tone-admin', icon: Shield };
  }
  // 默认：AI / 大模型 / 智能体 / 全栈工程师
  return { toneClass: 'avatar-tone-hr', icon: Cpu };
}

function getShortInitials(name: string): string {
  const cleaned = name.includes('·')
    ? name.split('·').pop() ?? name
    : name.includes('•')
      ? name.split('•').pop() ?? name
      : name;
  const trimmed = cleaned.trim();
  return trimmed.length >= 2 ? trimmed.slice(-2) : trimmed || '人';
}

export interface PersonaAvatarProps {
  name: string;
  role?: UserRole;
  jobName?: string | null;
  personStatus?: PersonStatus;
  size?: 'xs' | 'sm' | 'md';
  showPip?: boolean;
  className?: string;
}

/**
 * 岗位与角色差异化光学头像组件：
 * - 传入 role（系统角色）：按 管理员(深曜石+盾牌) / 管理层(琥珀金+皇冠) / HR(光学钴蓝+人群) / 员工(翡翠青+代码) 区分
 * - 传入 jobName（业务岗位）：按 AI架构(钴蓝+芯片) / 数据治理(翡翠青+数据库) / 前端可视化(靛紫+图层) / 政务方案(琥珀金+公文包) / 安全运维(深曜石+盾牌) 区分
 */
export function PersonaAvatar({
  name,
  role,
  jobName,
  personStatus,
  size = 'md',
  showPip = false,
  className,
}: PersonaAvatarProps) {
  const visual = role ? ROLE_VISUAL[role] : resolveJobVisual(jobName);
  const Icon = visual.icon;
  const initials = getShortInitials(name);
  const isCandidate = personStatus === 'candidate_pool';

  const boxClass =
    size === 'xs'
      ? 'h-[20px] w-[20px] rounded-sm text-[9.5px]'
      : size === 'sm'
        ? 'h-[28px] w-[28px] rounded-md text-[10px] tracking-tight'
        : 'h-[32px] w-[32px] rounded-md text-[11px]';

  const pipSizeClass =
    size === 'sm' ? 'h-3.5 w-3.5 -bottom-0.5 -right-0.5' : 'h-4 w-4 -bottom-1 -right-1';
  const pipIconClass = size === 'sm' ? 'h-2 w-2' : 'h-2.5 w-2.5';

  return (
    <span
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center leading-none font-semibold whitespace-nowrap select-none',
        boxClass,
        visual.toneClass,
        isCandidate && 'border-dashed',
        className,
      )}
      aria-hidden="true"
    >
      <span>{size === 'xs' ? initials.slice(-1) : initials}</span>
      {showPip && size !== 'xs' && (
        <span
          className={cn(
            'avatar-pip-badge absolute flex items-center justify-center rounded-full bg-surface text-primary',
            pipSizeClass,
          )}
        >
          <Icon className={pipIconClass} />
        </span>
      )}
    </span>
  );
}
