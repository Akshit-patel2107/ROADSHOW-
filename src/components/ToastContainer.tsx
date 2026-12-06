import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';

export function ToastContainer() {
  const { toasts, dismissToast } = useRoadshadow();

  if (toasts.length === 0) return null;

  return (
    <div
      aria-live="polite"
      aria-label="Notifications"
      className="fixed bottom-20 lg:bottom-5 right-4 z-50 flex flex-col gap-2.5 max-w-sm w-[calc(100%-2rem)] pointer-events-none"
    >
      {toasts.map((toast) => {
        const Icon =
          toast.type === 'success'
            ? CheckCircle2
            : toast.type === 'error'
              ? AlertCircle
              : toast.type === 'warning'
                ? AlertTriangle
                : Info;
        const accent =
          toast.type === 'success'
            ? 'text-[#237A4B]'
            : toast.type === 'error'
              ? 'text-[#D64545]'
              : toast.type === 'warning'
                ? 'text-[#C68A12]'
                : 'text-[#527B61]';

        return (
          <div
            key={toast.id}
            role="status"
            className="pointer-events-auto bg-[#FFFFFF] border border-[#DCE5D9] rounded-[20px] p-4 shadow-[0_12px_28px_-8px_rgba(15,61,46,0.14)] flex items-start gap-3"
          >
            <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${accent}`} aria-hidden="true" />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-[#202822]">{toast.title}</p>
              {toast.description && (
                <p className="text-xs text-[#727D73] mt-0.5 leading-relaxed">
                  {toast.description}
                </p>
              )}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(toast.id)}
              aria-label={`Dismiss ${toast.title}`}
              className="text-[#727D73] hover:text-[#202822] p-1 rounded-full hover:bg-[#E4ECE0]/60 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Confirm',
  destructive = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F3D2E]/35 backdrop-blur-xs p-4"
    >
      <div className="bg-[#FFFFFF] border border-[#DCE5D9] rounded-[24px] shadow-xl max-w-md w-full p-6 space-y-4">
        <h2 id="confirm-dialog-title" className="text-lg font-medium text-[#202822]">
          {title}
        </h2>
        <p className="text-sm text-[#727D73] leading-relaxed">{description}</p>
        <div className="flex items-center justify-end gap-2.5 pt-2">
          <button
            type="button"
            onClick={onCancel}
            className="px-4 py-2 text-sm font-medium text-[#202822] hover:bg-[#E4ECE0] bg-[#F4F7F1] border border-[#DCE5D9] rounded-full transition-colors cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            className={`px-4 py-2 text-sm font-medium rounded-full transition-colors cursor-pointer ${
              destructive
                ? 'bg-[#D64545] hover:bg-[#BE3636] text-white'
                : 'bg-[#B6F03C] hover:bg-[#A7E22E] text-[#0F3D2E]'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
