import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  Bell,
  CheckCheck,
  CheckCircle2,
  ExternalLink,
  Info,
} from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';

export function NotificationsPage() {
  const { notifications, markNotificationRead, markAllNotificationsRead } = useRoadshadow();
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const navigate = useNavigate();

  const unreadCount = notifications.filter((n) => !n.read).length;
  const filtered =
    filter === 'unread' ? notifications.filter((n) => !n.read) : notifications;

  const sorted = [...filtered].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-[#DCE5D9] pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#202822]">
            Notifications
          </h1>
          <p className="text-sm text-[#727D73] mt-1">
            Processing job completions, critical near-miss alerts, and recurring conflict fingerprint notices.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="inline-flex rounded-md border border-[#DCE5D9] bg-[#E4ECE0] p-0.5">
            <button
              type="button"
              onClick={() => setFilter('all')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors ${
                filter === 'all'
                  ? 'bg-[#0F3D2E] text-white'
                  : 'text-[#727D73] hover:text-[#202822]'
              }`}
            >
              All ({notifications.length})
            </button>
            <button
              type="button"
              onClick={() => setFilter('unread')}
              className={`px-3 py-1.5 text-xs font-medium rounded transition-colors ${
                filter === 'unread'
                  ? 'bg-[#0F3D2E] text-white'
                  : 'text-[#727D73] hover:text-[#202822]'
              }`}
            >
              Unread ({unreadCount})
            </button>
          </div>

          <button
            type="button"
            disabled={unreadCount === 0}
            onClick={() => void markAllNotificationsRead()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-full bg-[#FFFFFF] hover:bg-[#193656] text-[#202822] border border-[#DCE5D9] disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            <CheckCheck className="w-4 h-4 text-[#527B61]" aria-hidden="true" />
            Mark All Read
          </button>
        </div>
      </div>

      {sorted.length === 0 ? (
        <div className="bg-[#FFFFFF] border border-[#DCE5D9] rounded-[22px] p-12 text-center">
          <Bell className="w-8 h-8 text-[#727D73] mx-auto mb-3" aria-hidden="true" />
          <h2 className="text-base font-semibold text-[#202822]">
            {filter === 'unread' ? 'No unread notifications' : 'No notifications yet'}
          </h2>
          <p className="text-sm text-[#727D73] mt-1">
            {filter === 'unread'
              ? 'All safety alerts and processing job updates have been reviewed.'
              : 'Notifications appear here when video analysis jobs complete or critical conflict events require review.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {sorted.map((item) => {
            const Icon =
              item.severity === 'critical'
                ? AlertCircle
                : item.severity === 'warning'
                  ? AlertTriangle
                  : item.severity === 'success'
                    ? CheckCircle2
                    : Info;
            const iconColor =
              item.severity === 'critical'
                ? 'text-[#D64545]'
                : item.severity === 'warning'
                  ? 'text-[#527B61]'
                  : item.severity === 'success'
                    ? 'text-[#237A4B]'
                    : 'text-[#527B61]';

            return (
              <article
                key={item.id}
                className={`p-4 rounded-lg border transition-colors flex flex-col sm:flex-row sm:items-start justify-between gap-4 ${
                  item.read
                    ? 'bg-[#E4ECE0] border-[#DCE5D9]/70'
                    : 'bg-[#FFFFFF] border-[#0F3D2E]/50'
                }`}
              >
                <div className="flex items-start gap-3.5 min-w-0">
                  <div className="mt-0.5 shrink-0">
                    <Icon className={`w-5 h-5 ${iconColor}`} aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h2 className="text-sm font-semibold text-[#202822]">{item.title}</h2>
                      {!item.read && (
                        <span className="text-[11px] font-mono text-[#527B61] bg-[#F28C38]/15 border border-[#0F3D2E]/35 px-1.5 py-0.5 rounded">
                          UNREAD
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-[#727D73] mt-1 leading-relaxed">{item.message}</p>
                    <p className="text-xs font-mono text-[#727D73]/80 mt-2">
                      {new Date(item.createdAt).toLocaleString()}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {item.linkPath && (
                    <button
                      type="button"
                      onClick={() => {
                        if (!item.read) void markNotificationRead(item.id);
                        navigate(item.linkPath!);
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#B6F03C] hover:bg-[#A7E22E] text-[#0F3D2E] border border-[#9FD72C] rounded-full transition-colors"
                    >
                      Open
                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                    </button>
                  )}
                  {!item.read && (
                    <button
                      type="button"
                      onClick={() => void markNotificationRead(item.id)}
                      className="px-3 py-1.5 text-xs font-medium bg-[#F4F7F1] hover:bg-[#E4ECE0] text-[#727D73] hover:text-[#202822] border border-[#DCE5D9] rounded-full transition-colors"
                    >
                      Mark Read
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
