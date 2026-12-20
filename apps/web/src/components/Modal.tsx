import React from 'react';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { X } from 'lucide-react';

interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title?: string;
  children: React.ReactNode;
  maxWidth?: string;
  compact?: boolean;
  drawer?: boolean;
  preventClose?: boolean;
}

export const Modal: React.FC<ModalProps> = ({
  isOpen,
  onClose,
  title,
  children,
  maxWidth = 'max-w-md',
  compact = false,
  drawer = false,
  preventClose = false,
}) => {
  const titleId = React.useId();
  const reducedMotion = useReducedMotion();
  const dialogRef = React.useRef<HTMLDivElement>(null);
  const onCloseRef = React.useRef(onClose);
  onCloseRef.current = onClose;
  const preventCloseRef = React.useRef(preventClose);
  preventCloseRef.current = preventClose;

  React.useEffect(() => {
    if (!isOpen) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const dialog = dialogRef.current;
    dialog?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        if (!preventCloseRef.current) onCloseRef.current();
      }
      if (event.key === 'Tab' && dialog) {
        const controls = Array.from(dialog.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], [tabindex="0"]'))
          .filter(element => element.getClientRects().length > 0);
        const first = controls[0];
        const last = controls[controls.length - 1];
        if (!first) {
          event.preventDefault();
        } else if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && (document.activeElement === last || document.activeElement === dialog)) {
          event.preventDefault();
          first.focus();
        }
      }
    };
    dialog?.addEventListener('keydown', handleKeyDown);
    return () => {
      dialog?.removeEventListener('keydown', handleKeyDown);
      if (previousFocus?.isConnected) previousFocus.focus();
    };
  }, [isOpen]);

  return (
    <AnimatePresence>
      {isOpen && (
        <div className={`fixed inset-0 z-50 flex ${drawer ? 'justify-end overflow-hidden' : 'items-center justify-center p-2 sm:p-4 overflow-y-auto'}`}>
          {/* Backdrop overlay */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={() => {
              if (!preventClose) onClose();
            }}
            className={`fixed inset-0 bg-slate-900/25 dark:bg-black/60 backdrop-blur-xs ${preventClose ? 'cursor-wait' : ''}`}
          />

          {/* Dialog Container with max height limit & scrollable content */}
          <motion.div
            ref={dialogRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby={title ? titleId : undefined}
            aria-label={title ? undefined : 'Dialog'}
            tabIndex={-1}
            initial={drawer ? { opacity: 0, x: reducedMotion ? 0 : '100%' } : { opacity: 0, y: 24, scale: 0.98 }}
            animate={drawer ? { opacity: 1, x: 0 } : { opacity: 1, y: 0, scale: 1 }}
            exit={drawer ? { opacity: 0, x: reducedMotion ? 0 : '100%' } : { opacity: 0, y: 24, scale: 0.98 }}
            transition={{ duration: drawer && reducedMotion ? 0 : 0.25, ease: [0.16, 1, 0.3, 1] }}
            className={`workspace-dialog relative z-10 flex w-full min-w-0 ${maxWidth} flex-col bg-white p-3 shadow-xl outline-none sm:p-4 dark:bg-[#0c1830] dark:text-slate-100 ${drawer ? 'h-full border-l border-slate-200 dark:border-slate-800' : 'my-auto max-h-[calc(100dvh-1rem)] rounded-xl border border-slate-200 sm:max-h-[calc(100dvh-2rem)] dark:border-slate-800'}`}
          >
            {title && (
              <div className={`flex items-center justify-between border-b border-sky-100 dark:border-[#162b4d] shrink-0 ${compact ? "pb-1.5 mb-1.5" : "pb-3.5 mb-3.5"}`}>
                <h3 id={titleId} className="text-sm sm:text-base font-bold text-slate-900 dark:text-slate-100 pr-2 leading-snug">{title}</h3>
                <button
                  onClick={() => {
                    if (!preventClose) onClose();
                  }}
                  disabled={preventClose}
                  aria-label="Close dialog"
                  className="p-1.5 text-slate-400 hover:text-sky-600 dark:text-slate-400 dark:hover:text-sky-400 rounded-xl hover:bg-sky-50 dark:hover:bg-[#0d1c38] transition-colors shrink-0 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            )}
            <div className="min-h-0 min-w-0 overflow-y-auto overscroll-contain flex-1 pr-1 space-y-4">{children}</div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
};
