import React from 'react';
import { Bell, Shield } from 'lucide-react';
import { Card } from './Primitives';

/* ---------------- Reusable Table ---------------- */
export function Table({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`w-full overflow-x-auto rounded-[20px] border border-[#D6CBB8] bg-[#FFFFFF] ${className}`}>
      <table className="w-full text-left border-collapse text-sm">{children}</table>
    </div>
  );
}

export function TableHead({ children }: { children: React.ReactNode }) {
  return (
    <thead className="sticky top-0 z-10 bg-[#E5D4B9]/55 border-b border-[#D6CBB8] text-[11px] font-semibold uppercase tracking-[0.08em] text-[#43586D]">
      {children}
    </thead>
  );
}

export function TableRow({
  children,
  selected = false,
  onClick,
  className = '',
}: {
  children: React.ReactNode;
  selected?: boolean;
  onClick?: () => void;
  className?: string;
}) {
  return (
    <tr
      onClick={onClick}
      className={`border-b border-[#D6CBB8]/65 last:border-b-0 transition-colors ${
        onClick ? 'cursor-pointer' : ''
      } ${selected ? 'bg-[#9DBDDD]/30' : 'hover:bg-[#F1E9DC]/65'} ${className}`}
    >
      {children}
    </tr>
  );
}

export function TableCell({
  children,
  header = false,
  className = '',
}: {
  children: React.ReactNode;
  header?: boolean;
  className?: string;
}) {
  if (header) {
    return <th className={`px-4 py-3.5 font-semibold whitespace-nowrap ${className}`}>{children}</th>;
  }
  return <td className={`px-4 py-3.5 text-[#263B52] align-middle ${className}`}>{children}</td>;
}

/* ---------------- ChartWrapper ---------------- */
export function ChartWrapper({
  eyebrow,
  title,
  subtitle,
  controls,
  children,
  className = '',
}: {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  controls?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Card tone="white" padding="md" className={`flex flex-col ${className}`}>
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-5">
        <div>
          {eyebrow && (
            <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#648EBA]">
              {eyebrow}
            </p>
          )}
          <h2 className="text-lg font-medium text-[#263B52] mt-0.5">{title}</h2>
          {subtitle && <p className="text-xs text-[#43586D] mt-0.5">{subtitle}</p>}
        </div>
        {controls && <div className="flex items-center gap-2 shrink-0 flex-wrap">{controls}</div>}
      </div>
      <div className="flex-1 min-h-0">{children}</div>
    </Card>
  );
}

/* ---------------- NotificationPanel ---------------- */
export interface NotificationPreviewItem {
  id: string;
  title: string;
  detail: string;
  timestamp: string;
  read: boolean;
}

export function NotificationPanel({
  items,
  onSelectAll,
  onOpenItem,
}: {
  items: NotificationPreviewItem[];
  onSelectAll?: () => void;
  onOpenItem?: (id: string) => void;
}) {
  return (
    <div className="rounded-[20px] bg-[#FFFFFF] border border-[#DCE5DC] shadow-lg overflow-hidden w-80 max-w-[90vw]">
      <div className="px-4 py-3 bg-[#EDF4EC] border-b border-[#DCE5DC] flex items-center justify-between">
        <span className="inline-flex items-center gap-2 text-xs font-medium text-[#344B45]">
          <Bell className="w-3.5 h-3.5 text-[#398B78]" />
          Notifications
        </span>
        {onSelectAll && (
          <button
            type="button"
            onClick={onSelectAll}
            className="text-[11px] font-medium text-[#398B78] hover:text-[#344B45]"
          >
            View all
          </button>
        )}
      </div>
      <div className="max-h-72 overflow-y-auto divide-y divide-[#DCE5DC]/70">
        {items.length === 0 ? (
          <p className="p-4 text-xs text-[#52645C] text-center">No notifications right now.</p>
        ) : (
          items.slice(0, 6).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => onOpenItem?.(item.id)}
              className="w-full text-left px-4 py-3 hover:bg-[#F5F8F2] transition-colors"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#344B45] truncate">{item.title}</span>
                {!item.read && <span className="w-2 h-2 rounded-full bg-[#D97868] shrink-0" />}
              </div>
              <p className="text-[11px] text-[#52645C] mt-0.5 line-clamp-2">{item.detail}</p>
            </button>
          ))
        )}
      </div>
    </div>
  );
}

/* ---------------- VideoPlayerContainer ---------------- */
export function VideoPlayerContainer({
  title,
  badge,
  controls,
  children,
  footer,
}: {
  title?: string;
  badge?: React.ReactNode;
  controls?: React.ReactNode;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <div className="rounded-[22px] bg-[#FFFFFF] border border-[#D6CBB8] text-[#263B52] overflow-hidden shadow-[0_8px_24px_-10px_rgba(38,59,82,0.12)]">
      {(title || badge || controls) && (
        <div className="px-4 sm:px-5 py-3 border-b border-[#D6CBB8] bg-[#E5D4B9]/45 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-7 h-7 rounded-full bg-[#263B52] flex items-center justify-center shrink-0">
              <Shield className="w-3.5 h-3.5 text-[#E8B978]" aria-hidden="true" />
            </span>
            {title && <span className="text-xs sm:text-sm font-medium text-[#263B52] truncate">{title}</span>}
            {badge}
          </div>
          {controls && <div className="flex items-center gap-2 flex-wrap">{controls}</div>}
        </div>
      )}
      <div className="relative bg-[#263B52]">{children}</div>
      {footer && (
        <div className="px-4 sm:px-5 py-3 border-t border-[#D6CBB8] bg-[#F1E9DC]/80">{footer}</div>
      )}
    </div>
  );
}
