import { motion } from 'motion/react';
import { useId, type ComponentType } from 'react';
import { cn } from './utils';

/**
 * Adapted from 21st.dev Chetan Verma Animated Tabs (MIT) for QiMai Optical Desk.
 * Translucent optical track + spring-animated shared-layout active pill with optional
 * icon & count badge, 100% driven by tokens.css semantic variables.
 */
export interface AnimatedTabItem<T extends string = string> {
  id: T;
  label: string;
  icon?: ComponentType<{ className?: string }>;
  badge?: number | string | null;
  disabled?: boolean;
}

export interface AnimatedTabsProps<T extends string = string> {
  tabs: AnimatedTabItem<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel?: string;
  size?: 'sm' | 'md';
  className?: string;
}

export function AnimatedTabs<T extends string = string>({
  tabs,
  value,
  onChange,
  ariaLabel = '视图切换',
  size = 'md',
  className,
}: AnimatedTabsProps<T>) {
  const layoutGroupId = useId();

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        'tabs-optical-track inline-flex flex-wrap items-center gap-1 rounded-xl p-1',
        className,
      )}
    >
      {tabs.map((tab) => {
        const active = tab.id === value;
        const Icon = tab.icon;
        const showBadge =
          tab.badge !== undefined && tab.badge !== null && tab.badge !== '';

        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={active}
            disabled={tab.disabled}
            onClick={() => onChange(tab.id)}
            className={cn(
              'relative inline-flex cursor-pointer items-center gap-1.5 rounded-lg font-medium whitespace-nowrap transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent/40 disabled:cursor-not-allowed disabled:opacity-50',
              size === 'sm' ? 'px-2.5 py-1 text-xs' : 'px-3.5 py-1.5 text-xs',
              active ? 'text-accent' : 'text-secondary hover:text-primary',
            )}
          >
            {active && (
              <motion.span
                layoutId={`animated-tab-pill-${layoutGroupId}`}
                transition={{ type: 'spring', bounce: 0.16, duration: 0.34 }}
                className="tabs-optical-pill absolute inset-0 rounded-lg"
                aria-hidden="true"
              />
            )}
            <span className="relative z-10 inline-flex items-center gap-1.5">
              {Icon && <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
              <span>{tab.label}</span>
              {showBadge && (
                <span
                  className={cn(
                    'rounded-full px-1.5 py-px font-mono text-[10.5px] font-semibold tabular-nums',
                    active
                      ? 'bg-accent-subtle text-accent'
                      : 'bg-subtle text-secondary',
                  )}
                >
                  {tab.badge}
                </span>
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export interface GroupedSideRailSection<T extends string = string> {
  group: string;
  items: Array<{
    id: T;
    label: string;
    description?: string;
    icon?: ComponentType<{ className?: string }>;
    badge?: number | string | null;
  }>;
}

export function GroupedSideRail<T extends string = string>({
  sections,
  value,
  onChange,
  ariaLabel = '分组导航',
  className,
}: {
  sections: GroupedSideRailSection<T>[];
  value: T;
  onChange: (id: T) => void;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <nav
      aria-label={ariaLabel}
      className={cn(
        'space-y-4 rounded-xl border border-border bg-surface p-3 shadow-island',
        className,
      )}
    >
      {sections.map((section) => (
        <div key={section.group}>
          <div className="px-2.5 pb-1.5 text-[11px] font-semibold tracking-wide text-muted">
            {section.group}
          </div>
          <div className="space-y-1">
            {section.items.map((item) => {
              const active = item.id === value;
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => onChange(item.id)}
                  className={cn(
                    'flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left transition-all duration-150',
                    active
                      ? 'border-border-accent bg-accent-subtle text-accent shadow-xs'
                      : 'border-transparent text-secondary hover:bg-elevated hover:text-primary',
                  )}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    {Icon && <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />}
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold">{item.label}</div>
                      {item.description && (
                        <div className="truncate text-[10.5px] text-muted">
                          {item.description}
                        </div>
                      )}
                    </div>
                  </div>
                  {item.badge !== undefined &&
                    item.badge !== null &&
                    item.badge !== '' && (
                      <span
                        className={cn(
                          'shrink-0 rounded-full px-1.5 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums',
                          active
                            ? 'bg-surface text-accent'
                            : 'bg-subtle text-secondary',
                        )}
                      >
                        {item.badge}
                      </span>
                    )}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );
}
