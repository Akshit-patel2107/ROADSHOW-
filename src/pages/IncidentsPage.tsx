import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardList,
  ExternalLink,
  History,
  Lock,
  Plus,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import {
  canPerformOrgAction,
  INCIDENT_TRANSITIONS,
  resolveEffectiveOrgRole,
} from '../engine/validation';
import { roadshadowFetch, withMediaToken } from '../lib/apiClient';
import { Card, PageHeader } from '../components/ui';
import type {
  IncidentHistoryRecord,
  IncidentPriority,
  IncidentRecord,
  IncidentStatus,
  OrgMembershipRecord,
  RoadDefectRecord,
} from '../types/roadshadow';

const ALL_STATUSES: IncidentStatus[] = [
  'NEW',
  'UNDER REVIEW',
  'VERIFIED',
  'ACTION REQUIRED',
  'ASSIGNED',
  'IN PROGRESS',
  'RESOLVED',
  'CLOSED',
  'REJECTED',
  'FALSE POSITIVE',
];

function statusStyle(s: IncidentStatus): string {
  switch (s) {
    case 'VERIFIED':
    case 'ACTION REQUIRED':
      return 'bg-[#F28C38]/15 text-[#9A3412] border-[#F28C38]/40';
    case 'ASSIGNED':
    case 'IN PROGRESS':
    case 'UNDER REVIEW':
      return 'bg-[#E9B94D]/15 text-[#854D0E] border-[#E9B94D]/40';
    case 'RESOLVED':
    case 'CLOSED':
      return 'bg-[#398B78]/15 text-[#166534] border-[#398B78]/40';
    case 'REJECTED':
    case 'FALSE POSITIVE':
      return 'bg-[#EDF4EC] text-[#64748B] border-[#DCE5DC]';
    default:
      return 'bg-[#D97868]/15 text-[#991B1B] border-[#D97868]/40';
  }
}

export function IncidentsPage() {
  const { currentUser, conflictEvents, locations, videos, isDemoMode, pushToast } = useRoadshadow();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const orgRole = resolveEffectiveOrgRole(currentUser?.role || 'VIEWER', currentUser?.orgRole);
  const canManage = canPerformOrgAction(orgRole, 'manage_incidents');

  const [incidents, setIncidents] = useState<IncidentRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get('id'));
  const [selectedDetail, setSelectedDetail] = useState<{
    incident: IncidentRecord;
    history: IncidentHistoryRecord[];
  } | null>(null);
  const [members, setMembers] = useState<OrgMembershipRecord[]>([]);
  const [defects, setDefects] = useState<RoadDefectRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [priorityFilter, setPriorityFilter] = useState('ALL');
  const [showCreate, setShowCreate] = useState(false);

  // Create form state
  const [sourceSelection, setSourceSelection] = useState('');
  const [titleInput, setTitleInput] = useState('');
  const [descInput, setDescInput] = useState('');
  const [priorityInput, setPriorityInput] = useState<IncidentPriority>('HIGH');
  const [deptInput, setDeptInput] = useState('Traffic Safety & Enforcement');
  const [assigneeUid, setAssigneeUid] = useState('');
  const [notesInput, setNotesInput] = useState('');

  // Transition state
  const [transitionNotes, setTransitionNotes] = useState('');
  const [resolutionNotes, setResolutionNotes] = useState('');
  const [assignDepartment, setAssignDepartment] = useState('');
  const [assignMemberUid, setAssignMemberUid] = useState('');

  const loadData = useCallback(async () => {
    if (isDemoMode) return;
    try {
      const q = new URLSearchParams();
      if (statusFilter !== 'ALL') q.set('status', statusFilter);
      if (priorityFilter !== 'ALL') q.set('priority', priorityFilter);
      const [incRes, orgRes, rdRes] = await Promise.all([
        roadshadowFetch(`/api/phase6/incidents?${q.toString()}`),
        roadshadowFetch('/api/phase6/orgs/me'),
        roadshadowFetch('/api/road-damage'),
      ]);
      if (incRes.ok) {
        const d = await incRes.json();
        const rows: IncidentRecord[] = Array.isArray(d.incidents) ? d.incidents : [];
        setIncidents(rows);
        if (!selectedId && rows[0]) {
          setSelectedId(rows[0].id);
        }
      }
      if (orgRes.ok) {
        const d = await orgRes.json();
        setMembers(Array.isArray(d.members) ? d.members : []);
      }
      if (rdRes.ok) {
        const d = await rdRes.json();
        setDefects(Array.isArray(d.defects) ? d.defects : []);
      }
    } catch {
      // ignore initial error
    }
  }, [isDemoMode, statusFilter, priorityFilter, selectedId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const loadDetail = useCallback(
    async (id: string) => {
      if (isDemoMode) return;
      const resp = await roadshadowFetch(`/api/phase6/incidents/${id}`);
      if (resp.ok) {
        const data = await resp.json();
        setSelectedDetail(data);
        setAssignDepartment(data.incident.assignedDepartment || '');
        setAssignMemberUid(data.incident.assignedToUid || '');
        setTransitionNotes(data.incident.humanNotes || '');
        setResolutionNotes(data.incident.resolutionNotes || '');
      }
    },
    [isDemoMode]
  );

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId);
    else setSelectedDetail(null);
  }, [selectedId, loadDetail]);

  const candidateOptions = useMemo(() => {
    const evOpts = conflictEvents.map((ev) => ({
      key: `conflict:${ev.id}`,
      table: 'conflict_events' as const,
      id: ev.id,
      videoId: ev.videoId,
      projectId: ev.projectId,
      locationId: ev.locationId,
      type: ev.conflictType,
      title: `${ev.conflictType} (${ev.verificationStatus || ev.interactionTier || ev.riskCategory})`,
      description: ev.evidenceSummary || `AI confidence ${Math.round(ev.detectionConfidence * 100)}% at t=${ev.timestampSec.toFixed(1)}s`,
      confidence: ev.detectionConfidence,
      severity: (ev.riskCategory === 'Critical' ? 'critical' : ev.riskCategory === 'High' ? 'high' : ev.riskCategory === 'Medium' ? 'medium' : 'low') as IncidentRecord['severity'],
      timestampSec: ev.timestampSec,
      evidenceUrls: ev.evidenceScreenshotUrl ? [ev.evidenceScreenshotUrl] : [],
      trackIds: ev.involvedTrackIds || [],
    }));
    const defOpts = defects.map((d) => ({
      key: `defect:${d.id}`,
      table: 'road_defects' as const,
      id: d.id,
      videoId: d.videoId,
      projectId: d.projectId,
      locationId: d.locationId,
      type: `Road Defect (${d.displayLabel})`,
      title: `${d.displayLabel} ${d.defectId} (${d.severity})`,
      description: d.severityReason,
      confidence: d.peakConfidence,
      severity: (d.severity === 'CRITICAL' ? 'critical' : d.severity === 'HIGH' ? 'high' : d.severity === 'MODERATE' ? 'medium' : 'low') as IncidentRecord['severity'],
      timestampSec: d.bestTimestampSec,
      evidenceUrls: d.evidenceScreenshotUrl ? [d.evidenceScreenshotUrl] : [],
      trackIds: [],
    }));
    return [...evOpts, ...defOpts];
  }, [conflictEvents, defects]);

  const handleSelectCandidate = (key: string) => {
    setSourceSelection(key);
    const chosen = candidateOptions.find((o) => o.key === key);
    if (chosen) {
      setTitleInput(chosen.title);
      setDescInput(chosen.description);
    }
  };

  const handleCreateIncident = async (e: React.FormEvent) => {
    e.preventDefault();
    const chosen = candidateOptions.find((o) => o.key === sourceSelection);
    if (!chosen) {
      pushToast({ type: 'error', title: 'Select Source Record', description: 'Choose a real conflict or defect detection first.' });
      return;
    }
    const assignee = members.find((m) => m.uid === assigneeUid);
    const resp = await roadshadowFetch('/api/phase6/incidents', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceEventId: chosen.id,
        sourceEventTable: chosen.table,
        videoId: chosen.videoId,
        projectId: chosen.projectId,
        locationId: chosen.locationId,
        incidentType: chosen.type,
        title: titleInput || chosen.title,
        description: descInput || chosen.description,
        aiConfidence: chosen.confidence,
        severity: chosen.severity,
        priority: priorityInput,
        assignedDepartment: deptInput,
        assignedToUid: assignee ? assignee.uid : null,
        assignedToName: assignee ? assignee.displayName : null,
        timestampSec: chosen.timestampSec,
        evidenceUrls: chosen.evidenceUrls,
        trackIds: chosen.trackIds,
        humanNotes: notesInput,
      }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      pushToast({ type: 'error', title: 'Unable to Create Incident', description: data.error || 'Request rejected' });
      return;
    }
    pushToast({ type: 'success', title: 'Operational Incident Created', description: `Incident ${data.incident.id} created without modifying raw AI detection.` });
    setShowCreate(false);
    setSelectedId(data.incident.id);
    await loadData();
    await loadDetail(data.incident.id);
  };

  const handleTransition = async (nextStatus?: IncidentStatus) => {
    if (!selectedDetail) return;
    const assignee = members.find((m) => m.uid === assignMemberUid);
    const resp = await roadshadowFetch(`/api/phase6/incidents/${selectedDetail.incident.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: nextStatus || selectedDetail.incident.status,
        assignedDepartment: assignDepartment,
        assignedToUid: assignee ? assignee.uid : null,
        assignedToName: assignee ? assignee.displayName : null,
        humanNotes: transitionNotes,
        resolutionNotes,
      }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      pushToast({ type: 'error', title: 'Transition Rejected', description: data.error || 'Invalid status update' });
      return;
    }
    setSelectedDetail(data);
    pushToast({ type: 'success', title: `Incident ${data.incident.status}`, description: `Updated by ${currentUser?.displayName || 'Reviewer'}` });
    await loadData();
  };

  const curIncident = selectedDetail?.incident || null;
  const linkedLoc = curIncident?.locationId ? locations.find((l) => l.id === curIncident.locationId) : undefined;
  const linkedVid = curIncident?.videoId ? videos.find((v) => v.id === curIncident.videoId) : undefined;
  const allowedNext = curIncident ? INCIDENT_TRANSITIONS[curIncident.status] || [] : [];

  return (
    <div className="w-full min-w-0 space-y-6">
      <PageHeader
        title="Incident Management & Verification"
        description="Convert AI conflict/defect candidates into controlled authority incidents with separate human verification, assignment, resolution notes, and immutable history."
        actions={
          canManage ? (
            <button
              type="button"
              onClick={() => setShowCreate((s) => !s)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#344B45] text-white text-xs font-medium hover:bg-[#2F7565]"
            >
              <Plus className="w-4 h-4" />
              Create Operational Incident
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#EDF4EC] border border-[#DCE5DC] text-xs text-[#52645C]">
              <Lock className="w-3.5 h-3.5" /> Read-only ({orgRole})
            </span>
          )
        }
      />

      {showCreate && canManage && (
        <Card className="p-5 space-y-4">
          <h2 className="text-sm font-bold text-[#344B45]">Promote Verified / Candidate Event to Operational Incident</h2>
          <form onSubmit={handleCreateIncident} className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="md:col-span-2">
              <label className="block text-[11px] text-[#52645C] mb-1">Source Detection Record (AI telemetry stays unmodified)</label>
              <select
                value={sourceSelection}
                onChange={(e) => handleSelectCandidate(e.target.value)}
                required
                className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] bg-[#F5F8F2] text-[#344B45]"
              >
                <option value="">Select conflict or road defect...</option>
                {candidateOptions.map((o) => (
                  <option key={o.key} value={o.key}>
                    [{o.table}] {o.title}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-[#52645C] mb-1">Incident Title</label>
              <input
                type="text"
                required
                value={titleInput}
                onChange={(e) => setTitleInput(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] bg-[#FFFFFF] text-[#344B45]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#52645C] mb-1">Operational Priority (Human-Configured)</label>
              <select
                value={priorityInput}
                onChange={(e) => setPriorityInput(e.target.value as IncidentPriority)}
                className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] bg-[#FFFFFF] text-[#344B45]"
              >
                <option value="LOW">LOW</option>
                <option value="MEDIUM">MEDIUM</option>
                <option value="HIGH">HIGH</option>
                <option value="CRITICAL">CRITICAL</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-[#52645C] mb-1">Assigned Department</label>
              <input
                type="text"
                value={deptInput}
                onChange={(e) => setDeptInput(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] bg-[#FFFFFF] text-[#344B45]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#52645C] mb-1">Assign Reviewer / Officer</label>
              <select
                value={assigneeUid}
                onChange={(e) => setAssigneeUid(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] bg-[#FFFFFF] text-[#344B45]"
              >
                <option value="">Unassigned (queue in NEW)</option>
                {members.map((m) => (
                  <option key={m.uid} value={m.uid}>
                    {m.displayName} ({m.orgRole})
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="block text-[11px] text-[#52645C] mb-1">Operational Description &amp; Review Notes</label>
              <textarea
                rows={2}
                required
                value={descInput}
                onChange={(e) => setDescInput(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] bg-[#FFFFFF] text-[#344B45]"
              />
            </div>
            <div className="md:col-span-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreate(false)}
                className="px-4 py-1.5 rounded-full border border-[#DCE5DC] text-[#52645C]"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-1.5 rounded-full bg-[#398B78] text-white font-medium">
                Create Incident
              </button>
            </div>
          </form>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Incidents Queue */}
        <div className="lg:col-span-5">
          <Card className="p-4 space-y-3">
            <div className="flex flex-wrap gap-2">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="flex-1 px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] bg-[#F5F8F2] text-xs text-[#344B45]"
              >
                <option value="ALL">All Statuses</option>
                {ALL_STATUSES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
              <select
                value={priorityFilter}
                onChange={(e) => setPriorityFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] bg-[#F5F8F2] text-xs text-[#344B45]"
              >
                <option value="ALL">All Priorities</option>
                <option value="CRITICAL">CRITICAL</option>
                <option value="HIGH">HIGH</option>
                <option value="MEDIUM">MEDIUM</option>
                <option value="LOW">LOW</option>
              </select>
            </div>

            {incidents.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#52645C] border border-dashed border-[#DCE5DC] rounded-xl">
                No operational incidents created yet. Promote a detected event above to initiate formal authority review.
              </div>
            ) : (
              <div className="space-y-2 max-h-[640px] overflow-y-auto pr-1">
                {incidents.map((inc) => (
                  <button
                    key={inc.id}
                    type="button"
                    onClick={() => setSelectedId(inc.id)}
                    className={`w-full text-left p-3 rounded-xl border transition-colors space-y-1 ${
                      selectedId === inc.id
                        ? 'bg-[#EDF4EC] border-[#344B45]'
                        : 'bg-[#FFFFFF] border-[#DCE5DC] hover:border-[#398B78]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${statusStyle(inc.status)}`}>
                        {inc.status}
                      </span>
                      <span className="text-[10px] font-mono text-[#52645C]">{inc.priority}</span>
                    </div>
                    <p className="text-xs font-bold text-[#344B45] truncate">{inc.title}</p>
                    <p className="text-[11px] text-[#52645C] truncate">
                      ID: {inc.id} · Source: {inc.sourceEventId}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </Card>
        </div>

        {/* Right: Complete Incident Details & Workflow Panel */}
        <div className="lg:col-span-7">
          {!curIncident ? (
            <Card className="p-10 text-center text-xs text-[#52645C]">
              Select an incident from the left queue to inspect evidence, verification status, tracks, and lifecycle history.
            </Card>
          ) : (
            <Card className="p-5 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#DCE5DC] pb-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${statusStyle(curIncident.status)}`}>
                      {curIncident.status}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#F5F8F2] border border-[#DCE5DC] text-[11px] font-mono text-[#344B45]">
                      Priority: {curIncident.priority}
                    </span>
                    <span className="text-[11px] font-mono text-[#52645C]">{curIncident.id}</span>
                  </div>
                  <h2 className="text-lg font-bold text-[#344B45] mt-2">{curIncident.title}</h2>
                  <p className="text-xs text-[#52645C] mt-1">{curIncident.description}</p>
                </div>
                {curIncident.videoId && (
                  <button
                    type="button"
                    onClick={() =>
                      navigate(`/video-analysis?videoId=${curIncident.videoId}&t=${Math.floor(curIncident.timestampSec || 0)}`)
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#F5F8F2] border border-[#DCE5DC] text-xs font-medium text-[#398B78] hover:border-[#398B78]"
                  >
                    Open Video Evidence <ExternalLink className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {/* Metadata & Evidence Comparison: AI Confidence strictly distinct from Human Verification */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded-xl bg-[#F5F8F2] border border-[#DCE5DC] space-y-1">
                  <p className="font-semibold text-[#344B45] flex items-center gap-1.5">
                    <ShieldAlert className="w-3.5 h-3.5 text-[#F28C38]" /> Source AI Detection
                  </p>
                  <p className="text-[#52645C]">Source Record: <span className="font-mono text-[#344B45]">{curIncident.sourceEventId}</span></p>
                  <p className="text-[#52645C]">
                    AI Model Confidence:{' '}
                    <span className="font-mono text-[#344B45]">
                      {curIncident.aiConfidence !== null ? `${Math.round(curIncident.aiConfidence * 100)}%` : 'N/A'}
                    </span>
                  </p>
                  <p className="text-[#52645C]">Track IDs: <span className="font-mono text-[#344B45]">{curIncident.trackIds.join(', ') || 'None'}</span></p>
                </div>

                <div className="p-3 rounded-xl bg-[#F5F8F2] border border-[#DCE5DC] space-y-1">
                  <p className="font-semibold text-[#344B45] flex items-center gap-1.5">
                    <UserCheck className="w-3.5 h-3.5 text-[#398B78]" /> Human Review &amp; Location
                  </p>
                  <p className="text-[#52645C]">
                    Reviewed By: <span className="text-[#344B45]">{curIncident.reviewedByName || 'Pending reviewer'}</span>
                  </p>
                  <p className="text-[#52645C]">
                    Video: <span className="text-[#344B45]">{linkedVid?.title || curIncident.videoId || 'N/A'}</span>
                  </p>
                  <p className="text-[#52645C]">
                    Coordinates:{' '}
                    <span className="font-mono text-[#344B45]">
                      {curIncident.locationAvailable &&
                      typeof curIncident.latitude === 'number' &&
                      typeof curIncident.longitude === 'number'
                        ? `${curIncident.latitude.toFixed(5)}, ${curIncident.longitude.toFixed(5)}${linkedLoc ? ` (${linkedLoc.name})` : ''}`
                        : 'LOCATION NOT AVAILABLE'}
                    </span>
                  </p>
                </div>
              </div>

              {curIncident.evidenceUrls.length > 0 && (
                <div className="space-y-2">
                  <p className="text-xs font-semibold text-[#344B45]">Attached Evidence Frames</p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {curIncident.evidenceUrls.map((url, idx) => (
                      <img
                        key={idx}
                        src={withMediaToken(url)}
                        alt={`Incident evidence ${idx + 1}`}
                        className="w-full h-28 object-cover rounded-lg border border-[#DCE5DC]"
                      />
                    ))}
                  </div>
                </div>
              )}

              {/* Controlled Lifecycle Transitions */}
              {canManage && (
                <div className="p-4 rounded-xl bg-[#F5F8F2] border border-[#DCE5DC] space-y-3 text-xs">
                  <p className="font-bold text-[#344B45] flex items-center gap-1.5">
                    <ClipboardList className="w-4 h-4 text-[#398B78]" /> Verification, Assignment &amp; Resolution Controls
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-[#52645C] mb-1">Department</label>
                      <input
                        type="text"
                        value={assignDepartment}
                        onChange={(e) => setAssignDepartment(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] bg-[#FFFFFF]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#52645C] mb-1">Assigned Officer / Reviewer</label>
                      <select
                        value={assignMemberUid}
                        onChange={(e) => setAssignMemberUid(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] bg-[#FFFFFF]"
                      >
                        <option value="">Unassigned</option>
                        {members.map((m) => (
                          <option key={m.uid} value={m.uid}>
                            {m.displayName} ({m.orgRole})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-[#52645C] mb-1">Reviewer Notes</label>
                      <input
                        type="text"
                        value={transitionNotes}
                        onChange={(e) => setTransitionNotes(e.target.value)}
                        placeholder="Document human verification findings..."
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] bg-[#FFFFFF]"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-[#52645C] mb-1">Resolution / Closure Notes (Mandatory to Resolve/Close)</label>
                      <input
                        type="text"
                        value={resolutionNotes}
                        onChange={(e) => setResolutionNotes(e.target.value)}
                        placeholder="Record corrective actions taken..."
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] bg-[#FFFFFF]"
                      />
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void handleTransition()}
                      className="px-3 py-1.5 rounded-full bg-[#FFFFFF] border border-[#DCE5DC] text-[#344B45] font-medium hover:border-[#398B78]"
                    >
                      Save Notes / Assignment
                    </button>
                    {allowedNext.map((nextSt) => (
                      <button
                        key={nextSt}
                        type="button"
                        onClick={() => void handleTransition(nextSt)}
                        className={`px-3 py-1.5 rounded-full text-xs font-medium ${
                          nextSt === 'REJECTED' || nextSt === 'FALSE POSITIVE'
                            ? 'bg-[#FFFFFF] border border-[#D97868]/40 text-[#991B1B]'
                            : 'bg-[#344B45] text-white hover:bg-[#2F7565]'
                        }`}
                      >
                        → {nextSt}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Immutable History */}
              <div className="space-y-2">
                <p className="text-xs font-bold text-[#344B45] flex items-center gap-1.5">
                  <History className="w-4 h-4 text-[#398B78]" /> Incident Lifecycle &amp; Review History
                </p>
                <div className="space-y-1.5 max-h-60 overflow-y-auto pr-1">
                  {(selectedDetail?.history || []).map((h) => (
                    <div key={h.id} className="p-2.5 rounded-lg bg-[#FFFFFF] border border-[#DCE5DC] text-xs flex items-start justify-between gap-2">
                      <div>
                        <p className="font-medium text-[#344B45]">
                          {h.fromStatus ? `${h.fromStatus} → ` : ''}
                          <span className="font-mono text-[#0E7490]">{h.toStatus}</span>
                        </p>
                        {h.notes && <p className="text-[11px] text-[#52645C] mt-0.5">{h.notes}</p>}
                        <p className="text-[10px] text-[#52645C] mt-0.5">
                          {h.actorName} ({h.actorRole})
                        </p>
                      </div>
                      <span className="text-[10px] font-mono text-[#52645C] shrink-0">
                        {new Date(h.createdAt).toLocaleString()}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
