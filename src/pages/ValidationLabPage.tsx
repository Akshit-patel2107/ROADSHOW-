import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardCheck,
  Download,
  FilePlus2,
  HelpCircle,
  Info,
  Trash2,
  XCircle,
} from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import {
  computeValidationMetrics,
  exportValidationReportCsv,
} from '../engine/validationLab';
import { canPerformAction } from '../engine/validation';
import { Button, Card, Chip } from '../components/ui';
import type {
  ConflictType,
  DetectedObjectClass,
  LightingConditionTag,
} from '../types/roadshadow';

const CONFLICT_TYPE_OPTIONS: ConflictType[] = [
  'Pedestrian versus vehicle',
  'Motorcycle versus turning car',
  'Crossing conflict',
  'Unsafe merging',
  'Sudden braking',
  'Wrong-direction movement',
  'Vehicle intersection conflict',
  'Other potential conflict',
];

export const ValidationLabPage: React.FC = () => {
  const {
    currentUser,
    selectedProjectId,
    videos,
    conflictEvents,
    missedEvents,
    reviewConflictEvent,
    addMissedEvent,
    deleteMissedEvent,
    pushToast,
  } = useRoadshadow();

  const canModify = currentUser
    ? canPerformAction(currentUser.role, 'review_events')
    : false;

  const [selectedVideoId, setSelectedVideoId] = useState<string>('all');
  const [roadUserFilter, setRoadUserFilter] = useState<string>('all');

  // Missed Event (False Negative) Logger Form
  const [fnVideoId, setFnVideoId] = useState<string>('');
  const [fnTimestamp, setFnTimestamp] = useState<string>('12.5');
  const [fnRoadUser, setFnRoadUser] = useState<DetectedObjectClass>('person');
  const [fnConflictType, setFnConflictType] = useState<ConflictType>(
    'Pedestrian versus vehicle'
  );
  const [fnLighting, setFnLighting] = useState<LightingConditionTag>('daylight');
  const [fnDescription, setFnDescription] = useState<string>('');

  const scopedVideos = useMemo(
    () =>
      selectedProjectId === 'ALL'
        ? videos
        : videos.filter((v) => v.projectId === selectedProjectId),
    [videos, selectedProjectId]
  );

  const effectiveFnVideo =
    scopedVideos.find((v) => v.id === fnVideoId) || scopedVideos[0];

  const allTracks = useMemo(
    () =>
      scopedVideos
        .filter((v) => selectedVideoId === 'all' || v.id === selectedVideoId)
        .flatMap((v) => v.tracks || []),
    [scopedVideos, selectedVideoId]
  );

  const summary = useMemo(
    () =>
      computeValidationMetrics(conflictEvents, missedEvents, allTracks, videos, {
        projectId: selectedProjectId === 'ALL' ? undefined : selectedProjectId,
        videoId: selectedVideoId,
        roadUser: roadUserFilter,
      }),
    [conflictEvents, missedEvents, allTracks, videos, selectedProjectId, selectedVideoId, roadUserFilter]
  );

  const scopedEvents = useMemo(
    () =>
      conflictEvents.filter((ev) => {
        if (selectedProjectId !== 'ALL' && ev.projectId !== selectedProjectId) return false;
        if (selectedVideoId !== 'all' && ev.videoId !== selectedVideoId) return false;
        if (
          roadUserFilter !== 'all' &&
          !ev.roadUsers.includes(roadUserFilter as DetectedObjectClass)
        ) {
          return false;
        }
        return true;
      }),
    [conflictEvents, selectedProjectId, selectedVideoId, roadUserFilter]
  );

  const scopedMissed = useMemo(
    () =>
      missedEvents.filter((m) => {
        if (selectedProjectId !== 'ALL' && m.projectId !== selectedProjectId) return false;
        if (selectedVideoId !== 'all' && m.videoId !== selectedVideoId) return false;
        return true;
      }),
    [missedEvents, selectedProjectId, selectedVideoId]
  );

  const handleLogMissedEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canModify || !effectiveFnVideo) {
      pushToast({
        type: 'error',
        title: 'Cannot Log Missed Event',
        description: 'Select an uploaded project video and use an Analyst/Admin account.',
      });
      return;
    }
    const ts = Number(fnTimestamp);
    if (!Number.isFinite(ts) || ts < 0) return;

    await addMissedEvent({
      projectId: effectiveFnVideo.projectId,
      videoId: effectiveFnVideo.id,
      locationId: effectiveFnVideo.locationId,
      timestampSec: ts,
      roadUsers: [fnRoadUser, 'car'],
      conflictType: fnConflictType,
      lightingCondition: fnLighting,
      description: fnDescription.trim() || `Human-logged missed ${fnConflictType} interaction`,
    });
    setFnDescription('');
  };

  const handleDownloadCsv = () => {
    const csv = exportValidationReportCsv(summary, scopedEvents, scopedMissed);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `roadshow_3_validation_report_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadJson = () => {
    const payload = {
      generatedAt: new Date().toISOString(),
      methodology: summary.methodologyNote,
      metrics: summary,
      reviewedCandidates: scopedEvents,
      missedEvents: scopedMissed,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `roadshow_3_validation_report_${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#398B78]">
            ROADSHOW 3.0 · Validation Lab
          </p>
          <h1 className="text-2xl font-bold text-[#344B45] mt-1">
            AI vs Human Ground-Truth Evaluation Workbench
          </h1>
          <p className="text-sm text-[#52645C] mt-1 max-w-3xl">
            Every Precision, Recall, F1, and False-Positive metric is derived strictly from
            human-reviewed detections (TP / FP) and logged missed events (FN). Unlabelled
            samples are never presented as accuracy.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedVideoId}
            onChange={(e) => setSelectedVideoId(e.target.value)}
            className="text-xs font-medium bg-white border border-[#DCEBDD] rounded-lg px-3 py-2 text-[#344B45]"
          >
            <option value="all">All Project Videos ({scopedVideos.length})</option>
            {scopedVideos.map((v) => (
              <option key={v.id} value={v.id}>
                {v.title}
              </option>
            ))}
          </select>
          <select
            value={roadUserFilter}
            onChange={(e) => setRoadUserFilter(e.target.value)}
            className="text-xs font-medium bg-white border border-[#DCEBDD] rounded-lg px-3 py-2 text-[#344B45]"
          >
            <option value="all">All Road-User Classes</option>
            <option value="person">Pedestrians</option>
            <option value="motorcycle">Motorcycles</option>
            <option value="car">Cars</option>
            <option value="bus">Buses</option>
            <option value="truck">Trucks</option>
            <option value="bicycle">Bicycles</option>
            <option value="auto_rickshaw">Auto-Rickshaws</option>
          </select>
          <Button
            size="sm"
            variant="secondary"
            leftIcon={<Download className="w-3.5 h-3.5" />}
            onClick={handleDownloadCsv}
          >
            Export CSV
          </Button>
          <Button
            size="sm"
            variant="secondary"
            leftIcon={<Download className="w-3.5 h-3.5" />}
            onClick={handleDownloadJson}
          >
            Export JSON
          </Button>
        </div>
      </div>

      {/* Methodology & Sample Size Banner */}
      <div className="rounded-xl border border-[#B9D9CC] bg-[#EDF4EC] px-4 py-3 flex items-start gap-3 text-xs text-[#344B45]">
        <Info className="w-4 h-4 text-[#398B78] mt-0.5 shrink-0" />
        <div>
          <span className="font-semibold">Evaluation Methodology: </span>
          {summary.methodologyNote}
        </div>
      </div>

      {/* Strict Ground-Truth Metrics Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
        <Card className="p-4 border-[#DCEBDD] bg-white">
          <p className="text-xs text-[#52645C]">Precision (TP / (TP+FP))</p>
          <p className="text-2xl font-bold text-[#344B45] mt-2 font-mono">
            {summary.precisionPct !== null ? `${summary.precisionPct}%` : 'Insufficient GT'}
          </p>
          <p className="text-[11px] text-[#52645C] mt-1">
            N = {summary.confirmedRelevantTp + summary.falsePositivesFp} reviewed (TP=
            {summary.confirmedRelevantTp}, FP={summary.falsePositivesFp})
          </p>
        </Card>

        <Card className="p-4 border-[#DCEBDD] bg-white">
          <p className="text-xs text-[#52645C]">Recall (TP / (TP+FN))</p>
          <p className="text-2xl font-bold text-[#344B45] mt-2 font-mono">
            {summary.recallPct !== null ? `${summary.recallPct}%` : 'Insufficient GT'}
          </p>
          <p className="text-[11px] text-[#52645C] mt-1">
            N = {summary.confirmedRelevantTp + summary.missedEventsFn} positive (FN=
            {summary.missedEventsFn})
          </p>
        </Card>

        <Card className="p-4 border-[#DCEBDD] bg-white">
          <p className="text-xs text-[#52645C]">F1 Score</p>
          <p className="text-2xl font-bold text-[#398B78] mt-2 font-mono">
            {summary.f1Pct !== null ? `${summary.f1Pct}%` : 'Insufficient GT'}
          </p>
          <p className="text-[11px] text-[#52645C] mt-1">
            Dataset size: {summary.labelledDatasetSize} samples
          </p>
        </Card>

        <Card className="p-4 border-[#DCEBDD] bg-white">
          <p className="text-xs text-[#52645C]">False-Positive Rate</p>
          <p className="text-2xl font-bold text-[#C65346] mt-2 font-mono">
            {summary.falsePositiveRatePct !== null
              ? `${summary.falsePositiveRatePct}%`
              : 'Insufficient GT'}
          </p>
          <p className="text-[11px] text-[#52645C] mt-1">
            FP / (TP + FP) over reviewed alerts
          </p>
        </Card>

        <Card className="p-4 border-[#DCEBDD] bg-white">
          <p className="text-xs text-[#52645C]">Track Continuity</p>
          <p className="text-2xl font-bold text-[#344B45] mt-2 font-mono">
            {summary.meanTrackingContinuityPct !== null
              ? `${summary.meanTrackingContinuityPct}%`
              : 'N/A'}
          </p>
          <p className="text-[11px] text-[#52645C] mt-1">
            Across {allTracks.length} stored ByteTrack paths
          </p>
        </Card>

        <Card className="p-4 border-[#DCEBDD] bg-white">
          <p className="text-xs text-[#52645C]">Awaiting Human Label</p>
          <p className="text-2xl font-bold text-[#E9B94D] mt-2 font-mono">
            {summary.pendingReviewCount}
          </p>
          <p className="text-[11px] text-[#52645C] mt-1">
            + {summary.uncertainCount} marked Uncertain
          </p>
        </Card>
      </div>

      {/* Breakdowns by Road-User Class and Lighting Condition */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Card className="p-5 border-[#DCEBDD] bg-white">
          <h2 className="text-sm font-semibold text-[#344B45] mb-3">
            Evaluation by Road-User Class (With Sample Size)
          </h2>
          {summary.byClass.length === 0 ? (
            <p className="text-xs text-[#52645C] py-4">
              Review candidate events below to populate class-wise evaluation metrics.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#DCEBDD] text-[#52645C]">
                    <th className="py-2">Class</th>
                    <th className="py-2 font-mono">Samples (N)</th>
                    <th className="py-2 font-mono">TP / FP / FN</th>
                    <th className="py-2 font-mono">Precision</th>
                    <th className="py-2 font-mono">Recall</th>
                    <th className="py-2 font-mono">F1</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDF4EC]">
                  {summary.byClass.map((row) => (
                    <tr key={row.key}>
                      <td className="py-2 font-semibold capitalize text-[#344B45]">
                        {row.label}
                      </td>
                      <td className="py-2 font-mono">{row.sampleCount}</td>
                      <td className="py-2 font-mono">
                        {row.tp} / {row.fp} / {row.fn}
                      </td>
                      <td className="py-2 font-mono">
                        {row.precisionPct !== null ? `${row.precisionPct}%` : '—'}
                      </td>
                      <td className="py-2 font-mono">
                        {row.recallPct !== null ? `${row.recallPct}%` : '—'}
                      </td>
                      <td className="py-2 font-mono font-semibold text-[#398B78]">
                        {row.f1Pct !== null ? `${row.f1Pct}%` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        <Card className="p-5 border-[#DCEBDD] bg-white">
          <h2 className="text-sm font-semibold text-[#344B45] mb-3">
            Evaluation by Lighting & Visibility Condition
          </h2>
          {summary.byLighting.length === 0 ? (
            <p className="text-xs text-[#52645C] py-4">
              Review candidate events or log missed events with lighting tags to compare day/night/rain performance.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#DCEBDD] text-[#52645C]">
                    <th className="py-2">Condition</th>
                    <th className="py-2 font-mono">Samples (N)</th>
                    <th className="py-2 font-mono">TP / FP / FN</th>
                    <th className="py-2 font-mono">Precision</th>
                    <th className="py-2 font-mono">F1</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EDF4EC]">
                  {summary.byLighting.map((row) => (
                    <tr key={row.key}>
                      <td className="py-2 font-semibold text-[#344B45]">{row.label}</td>
                      <td className="py-2 font-mono">{row.sampleCount}</td>
                      <td className="py-2 font-mono">
                        {row.tp} / {row.fp} / {row.fn}
                      </td>
                      <td className="py-2 font-mono">
                        {row.precisionPct !== null ? `${row.precisionPct}%` : '—'}
                      </td>
                      <td className="py-2 font-mono font-semibold text-[#398B78]">
                        {row.f1Pct !== null ? `${row.f1Pct}%` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>

      {/* Candidate Review Queue + Missed Event Logger */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        <Card className="xl:col-span-8 p-5 border-[#DCEBDD] bg-white">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-sm font-semibold text-[#344B45] flex items-center gap-2">
              <ClipboardCheck className="w-4 h-4 text-[#398B78]" />
              Human-in-the-Loop Event Review Queue ({scopedEvents.length})
            </h2>
            <Link to="/3d-conflicts" className="text-xs font-semibold text-[#398B78] hover:underline">
              Open Synchronised 3D Review →
            </Link>
          </div>
          <div className="overflow-x-auto max-h-[380px]">
            <table className="w-full text-left text-xs">
              <thead className="sticky top-0 bg-white">
                <tr className="border-b border-[#DCEBDD] text-[#52645C]">
                  <th className="py-2 pr-2">Event</th>
                  <th className="py-2 pr-2">Time</th>
                  <th className="py-2 pr-2">Road Users</th>
                  <th className="py-2 pr-2">Status</th>
                  <th className="py-2 text-right">Label Ground Truth</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDF4EC]">
                {scopedEvents.map((ev) => (
                  <tr key={ev.id} className="hover:bg-[#F5F8F2]">
                    <td className="py-2 pr-2">
                      <div className="font-semibold text-[#344B45]">{ev.conflictType}</div>
                      <div className="text-[11px] text-[#52645C] truncate max-w-[230px]">
                        {ev.evidenceSummary}
                      </div>
                    </td>
                    <td className="py-2 pr-2 font-mono">{ev.timestampSec.toFixed(1)}s</td>
                    <td className="py-2 pr-2">{ev.roadUsers.join(', ')}</td>
                    <td className="py-2 pr-2">
                      <Chip
                        tone={
                          ev.validationStatus === 'Verified'
                            ? 'low'
                            : ev.validationStatus === 'False positive'
                            ? 'critical'
                            : 'medium'
                        }
                      >
                        {ev.validationStatus}
                      </Chip>
                    </td>
                    <td className="py-2 text-right">
                      {canModify ? (
                        <div className="inline-flex gap-1">
                          <button
                            type="button"
                            onClick={() =>
                              void reviewConflictEvent(ev.id, {
                                validationStatus: 'Verified',
                                conflictType: ev.conflictType,
                              })
                            }
                            title="Confirm Relevant Event (TP)"
                            className="p-1.5 rounded bg-[#EDF4EC] text-[#398B78] hover:bg-[#398B78] hover:text-white"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void reviewConflictEvent(ev.id, {
                                validationStatus: 'Uncertain',
                                conflictType: ev.conflictType,
                              })
                            }
                            title="Mark Uncertain"
                            className="p-1.5 rounded bg-[#FDF6E3] text-[#B87D20] hover:bg-[#E9B94D] hover:text-white"
                          >
                            <HelpCircle className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void reviewConflictEvent(ev.id, {
                                validationStatus: 'False positive',
                                conflictType: ev.conflictType,
                              })
                            }
                            title="Mark False Positive (FP)"
                            className="p-1.5 rounded bg-[#FDECEB] text-[#C65346] hover:bg-[#C65346] hover:text-white"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <span className="text-[#52645C]">Read-only</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        {/* Log Missed Event (FN) */}
        <Card className="xl:col-span-4 p-5 border-[#DCEBDD] bg-white space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#344B45] flex items-center gap-2">
              <FilePlus2 className="w-4 h-4 text-[#C65346]" />
              Record Missed Event (FN)
            </h2>
            <Chip tone="critical">{scopedMissed.length} logged</Chip>
          </div>

          <form onSubmit={(e) => void handleLogMissedEvent(e)} className="space-y-2.5 text-xs">
            <div>
              <label className="block text-[11px] text-[#52645C] mb-1">Video</label>
              <select
                value={effectiveFnVideo?.id || ''}
                onChange={(e) => setFnVideoId(e.target.value)}
                className="w-full border border-[#DCEBDD] rounded-lg px-2.5 py-1.5 bg-[#F5F8F2]"
              >
                {scopedVideos.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.title}
                  </option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-[#52645C] mb-1">Timestamp (s)</label>
                <input
                  type="number"
                  step="0.1"
                  min="0"
                  value={fnTimestamp}
                  onChange={(e) => setFnTimestamp(e.target.value)}
                  className="w-full border border-[#DCEBDD] rounded-lg px-2.5 py-1.5 bg-[#F5F8F2]"
                />
              </div>
              <div>
                <label className="block text-[11px] text-[#52645C] mb-1">Road User</label>
                <select
                  value={fnRoadUser}
                  onChange={(e) => setFnRoadUser(e.target.value as DetectedObjectClass)}
                  className="w-full border border-[#DCEBDD] rounded-lg px-2.5 py-1.5 bg-[#F5F8F2]"
                >
                  <option value="person">Pedestrian</option>
                  <option value="motorcycle">Motorcycle</option>
                  <option value="scooter">Scooter</option>
                  <option value="bicycle">Bicycle</option>
                  <option value="auto_rickshaw">Auto-Rickshaw</option>
                  <option value="car">Car</option>
                  <option value="bus">Bus</option>
                  <option value="truck">Truck</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[11px] text-[#52645C] mb-1">Conflict Type</label>
                <select
                  value={fnConflictType}
                  onChange={(e) => setFnConflictType(e.target.value as ConflictType)}
                  className="w-full border border-[#DCEBDD] rounded-lg px-2.5 py-1.5 bg-[#F5F8F2]"
                >
                  {CONFLICT_TYPE_OPTIONS.map((opt) => (
                    <option key={opt} value={opt}>
                      {opt}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-[#52645C] mb-1">Lighting</label>
                <select
                  value={fnLighting}
                  onChange={(e) => setFnLighting(e.target.value as LightingConditionTag)}
                  className="w-full border border-[#DCEBDD] rounded-lg px-2.5 py-1.5 bg-[#F5F8F2]"
                >
                  <option value="daylight">Daylight</option>
                  <option value="dusk_low_light">Dusk / Low Light</option>
                  <option value="night">Night</option>
                  <option value="rain_wet">Rain / Wet</option>
                  <option value="fog_haze">Fog / Haze</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-[#52645C] mb-1">Description</label>
              <input
                type="text"
                value={fnDescription}
                onChange={(e) => setFnDescription(e.target.value)}
                placeholder="e.g., Pedestrian stepped off curb unnoticed at 12.5s"
                className="w-full border border-[#DCEBDD] rounded-lg px-2.5 py-1.5 bg-[#F5F8F2]"
              />
            </div>
            <Button
              type="submit"
              size="sm"
              variant="primary"
              className="w-full"
              disabled={!canModify || !effectiveFnVideo}
              leftIcon={<AlertCircle className="w-3.5 h-3.5" />}
            >
              Add Missed Event Ground Truth
            </Button>
          </form>

          {scopedMissed.length > 0 && (
            <div className="border-t border-[#EDF4EC] pt-3 space-y-1.5 max-h-40 overflow-y-auto">
              {scopedMissed.map((m) => (
                <div
                  key={m.id}
                  className="flex items-center justify-between text-[11px] bg-[#F5F8F2] border border-[#DCEBDD] rounded px-2.5 py-1.5"
                >
                  <div>
                    <span className="font-semibold text-[#344B45]">{m.conflictType}</span>{' '}
                    <span className="font-mono text-[#52645C]">@ {m.timestampSec.toFixed(1)}s</span>
                    <div className="text-[10px] text-[#52645C] truncate max-w-[200px]">
                      {m.description}
                    </div>
                  </div>
                  {canModify && (
                    <button
                      type="button"
                      onClick={() => void deleteMissedEvent(m.id)}
                      className="text-[#C65346] hover:opacity-80"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
};
