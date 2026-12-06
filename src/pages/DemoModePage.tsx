import {
  Activity,
  CheckCircle2,
  Database,
  PlaySquare,
  RotateCcw,
  Shield,
  UserCheck,
  Video,
  MapPin,
  AlertTriangle,
  Fingerprint,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useRoadshadow } from '../context/RoadshadowContext';
import type { UserRole } from '../types/roadshadow';

const ROLE_OPTIONS: Array<{
  role: UserRole;
  title: string;
  summary: string;
}> = [
  {
    role: 'ADMINISTRATOR',
    title: 'Administrator',
    summary: 'Full access to projects, locations, cameras, video uploads, role management, and risk configuration.',
  },
  {
    role: 'ANALYST',
    title: 'Safety Analyst',
    summary: 'Can upload footage, validate conflict events, investigate fingerprints, and generate AI recommendations & reports.',
  },
  {
    role: 'VIEWER',
    title: 'Department Viewer',
    summary: 'Read-only access to dashboards, risk maps, analytics, and exported audit reports without modifying records.',
  },
];

export function DemoModePage() {
  const {
    isDemoMode,
    currentUser,
    firebaseUser,
    enterDemoMode,
    exitDemoMode,
    switchDemoRole,
    resetDemoDataset,
    projects,
    locations,
    videos,
    conflictEvents,
    conflictFingerprints,
    recommendations,
    reports,
  } = useRoadshadow();
  const navigate = useNavigate();

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-[#DCE5D9] pb-5">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#202822]">
            Demonstration Mode
          </h1>
          <p className="text-sm text-[#727D73] mt-1 max-w-3xl">
            Explore ROADSHADOW with the Anand Road Safety Pilot sample dataset, or switch back to your authenticated Cloud Firestore workspace. Sample data is always explicitly labelled and never presented as live camera tracking.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {isDemoMode ? (
            <>
              <button
                type="button"
                onClick={resetDemoDataset}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-sm font-medium bg-[#FFFFFF] hover:bg-[#193656] text-[#202822] border border-[#DCE5D9] rounded-full transition-colors"
              >
                <RotateCcw className="w-4 h-4 text-[#527B61]" aria-hidden="true" />
                Reset Sample Data
              </button>
              <button
                type="button"
                onClick={() => {
                  exitDemoMode();
                  if (!firebaseUser) {
                    navigate('/');
                  }
                }}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-[#B6F03C] hover:bg-[#A7E22E] text-[#0F3D2E] border border-[#9FD72C] rounded-full transition-colors"
              >
                <Database className="w-4 h-4" aria-hidden="true" />
                {firebaseUser ? 'Return to Live Firestore Workspace' : 'Exit Demo & Sign In'}
              </button>
            </>
          ) : (
            <button
              type="button"
              onClick={() => enterDemoMode('ADMINISTRATOR')}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-[#B6F03C] hover:bg-[#A7E22E] text-[#0F3D2E] border border-[#9FD72C] rounded-full transition-colors"
            >
              <PlaySquare className="w-4 h-4" aria-hidden="true" />
              Activate Demonstration Mode
            </button>
          )}
        </div>
      </div>

      {/* Active Workspace Status Banner */}
      <section
        aria-label="Workspace mode status"
        className="bg-[#FFFFFF] border border-[#DCE5D9] rounded-[22px] p-5 flex flex-col md:flex-row md:items-center justify-between gap-4"
      >
        <div className="flex items-start gap-3.5">
          <div className="w-10 h-10 rounded-md bg-[#E4ECE0] border border-[#DCE5D9] flex items-center justify-center shrink-0">
            {isDemoMode ? (
              <Activity className="w-5 h-5 text-[#527B61]" aria-hidden="true" />
            ) : (
              <Database className="w-5 h-5 text-[#237A4B]" aria-hidden="true" />
            )}
          </div>
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-base font-semibold text-[#202822]">
                {isDemoMode ? 'Demonstration Workspace Active' : 'Live Cloud Firestore Workspace Active'}
              </h2>
              <span
                className={`text-xs font-mono px-2 py-0.5 rounded border ${
                  isDemoMode
                    ? 'border-[#0F3D2E]/40 bg-[#F28C38]/15 text-[#527B61]'
                    : 'border-[#237A4B]/40 bg-[#237A4B]/15 text-[#237A4B]'
                }`}
              >
                {isDemoMode ? 'DEMONSTRATION' : 'LIVE FIRESTORE'}
              </span>
            </div>
            <p className="text-sm text-[#727D73] mt-1">
              {isDemoMode
                ? 'Changes made in Demonstration Mode are held in browser memory for evaluation and do not modify production Firestore collections.'
                : 'All projects, locations, uploaded videos, analyst validations, and audit records are persisted in your Cloud Firestore database.'}
            </p>
          </div>
        </div>
      </section>

      {/* Role Switcher in Demo Mode */}
      <section className="bg-[#FFFFFF] border border-[#DCE5D9] rounded-[22px] p-5 space-y-4">
        <div className="flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[#202822] flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-[#527B61]" aria-hidden="true" />
              Role-Based Access Testing
            </h2>
            <p className="text-xs text-[#727D73] mt-0.5">
              {isDemoMode
                ? 'Switch between Administrator, Safety Analyst, and Department Viewer roles to inspect RBAC controls across the platform.'
                : 'Activate Demonstration Mode to preview different permission tiers without changing your live account role.'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {ROLE_OPTIONS.map((opt) => {
            const isActive = isDemoMode && currentUser?.role === opt.role;
            return (
              <div
                key={opt.role}
                className={`p-4 rounded-md border flex flex-col justify-between gap-3 ${
                  isActive
                    ? 'bg-[#E4ECE0] border-[#0F3D2E]'
                    : 'bg-[#F4F7F1] border-[#DCE5D9]'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-semibold text-[#202822]">{opt.title}</h3>
                    {isActive && (
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-[#527B61]">
                        <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                        Active
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[#727D73] mt-1.5 leading-relaxed">{opt.summary}</p>
                </div>

                <button
                  type="button"
                  disabled={!isDemoMode || isActive}
                  onClick={() => switchDemoRole(opt.role)}
                  className={`w-full px-3 py-2 text-xs font-medium rounded-full border transition-colors ${
                    isActive
                      ? 'bg-[#F28C38]/15 border-[#0F3D2E]/40 text-[#527B61] cursor-default'
                      : isDemoMode
                        ? 'bg-[#FFFFFF] hover:bg-[#193656] border-[#DCE5D9] text-[#202822]'
                        : 'bg-[#E4ECE0] border-[#DCE5D9] text-[#727D73]/60 cursor-not-allowed'
                  }`}
                >
                  {isActive ? 'Current Role' : `Preview as ${opt.title}`}
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Dataset Provenance & Included Pilot Studies */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[#FFFFFF] border border-[#DCE5D9] rounded-[22px] p-5 space-y-4">
          <h2 className="text-base font-semibold text-[#202822] flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#527B61]" aria-hidden="true" />
            Pilot Dataset Provenance
          </h2>
          <p className="text-sm text-[#727D73] leading-relaxed">
            The bundled demonstration workspace models three Indian urban and semi-urban corridor studies in Anand, Gujarat so municipal officers and traffic researchers can immediately evaluate near-miss review, conflict fingerprinting, geospatial risk mapping, and Gemini safety recommendations:
          </p>
          <ul className="space-y-2.5 text-sm text-[#202822]">
            <li className="p-3 rounded-md bg-[#E4ECE0] border border-[#DCE5D9]">
              <p className="font-medium">Anand Road Safety Pilot</p>
              <p className="text-xs text-[#727D73] mt-0.5">
                Ganesh Chokdi Intersection, Vallabh Vidyanagar Bus Stand Road, and NH-48 Highway Merge Corridor.
              </p>
            </li>
            <li className="p-3 rounded-md bg-[#E4ECE0] border border-[#DCE5D9]">
              <p className="font-medium">School Zone Safety Study</p>
              <p className="text-xs text-[#727D73] mt-0.5">
                Vidya Vihar School Crossing pedestrian versus two-wheeler &amp; car peak dismissal conflicts.
              </p>
            </li>
            <li className="p-3 rounded-md bg-[#E4ECE0] border border-[#DCE5D9]">
              <p className="font-medium">Hospital Entrance Traffic Study</p>
              <p className="text-xs text-[#727D73] mt-0.5">
                Shree Krishna Hospital Main Gate sudden braking and auto-rickshaw curb-merge interactions.
              </p>
            </li>
          </ul>
        </div>

        <div className="bg-[#FFFFFF] border border-[#DCE5D9] rounded-[22px] p-5 space-y-4">
          <h2 className="text-base font-semibold text-[#202822]">
            Loaded Workspace Inventory
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {[
              { label: 'Projects', count: projects.length, icon: Database },
              { label: 'Locations', count: locations.length, icon: MapPin },
              { label: 'Videos', count: videos.length, icon: Video },
              { label: 'Conflict Events', count: conflictEvents.length, icon: AlertTriangle },
              { label: 'Fingerprints', count: conflictFingerprints.length, icon: Fingerprint },
              { label: 'Recommendations & Reports', count: recommendations.length + reports.length, icon: CheckCircle2 },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.label}
                  className="p-3.5 rounded-md bg-[#E4ECE0] border border-[#DCE5D9]"
                >
                  <div className="flex items-center justify-between text-[#727D73]">
                    <Icon className="w-4 h-4 text-[#527B61]" aria-hidden="true" />
                  </div>
                  <p className="text-xl font-bold font-mono tabular-nums text-[#202822] mt-2">
                    {item.count}
                  </p>
                  <p className="text-xs text-[#727D73] mt-0.5">{item.label}</p>
                </div>
              );
            })}
          </div>

          <div className="p-3.5 rounded-md bg-[#F4F7F1] border border-[#DCE5D9] text-xs text-[#727D73] leading-relaxed">
            <strong className="text-[#202822]">Transparency Notice:</strong> Precomputed Anand pilot records are strictly isolated inside Demonstration Mode. Uploading a new video invokes the real backend validation (ffprobe), thumbnail extraction, storage, and server-side Gemini AI multimodal video analysis pipeline — never fabricating synthetic events if analysis fails.
          </div>
        </div>
      </section>
    </div>
  );
}
