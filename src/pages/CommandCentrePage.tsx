import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Video,
  Wrench,
} from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import { roadshadowFetch, withMediaToken } from '../lib/apiClient';
import { Card, PageHeader } from '../components/ui';
import type {
  CommandCentreFeedItem,
  CommandCentreOverview,
  OrganisationRecord,
} from '../types/roadshadow';

interface ActivityRow {
  id: string;
  actorName: string;
  actorRole: string;
  action: string;
  targetType: string;
  targetId: string;
  details: string;
  createdAt: string;
}

function priorityChip(p: string): string {
  switch (p) {
    case 'CRITICAL':
      return 'bg-[#D97868]/15 text-[#991B1B] border-[#D97868]/40';
    case 'HIGH':
      return 'bg-[#F28C38]/15 text-[#9A3412] border-[#F28C38]/40';
    case 'MEDIUM':
      return 'bg-[#E9B94D]/15 text-[#854D0E] border-[#E9B94D]/40';
    default:
      return 'bg-[#398B78]/15 text-[#166534] border-[#398B78]/40';
  }
}

export function CommandCentrePage() {
  const { currentUser, isDemoMode, pushToast } = useRoadshadow();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [organisation, setOrganisation] = useState<OrganisationRecord | null>(null);
  const [overview, setOverview] = useState<CommandCentreOverview | null>(null);
  const [feed, setFeed] = useState<CommandCentreFeedItem[]>([]);
  const [recentActivity, setRecentActivity] = useState<ActivityRow[]>([]);

  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [priorityFilter, setPriorityFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const loadCommandCentre = useCallback(async () => {
    setLoading(true);
    try {
      const q = new URLSearchParams();
      if (categoryFilter !== 'ALL') q.set('category', categoryFilter);
      if (priorityFilter !== 'ALL') q.set('priority', priorityFilter);
      if (statusFilter.trim()) q.set('status', statusFilter.trim());
      if (dateFrom) q.set('dateFrom', dateFrom);
      if (dateTo) q.set('dateTo', dateTo);

      const resp = await roadshadowFetch(`/api/phase6/command-centre?${q.toString()}`, {
        isDemoMode,
        demoRole: currentUser?.role,
      });
      if (!resp.ok) throw new Error('Failed to load operational command centre');
      const data = await resp.json();
      setOrganisation(data.organisation || null);
      setOverview(data.overview || null);
      setFeed(Array.isArray(data.feed) ? data.feed : []);
      setRecentActivity(Array.isArray(data.recentActivity) ? data.recentActivity : []);
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Command Centre Unavailable',
        description: err instanceof Error ? err.message : 'Unable to fetch database metrics.',
      });
    } finally {
      setLoading(false);
    }
  }, [categoryFilter, priorityFilter, statusFilter, dateFrom, dateTo, isDemoMode, currentUser?.role, pushToast]);

  useEffect(() => {
    void loadCommandCentre();
  }, [loadCommandCentre]);

  const cards = overview
    ? [
        {
          label: 'Videos Analysed',
          value: overview.totalVideosAnalysed,
          sub: `${overview.processingJobsRunning} processing job(s) running`,
          icon: Video,
          tone: 'text-[#398B78]',
          route: '/videos',
        },
        {
          label: 'Verified Accidents',
          value: overview.verifiedAccidents,
          sub: `${overview.accidentCandidatesAwaitingReview} candidate(s) awaiting review`,
          icon: AlertOctagon,
          tone: 'text-[#B91C1C]',
          route: '/events',
        },
        {
          label: 'Near-Miss Candidates',
          value: overview.nearMissCandidates,
          sub: `${overview.openIncidents} open operational incident(s)`,
          icon: AlertTriangle,
          tone: 'text-[#F28C38]',
          route: '/incidents',
        },
        {
          label: 'Road Damage Defects',
          value: overview.roadDamageObservations,
          sub: `${overview.highPriorityRoadDefects} high/critical priority`,
          icon: Wrench,
          tone: 'text-[#9A3412]',
          route: '/road-damage',
        },
        {
          label: 'Traffic & Wrong-Way',
          value: overview.trafficCongestionEvents + overview.wrongWayCandidates,
          sub: `${overview.trafficCongestionEvents} congestion · ${overview.wrongWayCandidates} wrong-way`,
          icon: Activity,
          tone: 'text-[#0E7490]',
          route: '/traffic-intelligence',
        },
        {
          label: 'Inspection Tasks',
          value: overview.openInspectionTasks,
          sub: `${overview.overdueInspectionTasks} overdue · ${overview.resolvedInspectionTasks} resolved`,
          icon: ClipboardCheck,
          tone: 'text-[#344B45]',
          route: '/inspections',
        },
      ]
    : [];

  return (
    <div className="w-full min-w-0 space-y-6">
      <PageHeader
        title="ROADSHOW Command Centre"
        description={
          organisation
            ? `${organisation.name} (${organisation.orgType}) — Live SQLite-backed operational intelligence, verified vs. candidate counts kept strictly separate.`
            : 'Operational road safety & infrastructure command overview backed strictly by stored records.'
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => navigate('/incidents')}
              className="px-3.5 py-2 rounded-full bg-[#344B45] text-white text-xs font-medium hover:bg-[#2F7565]"
            >
              Manage Incidents
            </button>
            <button
              type="button"
              onClick={() => navigate('/inspections')}
              className="px-3.5 py-2 rounded-full bg-[#FFFFFF] border border-[#DCE5DC] text-[#344B45] text-xs font-medium hover:bg-[#EDF4EC]"
            >
              Field Inspections
            </button>
            <button
              type="button"
              onClick={() => void loadCommandCentre()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-full bg-[#FFFFFF] border border-[#DCE5DC] text-[#344B45] text-xs font-medium hover:bg-[#EDF4EC]"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        }
      />

      {isDemoMode && (
        <div className="p-3.5 rounded-xl bg-[#E9B94D]/15 border border-[#E9B94D]/40 text-xs text-[#344B45]">
          Demo Mode is active: sign in with a real account to inspect live organisation database counts, incidents, and maintenance tasks.
        </div>
      )}

      {/* 2.1 & 2.3 Interactive Operational Overview Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
        {cards.map((c) => {
          const Icon = c.icon;
          return (
            <button
              key={c.label}
              type="button"
              onClick={() => navigate(c.route)}
              className="text-left p-5 rounded-[20px] bg-[#FFFFFF] border border-[#DCE5DC] hover:border-[#398B78] transition-all shadow-2xs group"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-medium text-[#52645C]">{c.label}</p>
                  <p className="text-2xl font-bold font-mono text-[#344B45] mt-1">{c.value}</p>
                </div>
                <div className="w-9 h-9 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC] flex items-center justify-center shrink-0">
                  <Icon className={`w-4 h-4 ${c.tone}`} />
                </div>
              </div>
              <div className="mt-3 pt-2.5 border-t border-[#EDF4EC] flex items-center justify-between text-[11px] text-[#52645C]">
                <span>{c.sub}</span>
                <span className="inline-flex items-center gap-0.5 text-[#398B78] font-medium group-hover:translate-x-0.5 transition-transform">
                  Open <ArrowUpRight className="w-3 h-3" />
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* 2.2 & 2.4 Chronological Event Feed + Audit Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-8 space-y-4">
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-bold text-[#344B45] flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4 text-[#F28C38]" />
                  Operational Event &amp; Workflow Feed ({feed.length})
                </h2>
                <p className="text-xs text-[#52645C]">
                  Unified chronological ledger across conflict detections, surface defects, traffic anomalies, incidents, and inspections.
                </p>
              </div>
            </div>

            {/* Filters */}
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] bg-[#F5F8F2] text-xs text-[#344B45]"
                aria-label="Filter category"
              >
                <option value="ALL">All Categories</option>
                <option value="Verified Accident">Verified Accident</option>
                <option value="Accident Candidate">Accident Candidate</option>
                <option value="Near-Miss Candidate">Near-Miss Candidate</option>
                <option value="Pothole / Road Defect">Pothole / Road Defect</option>
                <option value="Congestion Event">Congestion Event</option>
                <option value="Wrong-Way Candidate">Wrong-Way Candidate</option>
                <option value="Incident Workflow">Incident Workflow</option>
                <option value="Inspection Task">Inspection Task</option>
              </select>
              <select
                value={priorityFilter}
                onChange={(e) => setPriorityFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] bg-[#F5F8F2] text-xs text-[#344B45]"
                aria-label="Filter priority"
              >
                <option value="ALL">All Priorities</option>
                <option value="CRITICAL">CRITICAL</option>
                <option value="HIGH">HIGH</option>
                <option value="MEDIUM">MEDIUM</option>
                <option value="LOW">LOW</option>
              </select>
              <input
                type="text"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                placeholder="Status filter..."
                className="px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] bg-[#F5F8F2] text-xs text-[#344B45]"
              />
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] bg-[#F5F8F2] text-xs text-[#344B45]"
                aria-label="From date"
              />
              <input
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] bg-[#F5F8F2] text-xs text-[#344B45]"
                aria-label="To date"
              />
            </div>

            {feed.length === 0 ? (
              <div className="p-8 rounded-xl border border-dashed border-[#DCE5DC] text-center text-xs text-[#52645C]">
                No operational feed events match your active filters. Upload and analyse road footage to populate real telemetry.
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[620px] overflow-y-auto pr-1">
                {feed.map((item) => (
                  <div
                    key={item.id}
                    className="p-3 rounded-xl border border-[#DCE5DC] bg-[#F5F8F2]/60 hover:bg-[#FFFFFF] hover:border-[#398B78] transition-colors flex items-start gap-3"
                  >
                    {item.thumbnailUrl ? (
                      <img
                        src={withMediaToken(item.thumbnailUrl)}
                        alt={item.title}
                        className="w-16 h-12 rounded-lg object-cover border border-[#DCE5DC] shrink-0"
                      />
                    ) : (
                      <div className="w-16 h-12 rounded-lg bg-[#EDF4EC] border border-[#DCE5DC] flex items-center justify-center shrink-0 text-[10px] font-mono text-[#52645C]">
                        EVENT
                      </div>
                    )}
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${priorityChip(item.priority)}`}>
                            {item.priority}
                          </span>
                          <span className="text-[11px] font-semibold text-[#398B78]">{item.category}</span>
                          <span className="text-[10px] font-mono text-[#52645C]">#{item.sourceRecordId}</span>
                        </div>
                        <span className="text-[11px] font-mono text-[#52645C]">
                          {new Date(item.timestamp).toLocaleString()}
                        </span>
                      </div>
                      <p className="text-xs font-semibold text-[#344B45] truncate">{item.title}</p>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#52645C]">
                        <span>
                          Video: {item.videoTitle || item.videoId || 'N/A'} · Location:{' '}
                          {item.locationAvailable && item.locationName ? item.locationName : 'LOCATION NOT AVAILABLE'} · Status:{' '}
                          <strong className="text-[#344B45]">{item.verificationStatus}</strong>
                          {item.confidence !== null ? ` · Conf ${Math.round(item.confidence * 100)}%` : ''}
                        </span>
                        <button
                          type="button"
                          onClick={() => navigate(item.linkPath)}
                          className="text-xs font-medium text-[#398B78] hover:underline shrink-0"
                        >
                          Inspect Evidence →
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>

        {/* 2.4 Audit-Friendly Operational Activity */}
        <div className="lg:col-span-4">
          <Card className="p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-bold text-[#344B45] flex items-center gap-2">
                <Clock className="w-4 h-4 text-[#398B78]" />
                Recent Authority Activity
              </h2>
              <ShieldCheck className="w-4 h-4 text-[#398B78]" />
            </div>
            <p className="text-xs text-[#52645C]">
              Immutable audit records showing user actions, verifications, task assignments, and report exports.
            </p>
            {recentActivity.length === 0 ? (
              <div className="p-6 rounded-xl border border-dashed border-[#DCE5DC] text-center text-xs text-[#52645C]">
                No operational actions logged yet.
              </div>
            ) : (
              <div className="space-y-2.5 max-h-[600px] overflow-y-auto pr-1">
                {recentActivity.map((act) => (
                  <div key={act.id} className="p-3 rounded-xl bg-[#F5F8F2] border border-[#DCE5DC] space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono font-semibold text-[#0E7490]">{act.action}</span>
                      <span className="text-[10px] font-mono text-[#52645C]">
                        {new Date(act.createdAt).toLocaleTimeString()}
                      </span>
                    </div>
                    <p className="text-xs text-[#344B45] leading-snug">{act.details}</p>
                    <p className="text-[10px] text-[#52645C]">
                      By <span className="font-medium text-[#344B45]">{act.actorName}</span> ({act.actorRole}) · {act.targetType} #{act.targetId}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      <div className="text-[11px] text-[#52645C] flex items-center gap-2 pt-1">
        <CheckCircle2 className="w-3.5 h-3.5 text-[#398B78]" />
        ROADSHOW verifies metrics solely from local SQLite telemetry — never presenting unverified AI detections as confirmed crashes or active external police dispatches.
      </div>
    </div>
  );
}
