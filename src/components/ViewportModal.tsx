import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';

interface ViewportModalProps {
  isOpen: boolean;
  onClose?: () => void;
  anchorY?: number | null;
  zIndexClass?: string;
  backdropClassName?: string;
  children: React.ReactNode;
}

/**
 * Portal-based modal overlay that stays visible in the active viewport even inside
 * auto-resized iframes (e.g. iframeResizer) where 100vh can exceed the visible window.
 */
export const ViewportModal: React.FC<ViewportModalProps> = ({
  isOpen,
  onClose,
  anchorY,
  zIndexClass = 'z-50',
  backdropClassName = '',
  children
}) => {
  const isInsideIframe = typeof window !== 'undefined' && window.self !== window.top;

  const computeInitialTop = (): number | null => {
    if (typeof window === 'undefined' || !isInsideIframe) return null;

    const maxTop = Math.max(24, window.innerHeight - 380);
    if (typeof anchorY === 'number' && Number.isFinite(anchorY) && anchorY > 0) {
      return Math.max(24, Math.min(anchorY - 120, maxTop));
    }
    return Math.min(112, maxTop);
  };

  const [topOffset, setTopOffset] = useState<number | null>(computeInitialTop);

  useEffect(() => {
    if (!isOpen) return;
    setTopOffset(computeInitialTop());

    const parentIFrame = (window as any).parentIFrame;
    if (isInsideIframe && parentIFrame && typeof parentIFrame.getPageInfo === 'function') {
      try {
        parentIFrame.getPageInfo((info: any) => {
          if (!info || !info.clientHeight) return;
          const visibleTop = Math.max(0, (info.scrollTop || 0) - (info.offsetTop || 0));
          const visibleHeight = info.clientHeight;
          const maxTop = Math.max(24, window.innerHeight - 360);

          if (typeof anchorY === 'number' && Number.isFinite(anchorY) && anchorY > 0) {
            const candidate = Math.max(24, Math.min(anchorY - 120, maxTop));
            const visibleBottom = visibleTop + visibleHeight;
            if (candidate >= visibleTop + 16 && candidate <= visibleBottom - 260) {
              setTopOffset(candidate);
              return;
            }
          }

          const centeredInVisible = visibleTop + Math.max(24, Math.min(200, (visibleHeight - 340) / 2));
          setTopOffset(Math.max(24, Math.min(centeredInVisible, maxTop)));
        });
      } catch {
        // Fallback already set via computeInitialTop
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, anchorY]);

  useEffect(() => {
    if (!isOpen || !onClose) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || typeof document === 'undefined') return null;

  const useTopPlacement = topOffset !== null;

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      onClick={(e) => {
        if (onClose && e.target === e.currentTarget) {
          onClose();
        }
      }}
      style={useTopPlacement ? { paddingTop: `${topOffset}px` } : undefined}
      className={`fixed inset-0 bg-black/50 ${zIndexClass} flex ${
        useTopPlacement ? 'items-start' : 'items-center'
      } justify-center p-4 pb-8 overflow-y-auto backdrop-blur-sm ${backdropClassName}`}
    >
      {children}
    </div>,
    document.body
  );
};
