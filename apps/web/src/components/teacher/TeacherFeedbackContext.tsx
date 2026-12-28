import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode
} from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
  XCircle
} from 'lucide-react';

export type ConfirmTone = 'primary' | 'danger';

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: ConfirmTone;
}

export type ToastTone = 'success' | 'info' | 'warning' | 'error';

interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

interface PendingConfirm extends ConfirmOptions {
  resolve: (accepted: boolean) => void;
}

interface TeacherFeedbackValue {
  confirm: (options: ConfirmOptions) => Promise<boolean>;
  notify: (message: string, tone?: ToastTone) => void;
}

const TeacherFeedbackContext = createContext<TeacherFeedbackValue | null>(null);

export function TeacherFeedbackProvider({ children }: { children: ReactNode }) {
  const [pending, setPending] = useState<PendingConfirm | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextToastId = useRef(1);
  const timersRef = useRef<Map<number, number>>(new Map());
  const cancelBtnRef = useRef<HTMLButtonElement | null>(null);

  const dismissToast = useCallback((id: number) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const notify = useCallback(
    (message: string, tone: ToastTone = 'success') => {
      const id = nextToastId.current++;
      setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
      const timer = window.setTimeout(() => {
        timersRef.current.delete(id);
        setToasts((prev) => prev.filter((item) => item.id !== id));
      }, 3600);
      timersRef.current.set(id, timer);
    },
    []
  );

  const confirm = useCallback((options: ConfirmOptions) => {
    return new Promise<boolean>((resolve) => {
      setPending({ ...options, resolve });
    });
  }, []);

  const settleConfirm = useCallback((accepted: boolean) => {
    setPending((current) => {
      if (current) current.resolve(accepted);
      return null;
    });
  }, []);

  useEffect(() => {
    if (!pending) return;
    cancelBtnRef.current?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        settleConfirm(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pending, settleConfirm]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
      timers.clear();
    };
  }, []);

  return (
    <TeacherFeedbackContext.Provider value={{ confirm, notify }}>
      {children}

      {pending && (
        <div
          className="tg-modal-backdrop"
          role="presentation"
          onClick={() => settleConfirm(false)}
        >
          <div
            className="tg-modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="tg-confirm-title"
            aria-describedby={pending.message ? 'tg-confirm-message' : undefined}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="tg-modal-head">
              <div className={`tg-modal-icon ${pending.tone === 'danger' ? 'danger' : 'primary'}`}>
                {pending.tone === 'danger' ? <AlertTriangle size={20} /> : <Info size={20} />}
              </div>
              <h2 id="tg-confirm-title" className="tg-modal-title">
                {pending.title}
              </h2>
            </div>

            {pending.message && (
              <p id="tg-confirm-message" className="tg-modal-message">
                {pending.message}
              </p>
            )}

            <div className="tg-modal-actions">
              <button
                ref={cancelBtnRef}
                type="button"
                className="tg-btn tg-btn-outline"
                onClick={() => settleConfirm(false)}
              >
                {pending.cancelLabel || 'Cancel'}
              </button>
              <button
                type="button"
                className={`tg-btn ${pending.tone === 'danger' ? 'tg-btn-danger-solid' : 'tg-btn-accent'}`}
                onClick={() => settleConfirm(true)}
              >
                {pending.confirmLabel || (pending.tone === 'danger' ? 'Yes, remove' : 'Yes, continue')}
              </button>
            </div>
          </div>
        </div>
      )}

      {toasts.length > 0 && (
        <div className="tg-toast-stack" aria-live="polite" aria-relevant="additions text">
          {toasts.map((toast) => (
            <div
              key={toast.id}
              role={toast.tone === 'error' ? 'alert' : 'status'}
              className={`tg-toast tg-toast-${toast.tone}`}
            >
              <span className="tg-toast-icon" aria-hidden="true">
                {toast.tone === 'success' && <CheckCircle2 size={18} />}
                {toast.tone === 'info' && <Info size={18} />}
                {toast.tone === 'warning' && <AlertTriangle size={18} />}
                {toast.tone === 'error' && <XCircle size={18} />}
              </span>
              <span className="tg-toast-text">{toast.message}</span>
              <button
                type="button"
                className="tg-toast-close"
                aria-label="Dismiss notification"
                onClick={() => dismissToast(toast.id)}
              >
                <X size={15} />
              </button>
            </div>
          ))}
        </div>
      )}
    </TeacherFeedbackContext.Provider>
  );
}

export function useTeacherFeedback(): TeacherFeedbackValue {
  const ctx = useContext(TeacherFeedbackContext);
  if (!ctx) {
    throw new Error('useTeacherFeedback must be used within TeacherFeedbackProvider');
  }
  return ctx;
}
