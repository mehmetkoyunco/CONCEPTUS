import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, Check } from 'lucide-react';
import { useI18n } from '../i18n.tsx';
import { copyText } from '../utils/clipboard.ts';

interface Toast {
  id: number;
  kind: 'success' | 'error';
  message: string;
}

const ToastContext = createContext<{ toast: Toast | null; show: (kind: Toast['kind'], message: string) => void }>({
  toast: null,
  show: () => {},
});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null);
  const sequence = useRef(0);
  const show = useCallback((kind: Toast['kind'], message: string) => {
    setToast({ id: ++sequence.current, kind, message });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.kind === 'error' ? 6000 : 2800);
    return () => clearTimeout(timer);
  }, [toast]);

  return <ToastContext.Provider value={{ toast, show }}>{children}</ToastContext.Provider>;
}

export function ToastHost() {
  const { toast } = useContext(ToastContext);
  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-4 z-50 flex justify-center sm:justify-end">
      <div role="status">
        {toast?.kind === 'success' && (
          <div key={toast.id} className="flex items-center gap-2 rounded-xl border border-emerald-400/25 bg-[#121a18] px-3 py-2 text-sm text-emerald-100 shadow-lg">
            <Check aria-hidden="true" className="size-4 shrink-0 text-emerald-400" />
            {toast.message}
          </div>
        )}
      </div>
      <div role="alert">
        {toast?.kind === 'error' && (
          <div key={toast.id} className="flex max-w-sm items-center gap-2 rounded-xl border border-rose-400/25 bg-[#221419] px-3 py-2 text-sm text-rose-100 shadow-lg">
            <AlertCircle aria-hidden="true" className="size-4 shrink-0 text-rose-400" />
            {toast.message}
          </div>
        )}
      </div>
    </div>
  );
}

export function useCopyFeedback() {
  const { show } = useContext(ToastContext);
  const { t } = useI18n();
  return async (text: string) => {
    try {
      await copyText(text);
      show('success', t('Kopyalandı', 'Copied'));
    } catch {
      show('error', t(
        'Panoya kopyalanamadı. Pano iznini kontrol et veya metni elle kopyala.',
        'Could not copy. Check clipboard permissions or copy the text manually.',
      ));
    }
  };
}
