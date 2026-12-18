import {
  ArrowRight,
  CornerDownLeft,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentType,
} from 'react';
import { createPortal } from 'react-dom';
import { cn } from './utils';

/**
 * Adapted from 21st.dev Serafim Command Menu (MIT) for QiMai Optical Desk.
 * Supports global Ctrl+K / Cmd+K shortcut, instant filtering, keyboard navigation,
 * and dynamic shortcut footer using 100% semantic design tokens.
 */
export interface CommandActionItem {
  id: string;
  group: string;
  label: string;
  subtitle?: string;
  keywords?: string[];
  icon?: ComponentType<{ className?: string }>;
  badge?: string;
  onSelect: () => void;
  onPrefetch?: () => void;
}

export interface CommandMenuProps {
  items: CommandActionItem[];
  placeholder?: string;
  triggerPlaceholder?: string;
  onAskAi?: (query: string) => void;
  className?: string;
}

export function CommandMenu({
  items,
  placeholder = '搜索页面、功能或输入业务问题...',
  triggerPlaceholder = '搜索功能、页面或快速跳转...',
  onAskAi,
  className,
}: CommandMenuProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const openPalette = useCallback(() => {
    setQuery('');
    setActiveIndex(0);
    setOpen(true);
  }, []);

  const closePalette = useCallback(() => {
    setOpen(false);
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen((prev) => {
          if (!prev) {
            setQuery('');
            setActiveIndex(0);
          }
          return !prev;
        });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (!open) return;
    const raf = window.requestAnimationFrame(() => inputRef.current?.focus());
    return () => window.cancelAnimationFrame(raf);
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matched = q
      ? items.filter((item) => {
          const hay = [
            item.label,
            item.subtitle ?? '',
            item.group,
            ...(item.keywords ?? []),
          ]
            .join(' ')
            .toLowerCase();
          return hay.includes(q);
        })
      : items;

    if (q && onAskAi) {
      return [
        ...matched,
        {
          id: '__ask_lumi__',
          group: 'AI 智能助手',
          label: `向青脉小呱提问：「${query.trim()}」`,
          subtitle: '一键带入问题并启动实时分析',
          icon: Sparkles,
          badge: 'AI',
          onSelect: () => onAskAi(query.trim()),
        } satisfies CommandActionItem,
      ];
    }
    return matched;
  }, [items, onAskAi, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, open]);

  const grouped = useMemo(() => {
    const map = new Map<string, Array<{ item: CommandActionItem; flatIndex: number }>>();
    filtered.forEach((item, flatIndex) => {
      const list = map.get(item.group) ?? [];
      list.push({ item, flatIndex });
      map.set(item.group, list);
    });
    return Array.from(map.entries());
  }, [filtered]);

  const executeItem = useCallback(
    (item: CommandActionItem | undefined) => {
      if (!item) return;
      closePalette();
      item.onSelect();
    },
    [closePalette],
  );

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closePalette();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) =>
        filtered.length > 0 ? (prev + 1) % filtered.length : 0,
      );
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        filtered.length > 0 ? (prev - 1 + filtered.length) % filtered.length : 0,
      );
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      executeItem(filtered[activeIndex]);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={openPalette}
        aria-label={triggerPlaceholder}
        className={cn(
          'group inline-flex h-9 w-64 cursor-pointer items-center justify-between gap-2 rounded-full border border-border bg-elevated/90 px-3 text-xs text-muted transition-all duration-150 hover:border-border-accent hover:bg-surface hover:text-primary hover:shadow-xs focus-visible:border-border-accent',
          className,
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          <Search
            className="h-3.5 w-3.5 shrink-0 text-muted transition-colors group-hover:text-accent"
            aria-hidden="true"
          />
          <span className="truncate">{triggerPlaceholder}</span>
        </span>
        <kbd className="kbd-optical shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-medium">
          Ctrl K
        </kbd>
      </button>

      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {open && (
              <div
                className="fixed inset-0 z-50 flex items-start justify-center px-4 pt-20"
                onKeyDown={handleKeyDown}
              >
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.14 }}
                  onClick={closePalette}
                  style={{ backgroundColor: 'var(--backdrop-mask)' }}
                  className="fixed inset-0 backdrop-blur-[2px]"
                  aria-hidden="true"
                />

                <motion.div
                  role="dialog"
                  aria-modal="true"
                  aria-label="全局命令与快速导航"
                  initial={{ opacity: 0, scale: 0.97, y: -8 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.97, y: -6 }}
                  transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                  className="cmd-dialog-surface relative z-10 w-full max-w-xl overflow-hidden rounded-2xl"
                >
                  <div className="flex items-center gap-2.5 border-b border-border px-4 py-3">
                    <Search className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
                    <input
                      ref={inputRef}
                      type="text"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder={placeholder}
                      className="w-full bg-transparent text-sm text-primary placeholder:text-muted focus:outline-none"
                    />
                    {query && (
                      <button
                        type="button"
                        onClick={() => setQuery('')}
                        aria-label="清空搜索词"
                        className="cursor-pointer rounded-md p-1 text-muted transition-colors hover:bg-subtle hover:text-primary"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={closePalette}
                      className="kbd-optical cursor-pointer rounded px-1.5 py-0.5 font-mono text-[10px]"
                    >
                      ESC
                    </button>
                  </div>

                  <div className="relative">
                    <div className="max-h-[min(68vh,620px)] overflow-y-auto p-2 pb-3">
                    {grouped.length === 0 ? (
                      <div className="py-10 text-center text-xs text-muted">
                        未找到匹配的功能或页面，请换个关键词试试
                      </div>
                    ) : (
                      grouped.map(([group, entries]) => (
                        <div key={group} className="mb-2 last:mb-0">
                          <div className="px-2.5 py-1 text-[11px] font-semibold tracking-wide text-muted">
                            {group}
                          </div>
                          <div className="space-y-0.5">
                            {entries.map(({ item, flatIndex }) => {
                              const Icon = item.icon;
                              const isActive = flatIndex === activeIndex;
                              return (
                                <button
                                  key={item.id}
                                  type="button"
                                  onMouseEnter={() => {
                                    setActiveIndex(flatIndex);
                                    item.onPrefetch?.();
                                  }}
                                  onClick={() => executeItem(item)}
                                  className={cn(
                                    'flex w-full cursor-pointer items-center justify-between gap-3 rounded-xl px-3 py-2 text-left transition-colors',
                                    isActive
                                      ? 'bg-accent-subtle text-accent'
                                      : 'text-primary hover:bg-elevated',
                                  )}
                                >
                                  <div className="flex min-w-0 items-center gap-2.5">
                                    <span
                                      className={cn(
                                        'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border',
                                        isActive
                                          ? 'border-border-accent bg-surface text-accent'
                                          : 'border-border bg-elevated text-secondary',
                                      )}
                                    >
                                      {Icon ? (
                                        <Icon className="h-3.5 w-3.5" />
                                      ) : (
                                        <ArrowRight className="h-3.5 w-3.5" />
                                      )}
                                    </span>
                                    <div className="min-w-0">
                                      <div className="truncate text-xs font-semibold">
                                        {item.label}
                                      </div>
                                      {item.subtitle && (
                                        <div className="truncate text-[11px] text-muted">
                                          {item.subtitle}
                                        </div>
                                      )}
                                    </div>
                                  </div>
                                  <div className="flex shrink-0 items-center gap-2">
                                    {item.badge && (
                                      <span className="rounded-full bg-surface px-2 py-0.5 font-mono text-[10.5px] font-semibold text-accent tabular-nums">
                                        {item.badge}
                                      </span>
                                    )}
                                    {isActive && (
                                      <CornerDownLeft
                                        className="h-3.5 w-3.5 text-accent"
                                        aria-hidden="true"
                                      />
                                    )}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      ))
                    )}
                    </div>
                  </div>

                  <div className="flex items-center justify-between border-t border-border bg-elevated/70 px-4 py-2 text-[11px] text-muted">
                    <div className="flex items-center gap-3">
                      <span className="inline-flex items-center gap-1">
                        <kbd className="kbd-optical rounded px-1 py-0.5 font-mono text-[10px]">
                          ↑↓
                        </kbd>
                        切换
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <kbd className="kbd-optical rounded px-1 py-0.5 font-mono text-[10px]">
                          Enter
                        </kbd>
                        打开
                      </span>
                    </div>
                    <span>按权限自动过滤可用功能</span>
                  </div>
                </motion.div>
              </div>
            )}
          </AnimatePresence>,
          document.body,
        )}
    </>
  );
}
