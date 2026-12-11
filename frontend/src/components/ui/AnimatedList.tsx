import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { cn } from '@/components/ui';

export interface AnimatedListEntry {
  id: string;
}

export interface AnimatedListProps<T extends AnimatedListEntry> {
  items: T[];
  renderItem: (item: T) => ReactNode;
  delay?: number;
  maxVisible?: number;
  paused?: boolean;
  className?: string;
}

/**
 * Magic UI 风格实时动态弹入列表（AnimatedList）：
 * 新动态以物理弹簧自顶弹入，旧条目通过 layout 平滑下移并在底部自然渐隐。
 */
export function AnimatedList<T extends AnimatedListEntry>({
  items,
  renderItem,
  delay = 2200,
  maxVisible = 4,
  paused = false,
  className,
}: AnimatedListProps<T>) {
  const total = items.length;
  // 初始展示前 3 条，随后按固定节拍循环推入最新一条
  const [cursor, setCursor] = useState(() => Math.min(3, total));

  useEffect(() => {
    if (paused || total <= 1) return;
    const timer = window.setInterval(() => {
      setCursor((prev) => prev + 1);
    }, delay);
    return () => window.clearInterval(timer);
  }, [delay, paused, total]);

  const visibleFeed = useMemo(() => {
    if (total === 0) return [];
    const count = Math.min(maxVisible, cursor);
    const list: Array<{ uid: string; item: T }> = [];
    for (let i = 0; i < count; i++) {
      const step = cursor - 1 - i;
      const item = items[((step % total) + total) % total];
      list.push({
        uid: `${item.id}-${step}`,
        item,
      });
    }
    return list;
  }, [cursor, items, maxVisible, total]);

  return (
    <div
      className={cn(
        'animated-list-mask relative flex flex-col gap-2.5 overflow-hidden pb-3',
        className,
      )}
    >
      <AnimatePresence initial={false} mode="popLayout">
        {visibleFeed.map(({ uid, item }) => (
          <motion.div
            key={uid}
            layout
            initial={{ scale: 0.86, opacity: 0, y: -12 }}
            animate={{ scale: 1, opacity: 1, y: 0, originY: 0 }}
            exit={{ scale: 0.9, opacity: 0, y: 12 }}
            transition={{ type: 'spring', stiffness: 350, damping: 38 }}
            className="w-full"
          >
            {renderItem(item)}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
