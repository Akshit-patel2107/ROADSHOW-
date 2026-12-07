import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Camera,
  CheckCircle2,
  ClipboardCheck,
  Hammer,
  Image as ImageIcon,
  Lock,
  MapPin,
  Plus,
  Wrench,
} from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import {
  canPerformOrgAction,
  INSPECTION_TRANSITIONS,
  resolveEffectiveOrgRole,
} from '../engine/validation';
import { roadshadowFetch, withMediaToken } from '../lib/apiClient';
import { Card, PageHeader } from '../components/ui';
import type {
  IncidentPriority,
  InspectionEvidenceStage,
  InspectionFindingRecord,
  InspectionTaskRecord,
  InspectionTaskStatus,
  OrgMembershipRecord,
  RoadDefectRecord,
} from '../types/roadshadow';

function taskBadge(status: InspectionTaskStatus): string {
  if (status === 'CLOSED' || status === 'RESOLVED') {
    return 'bg-[#398B78]/15 text-[#166534] border-[#398B78]/40';
  }
  if (status === 'REPAIR REQUIRED' || status === 'REPAIR IN PROGRESS') {
    return 'bg-[#F28C38]/15 text-[#9A3412] border-[#F28C38]/40';
  }
  if (status === 'CANCELLED' || status === 'REJECTED') {
    return 'bg-[#EDF4EC] text-[#64748B] border-[#DCE5DC]';
  }
  return 'bg-[#E9B94D]/15 text-[#854D0E] border-[#E9B94D]/40';
}

export function InspectionsMaintenancePage({ mode = 'inspections' }: { mode?: 'inspections' | 'maintenance' }) {
  const { currentUser, locations, isDemoMode, pushToast } = useRoadshadow();
  const [searchParams] = useSearchParams();
  const orgRole = resolveEffectiveOrgRole(currentUser?.role || 'VIEWER', currentUser?.orgRole);
  const canAssign = canPerformOrgAction(orgRole, 'assign_tasks');
  const canInspect = canPerformOrgAction(orgRole, 'perform_field_inspection') || canAssign;
  const canCloseRepair = ['SUPER_ADMIN', 'ORGANISATION_ADMIN', 'INCIDENT_REVIEWER'].includes(orgRole);

  const [tasks, setTasks] = useState<InspectionTaskRecord[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(searchParams.get('task'));
  const [detail, setDetail] = useState<{ task: InspectionTaskRecord; findings: InspectionFindingRecord[] } | null>(null);
  const [defects, setDefects] = useState<RoadDefectRecord[]>([]);
  const [members, setMembers] = useState<OrgMembershipRecord[]>([]);
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [showCreate, setShowCreate] = useState(false);

  // Create task state
  const [selectedDefectId, setSelectedDefectId] = useState('');
  const [titleInput, setTitleInput] = useState('');
  const [descInput, setDescInput] = useState('');
  const [priorityInput, setPriorityInput] = useState<IncidentPriority>('HIGH');
  const [teamInput, setTeamInput] = useState('Civil Road Maintenance Unit');
  const [assigneeUid, setAssigneeUid] = useState('');
  const [dueDateInput, setDueDateInput] = useState('');

  // Field inspection finding form
  const [obsCondition, setObsCondition] = useState('');
  const [findingNotes, setFindingNotes] = useState('');
  const [repairRequired, setRepairRequired] = useState(true);
  const [evidenceStage, setEvidenceStage] = useState<InspectionEvidenceStage>('field_inspection');
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [gpsLat, setGpsLat] = useState('');
  const [gpsLng, setGpsLng] = useState('');
  const [resolutionNotes, setResolutionNotes] = useState('');

  const loadAll = useCallback(async () => {
    if (isDemoMode) return;
    try {
      const q = statusFilter !== 'ALL' ? `?status=${encodeURIComponent(statusFilter)}` : '';
      const [tRes, rdRes, orgRes] = await Promise.all([
        roadshadowFetch(`/api/phase6/inspections${q}`),
        roadshadowFetch('/api/road-damage'),
        roadshadowFetch('/api/phase6/orgs/me'),
      ]);
      if (tRes.ok) {
        const d = await tRes.json();
        const rows: InspectionTaskRecord[] = Array.isArray(d.tasks) ? d.tasks : [];
        setTasks(rows);
        if (!selectedId && rows[0]) setSelectedId(rows[0].id);
      }
      if (rdRes.ok) {
        const d = await rdRes.json();
        setDefects(Array.isArray(d.defects) ? d.defects : []);
      }
      if (orgRes.ok) {
        const d = await orgRes.json();
        setMembers(Array.isArray(d.members) ? d.members : []);
      }
    } catch {
      // ignore initial error
    }
  }, [isDemoMode, statusFilter, selectedId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const loadTaskDetail = useCallback(
    async (taskId: string) => {
      if (isDemoMode) return;
      const resp = await roadshadowFetch(`/api/phase6/inspections/${taskId}`);
      if (resp.ok) {
        const d = await resp.json();
        setDetail(d);
        setResolutionNotes(d.task.resolutionNotes || '');
      }
    },
    [isDemoMode]
  );

  useEffect(() => {
    if (selectedId) void loadTaskDetail(selectedId);
    else setDetail(null);
  }, [selectedId, loadTaskDetail]);

  const handleDefectPick = (id: string) => {
    setSelectedDefectId(id);
    const d = defects.find((x) => x.id === id);
    if (d) {
      setTitleInput(`Field Inspection: ${d.displayLabel} (${d.defectId})`);
      setDescInput(`${d.severityReason} Observed ${d.observationCount} time(s) at ${d.bestTimestampSec.toFixed(1)}s.`);
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const d = defects.find((x) => x.id === selectedDefectId);
    const member = members.find((m) => m.uid === assigneeUid);
    const resp = await roadshadowFetch('/api/phase6/inspections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        defectIds: d ? [d.id] : [],
        videoId: d?.videoId,
        locationId: d?.locationId || locations[0]?.id,
        title: titleInput,
        description: descInput,
        priority: priorityInput,
        assignedTeam: teamInput,
        assignedToUid: member ? member.uid : null,
        assignedToName: member ? member.displayName : null,
        dueDate: dueDateInput || undefined,
      }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      pushToast({ type: 'error', title: 'Task Creation Failed', description: data.error || 'Request rejected' });
      return;
    }
    pushToast({ type: 'success', title: 'Inspection Task Created', description: `${data.task.id} queued for field review.` });
    setShowCreate(false);
    setSelectedId(data.task.id);
    await loadAll();
    await loadTaskDetail(data.task.id);
  };

  const handleBrowserGps = () => {
    if (!navigator.geolocation) {
      pushToast({ type: 'warning', title: 'GPS Unavailable', description: 'Enter coordinates manually or leave empty to record GPS unavailable.' });
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setGpsLat(pos.coords.latitude.toFixed(6));
        setGpsLng(pos.coords.longitude.toFixed(6));
      },
      () => {
        pushToast({ type: 'warning', title: 'Location Permission Declined', description: 'You may submit field evidence without fabricating GPS.' });
      },
      { timeout: 6000 }
    );
  };

  const handleSubmitFinding = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    const fd = new FormData();
    fd.append('observedCondition', obsCondition);
    fd.append('notes', findingNotes);
    fd.append('repairRequired', String(repairRequired));
    fd.append('stage', evidenceStage);
    if (gpsLat.trim() && gpsLng.trim()) {
      fd.append('gpsLat', gpsLat.trim());
      fd.append('gpsLng', gpsLng.trim());
      fd.append('gpsSource', 'manual_entry');
    }
    if (photoFile) {
      fd.append('photo', photoFile);
    }

    const resp = await roadshadowFetch(`/api/phase6/inspections/${detail.task.id}/findings`, {
      method: 'POST',
      body: fd,
    });
    const data = await resp.json();
    if (!resp.ok) {
      pushToast({ type: 'error', title: 'Finding Rejected', description: data.error || 'Unable to log inspection evidence' });
      return;
    }
    pushToast({
      type: 'success',
      title: 'Field Evidence Saved',
      description: 'Uploaded image requires authorised reviewer verification before closing repair.',
    });
    setObsCondition('');
    setFindingNotes('');
    setPhotoFile(null);
    await loadTaskDetail(detail.task.id);
  };

  const handleTransition = async (nextStatus: InspectionTaskStatus) => {
    if (!detail) return;
    const resp = await roadshadowFetch(`/api/phase6/inspections/${detail.task.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        status: nextStatus,
        resolutionNotes,
        notes: resolutionNotes || `Transitioned to ${nextStatus}`,
      }),
    });
    const data = await resp.json();
    if (!resp.ok) {
      pushToast({ type: 'error', title: 'Status Update Rejected', description: data.error || 'Check transition rules or resolution notes' });
      return;
    }
    setDetail(data);
    pushToast({ type: 'success', title: `Task ${data.task.status}`, description: 'Maintenance audit trail updated.' });
    await loadAll();
  };

  const curTask = detail?.task || null;
  const linkedDefects = useMemo(() => {
    if (!curTask) return [];
    const setIds = new Set(curTask.defectIds);
    return defects.filter((d) => setIds.has(d.id) || setIds.has(d.defectId));
  }, [curTask, defects]);
  const allowedNext = curTask ? INSPECTION_TRANSITIONS[curTask.status] || [] : [];

  return (
    <div className="w-full min-w-0 space-y-6">
      <PageHeader
        title={mode === 'maintenance' ? 'Road Maintenance & Before/After Repair Tracker' : 'Field Inspection Tasks & Maintenance Workflow'}
        description="Traceable civil inspection workflow linking RDD2022 detections, mobile field evidence photos, repair stages, and authorised closure verification."
        actions={
          canAssign ? (
            <button
              type="button"
              onClick={() => setShowCreate((s) => !s)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#344B45] text-white text-xs font-medium hover:bg-[#2F7565]"
            >
              <Plus className="w-4 h-4" />
              Create Inspection Task
            </button>
          ) : (
            <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-[#EDF4EC] border border-[#DCE5DC] text-xs text-[#52645C]">
              <Lock className="w-3.5 h-3.5" /> {orgRole}
            </span>
          )
        }
      />

      {showCreate && canAssign && (
        <Card className="p-5 space-y-3">
          <h2 className="text-sm font-bold text-[#344B45]">Assign New Road Inspection Task</h2>
          <form onSubmit={handleCreateTask} className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="md:col-span-2">
              <label className="block text-[11px] text-[#52645C] mb-1">Link Grouped RDD2022 Defect (Optional)</label>
              <select
                value={selectedDefectId}
                onChange={(e) => handleDefectPick(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] bg-[#F5F8F2]"
              >
                <option value="">General corridor inspection...</option>
                {defects.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.defectId} · {d.displayLabel} ({d.severity}, {Math.round(d.peakConfidence * 100)}%)
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] text-[#52645C] mb-1">Task Title</label>
              <input
                type="text"
                required
                value={titleInput}
                onChange={(e) => setTitleInput(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] bg-[#FFFFFF]"
              />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-[#52645C] mb-1">Priority</label>
                <select
                  value={priorityInput}
                  onChange={(e) => setPriorityInput(e.target.value as IncidentPriority)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#DCE5DC] bg-[#FFFFFF]"
                >
                  <option value="LOW">LOW</option>
                  <option value="MEDIUM">MEDIUM</option>
                  <option value="HIGH">HIGH</option>
                  <option value="CRITICAL">CRITICAL</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#52645C] mb-1">Due Date</label>
                <input
                  type="date"
                  value={dueDateInput}
                  onChange={(e) => setDueDateInput(e.target.value)}
                  className="w-full px-2.5 py-2 rounded-lg border border-[#DCE5DC] bg-[#FFFFFF]"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-[#52645C] mb-1">Assigned Team</label>
              <input
                type="text"
                value={teamInput}
                onChange={(e) => setTeamInput(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] bg-[#FFFFFF]"
              />
            </div>
            <div>
              <label className="block text-[11px] text-[#52645C] mb-1">Assign Inspector</label>
              <select
                value={assigneeUid}
                onChange={(e) => setAssigneeUid(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] bg-[#FFFFFF]"
              >
                <option value="">Unassigned (OPEN)</option>
                {members.map((m) => (
                  <option key={m.uid} value={m.uid}>
                    {m.displayName} ({m.orgRole})
                  </option>
                ))}
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="block text-[11px] text-[#52645C] mb-1">Inspection Instructions</label>
              <textarea
                rows={2}
                required
                value={descInput}
                onChange={(e) => setDescInput(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#DCE5DC] bg-[#FFFFFF]"
              />
            </div>
            <div className="md:col-span-2 flex justify-end gap-2">
              <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-1.5 rounded-full border border-[#DCE5DC] text-[#52645C]">
                Cancel
              </button>
              <button type="submit" className="px-4 py-1.5 rounded-full bg-[#398B78] text-white font-medium">
                Create Task
              </button>
            </div>
          </form>
        </Card>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-4">
          <Card className="p-4 space-y-3">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-full px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] bg-[#F5F8F2] text-xs text-[#344B45]"
            >
              <option value="ALL">All Task Statuses</option>
              {(Object.keys(INSPECTION_TRANSITIONS) as InspectionTaskStatus[]).map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            {tasks.length === 0 ? (
              <div className="p-8 text-center text-xs text-[#52645C] border border-dashed border-[#DCE5DC] rounded-xl">
                No inspection tasks found. Create a task from detected road damage or risk records above.
              </div>
            ) : (
              <div className="space-y-2 max-h-[640px] overflow-y-auto pr-1">
                {tasks.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setSelectedId(t.id)}
                    className={`w-full text-left p-3 rounded-xl border transition-colors space-y-1 ${
                      selectedId === t.id ? 'bg-[#EDF4EC] border-[#344B45]' : 'bg-[#FFFFFF] border-[#DCE5DC] hover:border-[#398B78]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${taskBadge(t.status)}`}>
                        {t.status}
                      </span>
                      <span className="text-[10px] font-mono text-[#52645C]">{t.priority}</span>
                    </div>
                    <p className="text-xs font-bold text-[#344B45] truncate">{t.title}</p>
                    <p className="text-[11px] text-[#52645C] truncate">
                      {t.assignedToName || t.assignedTeam} {t.dueDate ? `· Due ${t.dueDate}` : ''}
                    </p>
                  </button>
                ))}
              </div>
            )}
          </Card>
        </div>

        <div className="lg:col-span-8">
          {!curTask ? (
            <Card className="p-10 text-center text-xs text-[#52645C]">
              Select an inspection task to log field notes, upload before/after repair photographs, and review maintenance history.
            </Card>
          ) : (
            <Card className="p-5 space-y-5">
              <div className="border-b border-[#DCE5DC] pb-4 flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${taskBadge(curTask.status)}`}>
                      {curTask.status}
                    </span>
                    <span className="text-[11px] font-mono text-[#52645C]">{curTask.id}</span>
                    {curTask.dueDate && (
                      <span className="text-[11px] font-mono text-[#9A3412]">Due: {curTask.dueDate}</span>
                    )}
                  </div>
                  <h2 className="text-lg font-bold text-[#344B45] mt-1.5">{curTask.title}</h2>
                  <p className="text-xs text-[#52645C] mt-1">{curTask.description}</p>
                  <p className="text-[11px] text-[#52645C] mt-1.5 flex items-center gap-1">
                    <MapPin className="w-3.5 h-3.5 text-[#398B78]" />
                    {curTask.locationAvailable &&
                    typeof curTask.latitude === 'number' &&
                    typeof curTask.longitude === 'number'
                      ? `${curTask.latitude.toFixed(5)}, ${curTask.longitude.toFixed(5)}`
                      : `LOCATION NOT AVAILABLE (Video ref: ${curTask.videoId || 'Unlinked'})`}
                  </p>
                </div>
              </div>

              {/* 5.4 Before-and-After Evidence Comparison */}
              <div className="space-y-2.5">
                <h3 className="text-xs font-bold text-[#344B45] flex items-center gap-1.5">
                  <ImageIcon className="w-4 h-4 text-[#398B78]" />
                  Before-and-After Maintenance Evidence (AI Detection → Field Inspection → Repair Proof)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="p-2.5 rounded-xl bg-[#F5F8F2] border border-[#DCE5DC] space-y-1.5">
                    <p className="font-semibold text-[#344B45] text-[11px]">1. Original AI Detection</p>
                    {linkedDefects.some((d) => d.evidenceScreenshotUrl) ? (
                      linkedDefects
                        .filter((d) => d.evidenceScreenshotUrl)
                        .map((d) => (
                          <img
                            key={d.id}
                            src={withMediaToken(d.evidenceScreenshotUrl!)}
                            alt={d.defectId}
                            className="w-full h-28 object-cover rounded-lg border border-[#DCE5DC]"
                          />
                        ))
                    ) : (
                      <div className="h-24 flex items-center justify-center text-[11px] text-[#52645C] border border-dashed border-[#DCE5DC] rounded-lg">
                        No linked AI frame
                      </div>
                    )}
                  </div>

                  <div className="p-2.5 rounded-xl bg-[#F5F8F2] border border-[#DCE5DC] space-y-1.5">
                    <p className="font-semibold text-[#344B45] text-[11px]">2. Field Inspection Photos</p>
                    {detail?.findings.flatMap((f) => f.evidencePhotos.filter((p) => p.stage === 'field_inspection')).length ? (
                      detail.findings
                        .flatMap((f) => f.evidencePhotos.filter((p) => p.stage === 'field_inspection'))
                        .map((p, idx) => (
                          <img key={idx} src={withMediaToken(p.url)} alt="Field inspection" className="w-full h-28 object-cover rounded-lg border border-[#DCE5DC]" />
                        ))
                    ) : (
                      <div className="h-24 flex items-center justify-center text-[11px] text-[#52645C] border border-dashed border-[#DCE5DC] rounded-lg">
                        Awaiting field upload
                      </div>
                    )}
                  </div>

                  <div className="p-2.5 rounded-xl bg-[#F5F8F2] border border-[#DCE5DC] space-y-1.5">
                    <p className="font-semibold text-[#344B45] text-[11px]">3. Post-Repair Evidence</p>
                    {detail?.findings.flatMap((f) => f.evidencePhotos.filter((p) => p.stage === 'repair_completion')).length ? (
                      detail.findings
                        .flatMap((f) => f.evidencePhotos.filter((p) => p.stage === 'repair_completion'))
                        .map((p, idx) => (
                          <img key={idx} src={withMediaToken(p.url)} alt="Repair completed" className="w-full h-28 object-cover rounded-lg border border-[#DCE5DC]" />
                        ))
                    ) : (
                      <div className="h-24 flex items-center justify-center text-[11px] text-[#52645C] border border-dashed border-[#DCE5DC] rounded-lg">
                        Awaiting repair photo
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* 5.3 Mobile-Friendly Field Inspection Submission Form */}
              {canInspect && (
                <form onSubmit={handleSubmitFinding} className="p-4 rounded-xl bg-[#F5F8F2] border border-[#DCE5DC] space-y-3 text-xs">
                  <p className="font-bold text-[#344B45] flex items-center gap-1.5">
                    <Camera className="w-4 h-4 text-[#F28C38]" /> Submit Field Inspection Finding &amp; Photo
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-[#52645C] mb-1">Observed Surface Condition</label>
                      <input
                        type="text"
                        required
                        value={obsCondition}
                        onChange={(e) => setObsCondition(e.target.value)}
                        placeholder="e.g., 45cm edge pothole holding gravel"
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] bg-[#FFFFFF]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#52645C] mb-1">Evidence Stage</label>
                      <select
                        value={evidenceStage}
                        onChange={(e) => setEvidenceStage(e.target.value as InspectionEvidenceStage)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] bg-[#FFFFFF]"
                      >
                        <option value="field_inspection">Field Inspection Photo</option>
                        <option value="repair_completion">Post-Repair Completion Photo</option>
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-[#52645C] mb-1">Inspector Notes</label>
                      <textarea
                        rows={2}
                        required
                        value={findingNotes}
                        onChange={(e) => setFindingNotes(e.target.value)}
                        className="w-full px-2.5 py-1.5 rounded-lg border border-[#DCE5DC] bg-[#FFFFFF]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-[#52645C] mb-1">Attach Photo (JPG/PNG/WebP)</label>
                      <input
                        type="file"
                        accept=".jpg,.jpeg,.png,.webp"
                        capture="environment"
                        onChange={(e) => setPhotoFile(e.target.files?.[0] || null)}
                        className="w-full text-[11px]"
                      />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={gpsLat}
                        onChange={(e) => setGpsLat(e.target.value)}
                        placeholder="Lat (optional)"
                        className="w-24 px-2 py-1 rounded border border-[#DCE5DC] bg-[#FFFFFF] font-mono"
                      />
                      <input
                        type="text"
                        value={gpsLng}
                        onChange={(e) => setGpsLng(e.target.value)}
                        placeholder="Lng (optional)"
                        className="w-24 px-2 py-1 rounded border border-[#DCE5DC] bg-[#FFFFFF] font-mono"
                      />
                      <button type="button" onClick={handleBrowserGps} className="px-2 py-1 rounded border border-[#DCE5DC] bg-[#FFFFFF] text-[11px]">
                        Read GPS
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <label className="inline-flex items-center gap-1.5 text-xs text-[#344B45]">
                      <input
                        type="checkbox"
                        checked={repairRequired}
                        onChange={(e) => setRepairRequired(e.target.checked)}
                      />
                      Repair required on corridor
                    </label>
                    <button type="submit" className="px-4 py-1.5 rounded-full bg-[#398B78] text-white font-medium">
                      Log Field Finding
                    </button>
                  </div>
                </form>
              )}

              {/* Lifecycle State Controls */}
              {canInspect && (
                <div className="p-4 rounded-xl border border-[#DCE5DC] bg-[#FFFFFF] space-y-3 text-xs">
                  <p className="font-bold text-[#344B45] flex items-center gap-1.5">
                    <Hammer className="w-4 h-4 text-[#344B45]" /> Lifecycle Status &amp; Closure Approval
                  </p>
                  <input
                    type="text"
                    value={resolutionNotes}
                    onChange={(e) => setResolutionNotes(e.target.value)}
                    placeholder="Mandatory resolution / repair verification or cancellation reason..."
                    className="w-full px-3 py-1.5 rounded-lg border border-[#DCE5DC] bg-[#F5F8F2]"
                  />
                  <div className="flex flex-wrap gap-2">
                    {allowedNext.map((nextSt) => {
                      const blockedClose = nextSt === 'CLOSED' && !canCloseRepair;
                      return (
                        <button
                          key={nextSt}
                          type="button"
                          disabled={blockedClose}
                          title={blockedClose ? 'Requires Reviewer or Admin approval to close' : undefined}
                          onClick={() => void handleTransition(nextSt)}
                          className={`px-3 py-1.5 rounded-full text-xs font-medium disabled:opacity-40 ${
                            nextSt === 'CANCELLED' || nextSt === 'REJECTED'
                              ? 'bg-[#FFFFFF] border border-[#D97868]/40 text-[#991B1B]'
                              : 'bg-[#344B45] text-white hover:bg-[#2F7565]'
                          }`}
                        >
                          → {nextSt}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Findings & Maintenance History Log */}
              <div className="space-y-2">
                <p className="text-xs font-bold text-[#344B45] flex items-center gap-1.5">
                  <Wrench className="w-4 h-4 text-[#398B78]" /> Logged Inspection &amp; Repair Records ({detail?.findings.length || 0})
                </p>
                {(detail?.findings || []).map((f) => (
                  <div key={f.id} className="p-3 rounded-xl bg-[#F5F8F2] border border-[#DCE5DC] text-xs space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#344B45]">
                        {f.inspectorName} · Condition: {f.observedCondition}
                      </span>
                      <span className="font-mono text-[10px] text-[#52645C]">{new Date(f.createdAt).toLocaleString()}</span>
                    </div>
                    <p className="text-[#52645C]">{f.notes}</p>
                    <p className="text-[10px] font-mono text-[#52645C]">
                      Repair Required: {f.repairRequired ? 'YES' : 'NO'} · GPS:{' '}
                      {typeof f.gpsLat === 'number' && typeof f.gpsLng === 'number' ? `${f.gpsLat.toFixed(5)}, ${f.gpsLng.toFixed(5)} (${f.gpsSource})` : 'UNAVAILABLE'}
                    </p>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
