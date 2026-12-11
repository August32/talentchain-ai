import { ArrowLeft } from 'lucide-react';
import {
  AnimatePresence,
  MotionConfig,
  motion,
  type Variants,
} from 'motion/react';
import React, {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { cn } from '@/components/ui/utils';

/**
 * Adapted from Cult UI `@cult-ui/floating-panel` (nolly-studio/cult-ui)
 * Built on `motion/react` shared-layout transitions & semantic Design Tokens.
 */
const TRANSITION = {
  type: 'spring' as const,
  bounce: 0.1,
  duration: 0.4,
};

interface FloatingPanelContextType {
  isOpen: boolean;
  openFloatingPanel: (rect: DOMRect) => void;
  closeFloatingPanel: () => void;
  uniqueId: string;
  triggerRect: DOMRect | null;
  title: string;
  setTitle: (title: string) => void;
}

const FloatingPanelContext = createContext<
  FloatingPanelContextType | undefined
>(undefined);

function useFloatingPanel() {
  const context = useContext(FloatingPanelContext);
  if (!context) {
    throw new Error(
      'useFloatingPanel must be used within a FloatingPanelRoot',
    );
  }
  return context;
}

export interface FloatingPanelRootProps {
  children: React.ReactNode;
  className?: string;
}

export function FloatingPanelRoot({
  children,
  className,
}: FloatingPanelRootProps) {
  const uniqueId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [triggerRect, setTriggerRect] = useState<DOMRect | null>(null);
  const [title, setTitle] = useState('');

  const openFloatingPanel = (rect: DOMRect) => {
    setTriggerRect(rect);
    setIsOpen(true);
  };

  const closeFloatingPanel = () => {
    setIsOpen(false);
  };

  return (
    <FloatingPanelContext.Provider
      value={{
        isOpen,
        openFloatingPanel,
        closeFloatingPanel,
        uniqueId,
        triggerRect,
        title,
        setTitle,
      }}
    >
      <MotionConfig transition={TRANSITION}>
        <div className={cn('relative', className)}>{children}</div>
      </MotionConfig>
    </FloatingPanelContext.Provider>
  );
}

export interface FloatingPanelTriggerProps {
  children: React.ReactNode;
  className?: string;
  title: string;
}

export function FloatingPanelTrigger({
  children,
  className,
  title,
}: FloatingPanelTriggerProps) {
  const { isOpen, openFloatingPanel, uniqueId, setTitle } = useFloatingPanel();
  const triggerRef = useRef<HTMLButtonElement>(null);

  const handleClick = () => {
    if (triggerRef.current) {
      openFloatingPanel(triggerRef.current.getBoundingClientRect());
      setTitle(title);
    }
  };

  return (
    <motion.button
      ref={triggerRef}
      type="button"
      layoutId={`floating-panel-trigger-${uniqueId}`}
      className={cn(
        'inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-border bg-elevated px-3 text-primary shadow-xs transition-colors hover:border-border-accent hover:bg-surface',
        className,
      )}
      onClick={handleClick}
      whileHover={{ scale: 1.02 }}
      whileTap={{ scale: 0.97 }}
      aria-haspopup="dialog"
      aria-expanded={isOpen}
    >
      <motion.div
        layoutId={`floating-panel-label-container-${uniqueId}`}
        className="flex items-center gap-2"
      >
        <motion.span
          layoutId={`floating-panel-label-${uniqueId}`}
          className="text-xs font-semibold"
        >
          {children}
        </motion.span>
      </motion.div>
    </motion.button>
  );
}

export interface FloatingPanelContentProps {
  children: React.ReactNode;
  className?: string;
  align?: 'bottom-left' | 'top-right';
  headerExtra?: React.ReactNode;
}

export function FloatingPanelContent({
  children,
  className,
  align = 'bottom-left',
  headerExtra,
}: FloatingPanelContentProps) {
  const { isOpen, closeFloatingPanel, uniqueId, triggerRect, title } =
    useFloatingPanel();
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (
        contentRef.current &&
        !contentRef.current.contains(event.target as Node)
      ) {
        closeFloatingPanel();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') closeFloatingPanel();
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [closeFloatingPanel, isOpen]);

  const variants: Variants =
    align === 'top-right'
      ? {
          hidden: { opacity: 0, scale: 0.92, x: 14, y: 8 },
          visible: { opacity: 1, scale: 1, x: 0, y: 0 },
        }
      : {
          hidden: { opacity: 0, scale: 0.92, y: 10 },
          visible: { opacity: 1, scale: 1, y: 0 },
        };

  const positionStyle: React.CSSProperties =
    align === 'top-right' && triggerRect
      ? {
          right: Math.max(16, window.innerWidth - triggerRect.right),
          bottom: Math.max(16, window.innerHeight - triggerRect.top + 8),
          transformOrigin: 'bottom right',
        }
      : {
          left: triggerRect ? triggerRect.left : '50%',
          top: triggerRect ? triggerRect.bottom + 8 : '50%',
          transformOrigin: 'top left',
        };

  return (
    <AnimatePresence>
      {isOpen && (
        <>
          <motion.div
            initial={{ opacity: 0, backdropFilter: 'blur(0px)' }}
            animate={{ opacity: 1, backdropFilter: 'blur(4px)' }}
            exit={{ opacity: 0, backdropFilter: 'blur(0px)' }}
            className="fixed inset-0 z-40"
          />
          <motion.div
            ref={contentRef}
            layoutId={`floating-panel-${uniqueId}`}
            className={cn(
              'fixed z-50 overflow-hidden rounded-xl border border-border-accent bg-surface shadow-overlay outline-none',
              className,
            )}
            style={positionStyle}
            initial="hidden"
            animate="visible"
            exit="hidden"
            variants={variants}
            role="dialog"
            aria-modal="true"
            aria-labelledby={`floating-panel-title-${uniqueId}`}
          >
            <FloatingPanelTitle extra={headerExtra}>{title}</FloatingPanelTitle>
            {children}
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

function FloatingPanelTitle({
  children,
  extra,
}: {
  children: React.ReactNode;
  extra?: React.ReactNode;
}) {
  const { uniqueId } = useFloatingPanel();

  return (
    <motion.div
      layoutId={`floating-panel-label-container-${uniqueId}`}
      className="flex items-center justify-between gap-2 border-b border-border bg-elevated/60 px-4 py-2.5"
    >
      <motion.div
        layoutId={`floating-panel-label-${uniqueId}`}
        className="text-xs font-semibold text-primary"
        id={`floating-panel-title-${uniqueId}`}
      >
        {children}
      </motion.div>
      {extra}
    </motion.div>
  );
}

export function FloatingPanelBody({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <motion.div
      className={cn('p-3.5', className)}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.08 }}
    >
      {children}
    </motion.div>
  );
}

export function FloatingPanelFooter({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <motion.div
      className={cn(
        'flex items-center justify-between border-t border-border bg-elevated/40 px-4 py-2.5',
        className,
      )}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.14 }}
    >
      {children}
    </motion.div>
  );
}

export function FloatingPanelCloseButton({
  className,
  label = '返回',
}: {
  className?: string;
  label?: string;
}) {
  const { closeFloatingPanel } = useFloatingPanel();

  return (
    <motion.button
      type="button"
      className={cn(
        'inline-flex cursor-pointer items-center gap-1.5 rounded-md px-2 py-1 text-xs font-medium text-secondary transition-colors hover:bg-elevated hover:text-primary',
        className,
      )}
      onClick={closeFloatingPanel}
      aria-label="关闭浮层面板"
      whileHover={{ scale: 1.04 }}
      whileTap={{ scale: 0.96 }}
    >
      <ArrowLeft className="h-3.5 w-3.5" />
      <span>{label}</span>
    </motion.button>
  );
}

export function FloatingPanelButton({
  children,
  onClick,
  disabled,
  onMouseEnter,
  onMouseLeave,
  className,
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  className?: string;
}) {
  return (
    <motion.button
      type="button"
      disabled={disabled}
      onClick={onClick}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      className={cn(
        'flex w-full cursor-pointer items-center gap-2 rounded-lg border border-border bg-elevated/75 px-3 py-2.5 text-left transition-colors hover:border-border-accent hover:bg-accent-subtle/40 disabled:cursor-not-allowed disabled:opacity-60',
        className,
      )}
      whileTap={{ scale: 0.98 }}
    >
      {children}
    </motion.button>
  );
}
