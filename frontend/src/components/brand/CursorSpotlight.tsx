import { useEffect, useRef } from 'react';

/**
 * 全局 60fps 零重渲染鼠标跟随微光源：
 * 使用 requestAnimationFrame 直接驱动 GPU translate3d，不触发 React 状态更新，
 * 自动响应 prefers-reduced-motion。
 */
export function CursorSpotlight() {
  const glowRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) return;

    let rafId = 0;
    let targetX = -999;
    let targetY = -999;
    let currentX = -999;
    let currentY = -999;
    let visible = false;

    const tick = () => {
      const el = glowRef.current;
      if (el) {
        currentX += (targetX - currentX) * 0.18;
        currentY += (targetY - currentY) * 0.18;
        el.style.transform = `translate3d(${currentX - 260}px, ${currentY - 260}px, 0)`;
        el.style.opacity = visible ? '1' : '0';
      }
      if (
        visible &&
        (Math.abs(targetX - currentX) > 0.5 || Math.abs(targetY - currentY) > 0.5)
      ) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        rafId = 0;
      }
    };

    const schedule = () => {
      if (!rafId) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const onMove = (e: MouseEvent) => {
      targetX = e.clientX;
      targetY = e.clientY;
      if (!visible) {
        currentX = targetX;
        currentY = targetY;
        visible = true;
      }
      schedule();
    };

    const onLeave = () => {
      visible = false;
      const el = glowRef.current;
      if (el) el.style.opacity = '0';
    };

    window.addEventListener('mousemove', onMove, { passive: true });
    document.addEventListener('mouseleave', onLeave);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      window.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseleave', onLeave);
    };
  }, []);

  return (
    <div
      ref={glowRef}
      aria-hidden="true"
      className="cursor-spotlight pointer-events-none fixed top-0 left-0 z-40 h-[520px] w-[520px] rounded-full opacity-0 transition-opacity duration-300"
    />
  );
}
