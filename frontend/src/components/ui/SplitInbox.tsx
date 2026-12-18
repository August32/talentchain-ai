import { useEffect, type ReactNode } from 'react';
import { cn } from './utils';

/**
 * Adapted from 21st.dev Split Workspace Inbox & Sticky Matrix (MIT) for QiMai Optical Desk.
 * - SplitInbox: Linear-grade master-detail inbox with J/K keyboard stepping & pinned footer.
 * - StickyTableWrap: high-density scrollable table shell with sticky frosted header.
 */
export interface SplitInboxProps<T extends string | number> {
  itemIds: T[];
  selectedId: T | null;
  onSelect: (id: T) => void;
  listHeader?: ReactNode;
  listContent: ReactNode;
  detailContent: ReactNode;
  detailFooter?: ReactNode;
  enableKeyboardNav?: boolean;
  className?: string;
}

export function SplitInbox<T extends string | number>({
  itemIds,
  selectedId,
  onSelect,
  listHeader,
  listContent,
  detailContent,
  detailFooter,
  enableKeyboardNav = true,
  className,
}: SplitInboxProps<T>) {
  useEffect(() => {
    if (!enableKeyboardNav || itemIds.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key !== 'j' && key !== 'k') return;
      e.preventDefault();
      const idx = selectedId === null ? -1 : itemIds.indexOf(selectedId);
      const nextIdx =
        key === 'j'
          ? idx < 0
            ? 0
            : Math.min(itemIds.length - 1, idx + 1)
          : idx <= 0
            ? 0
            : idx - 1;
      onSelect(itemIds[nextIdx]);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enableKeyboardNav, itemIds, onSelect, selectedId]);

  return (
    <div
      className={cn(
        'grid min-h-[560px] grid-cols-1 gap-4 lg:grid-cols-12',
        className,
      )}
    >
      <section className="flex flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-island lg:col-span-4">
        {listHeader && (
          <div className="border-b border-border bg-elevated/70 px-4 py-3">
            {listHeader}
          </div>
        )}
        <div className="max-h-[680px] flex-1 divide-y divide-border overflow-y-auto">
          {listContent}
        </div>
      </section>

      <section className="flex flex-col overflow-hidden rounded-xl border border-border bg-surface shadow-island lg:col-span-8">
        <div className="flex-1 overflow-y-auto p-5">{detailContent}</div>
        {detailFooter && (
          <div className="sticky bottom-0 border-t border-border bg-elevated/95 px-5 py-3.5 backdrop-blur-xs">
            {detailFooter}
          </div>
        )}
      </section>
    </div>
  );
}

export function StickyTableWrap({
  children,
  maxHeightClass = 'max-h-[620px]',
  className,
}: {
  children: ReactNode;
  maxHeightClass?: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        'overflow-auto rounded-xl border border-border bg-surface shadow-island',
        maxHeightClass,
        className,
      )}
    >
      {children}
    </div>
  );
}
