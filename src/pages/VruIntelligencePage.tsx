import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Bike,
  Box,
  Compass,
  Eye,
  Footprints,
  Info,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import { analyzeVruIntelligence } from '../engine/vruIntelligence';
import { Card, Chip, EmptyState } from '../components/ui';

export const VruIntelligencePage: React.FC = () => {
  const { selectedProjectId, videos, conflictEvents, locations } = useRoadshadow();
  const [selectedVideoId, setSelectedVideoId] = useState<string>('all');
  const [vruFilter, setVruFilter] = useState<string>('all');

  const scopedVideos = useMemo(
    () =>
      selectedProjectId === 'ALL'
        ? videos
        : videos.filter((v) => v.projectId === selectedProjectId),
    [videos, selectedProjectId]
  );

  const locationMap = useMemo(
    () => new Map(locations.map((l) => [l.id, l.name])),
    [locations]
  );
  const videoMap = useMemo(() => new Map(videos.map((v) => [v.id, v])), [videos]);

  const summary = useMemo(
    () =>
      analyzeVruIntelligence(conflictEvents, videos, {
        projectId: selectedProjectId === 'ALL' ? undefined : selectedProjectId,
        videoId: selectedVideoId,
        vruClass: vruFilter,
      }),
    [conflictEvents, videos, selectedProjectId, selectedVideoId, vruFilter]
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#398B78]">
            ROADSHOW 3.0 · Vulnerable Road User Intelligence
          </p>
          <h1 className="text-2xl font-bold text-[#344B45] mt-1">
            Pedestrian, Two-Wheeler, Cyclist & Auto-Rickshaw Risk Profile
          </h1>
          <p className="text-sm text-[#52645C] mt-1 max-w-3xl">
            Dedicated conflict, crossing, turning sweep, occlusion, and detection-uncertainty
            analytics computed solely from recorded video detections and tracked conflicts.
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
            value={vruFilter}
            onChange={(e) => setVruFilter(e.target.value)}
            className="text-xs font-medium bg-white border border-[#DCEBDD] rounded-lg px-3 py-2 text-[#344B45]"
          >
            <option value="all">All VRU Classes</option>
            <option value="person">Pedestrians</option>
            <option value="motorcycle">Motorcycles</option>
            <option value="scooter">Scooters</option>
            <option value="bicycle">Bicycles / Cyclists</option>
            <option value="auto_rickshaw">Auto-Rickshaws</option>
          </select>
        </div>
      </div>

      {/* Transparency banner */}
      <div className="rounded-xl border border-[#B9D9CC] bg-[#EDF4EC] px-4 py-3 flex items-start gap-3 text-xs text-[#344B45]">
        <Info className="w-4 h-4 text-[#398B78] mt-0.5 shrink-0" />
        <div>
          <span className="font-semibold">Detector Uncertainty & Occlusion Disclosure: </span>
          {summary.limitationNote}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-6 gap-4">
        <Card className="p-4 border-[#DCEBDD] bg-white">
          <div className="flex items-center justify-between text-xs text-[#52645C]">
            <span>VRU Interactions</span>
            <ShieldAlert className="w-4 h-4 text-[#398B78]" />
          </div>
          <p className="text-2xl font-bold text-[#344B45] mt-2 font-mono">
            {summary.totalVruEvents}
          </p>
          <p className="text-[11px] text-[#52645C] mt-1">
            {summary.highPriorityVruEvents} High / Critical priority
          </p>
        </Card>

        <Card className="p-4 border-[#DCEBDD] bg-white">
          <div className="flex items-center justify-between text-xs text-[#52645C]">
            <span>Pedestrian Crossings</span>
            <Footprints className="w-4 h-4 text-[#398B78]" />
          </div>
          <p className="text-2xl font-bold text-[#344B45] mt-2 font-mono">
            {summary.pedestrianCrossingEvents}
          </p>
          <p className="text-[11px] text-[#52645C] mt-1">Person class or crosswalk events</p>
        </Card>

        <Card className="p-4 border-[#DCEBDD] bg-white">
          <div className="flex items-center justify-between text-xs text-[#52645C]">
            <span>Two-Wheeler Turning</span>
            <Bike className="w-4 h-4 text-[#E9B94D]" />
          </div>
          <p className="text-2xl font-bold text-[#344B45] mt-2 font-mono">
            {summary.twoWheelerTurningConflicts}
          </p>
          <p className="text-[11px] text-[#52645C] mt-1">Motorcycles & scooters vs cars</p>
        </Card>

        <Card className="p-4 border-[#DCEBDD] bg-white">
          <div className="flex items-center justify-between text-xs text-[#52645C]">
            <span>Cyclists / Autos</span>
            <Compass className="w-4 h-4 text-[#398B78]" />
          </div>
          <p className="text-2xl font-bold text-[#344B45] mt-2 font-mono">
            {summary.cyclistInteractions} / {summary.autoRickshawInteractions}
          </p>
          <p className="text-[11px] text-[#52645C] mt-1">Bicycle / Auto-rickshaw events</p>
        </Card>

        <Card className="p-4 border-[#DCEBDD] bg-white">
          <div className="flex items-center justify-between text-xs text-[#52645C]">
            <span>Track Continuity</span>
            <UserCheck className="w-4 h-4 text-[#398B78]" />
          </div>
          <p className="text-2xl font-bold text-[#344B45] mt-2 font-mono">
            {summary.meanTrackingContinuityPct !== null
              ? `${summary.meanTrackingContinuityPct}%`
              : 'N/A'}
          </p>
          <p className="text-[11px] text-[#52645C] mt-1">
            {summary.occlusionAffectedCount} occlusion-flagged
          </p>
        </Card>

        <Card className="p-4 border-[#DCEBDD] bg-white">
          <div className="flex items-center justify-between text-xs text-[#52645C]">
            <span>Class Uncertainty</span>
            <AlertTriangle className="w-4 h-4 text-[#D97868]" />
          </div>
          <p className="text-2xl font-bold text-[#344B45] mt-2 font-mono">
            {summary.uncertainClassificationCount}
          </p>
          <p className="text-[11px] text-[#52645C] mt-1">
            Mean conf:{' '}
            {summary.meanConfidencePct !== null ? `${summary.meanConfidencePct}%` : 'N/A'}
          </p>
        </Card>
      </div>

      {/* Distribution breakdown */}
      <Card className="p-5 border-[#DCEBDD] bg-white">
        <h2 className="text-sm font-semibold text-[#344B45] mb-3">
          VRU Class Representation in Observed Interactions
        </h2>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          {Object.entries(summary.classDistribution).map(([cls, count]) => (
            <div
              key={cls}
              className="rounded-lg border border-[#DCEBDD] bg-[#F5F8F2] px-3 py-2.5 flex items-center justify-between"
            >
              <span className="text-xs font-medium capitalize text-[#344B45]">
                {cls.replace('_', ' ')}
              </span>
              <span className="text-sm font-bold font-mono text-[#398B78]">{count}</span>
            </div>
          ))}
        </div>
      </Card>

      {/* VRU Interaction Table */}
      <Card className="p-5 border-[#DCEBDD] bg-white">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-semibold text-[#344B45]">
            Recorded VRU Interactions & Uncertainty Audit
          </h2>
          <Link
            to="/3d-conflicts"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#398B78] hover:underline"
          >
            <Box className="w-3.5 h-3.5" /> Inspect in 3D Road Visualisation
          </Link>
        </div>

        {summary.interactions.length === 0 ? (
          <EmptyState
            icon={<Footprints className="w-7 h-7" />}
            title="No VRU Interactions Recorded"
            description="Upload traffic footage containing pedestrians, motorcycles, cyclists, or auto-rickshaws to inspect VRU movement conflicts here."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-[#DCEBDD] text-[#52645C] font-semibold">
                  <th className="py-2 pr-3">Video / Location</th>
                  <th className="py-2 pr-3">Time</th>
                  <th className="py-2 pr-3">VRU Involved</th>
                  <th className="py-2 pr-3">Conflict Type</th>
                  <th className="py-2 pr-3">TTC / PET</th>
                  <th className="py-2 pr-3">Confidence</th>
                  <th className="py-2 pr-3">Continuity / Uncertainty</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EDF4EC]">
                {summary.interactions.map((row) => {
                  const vid = videoMap.get(row.videoId);
                  return (
                    <tr key={row.eventId} className="hover:bg-[#F5F8F2]">
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold text-[#344B45]">
                          {vid?.title || row.videoId}
                        </div>
                        <div className="text-[11px] text-[#52645C]">
                          {locationMap.get(row.locationId) || row.locationId}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[#344B45]">
                        {row.timestampSec.toFixed(1)}s
                      </td>
                      <td className="py-2.5 pr-3">
                        <div className="flex flex-wrap gap-1">
                          {row.vruClasses.map((u) => (
                            <Chip key={u} tone="forest">
                              {u.replace('_', ' ')}
                            </Chip>
                          ))}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 text-[#344B45]">
                        {row.conflictType}
                      </td>
                      <td className="py-2.5 pr-3 font-mono text-[#344B45]">
                        {row.ttcSec !== null ? `${row.ttcSec.toFixed(2)}s` : '—'} /{' '}
                        {row.petSec !== null ? `${row.petSec.toFixed(2)}s` : '—'}
                      </td>
                      <td className="py-2.5 pr-3 font-mono">
                        {Math.round(row.detectionConfidence * 100)}%
                      </td>
                      <td className="py-2.5 pr-3 max-w-[260px]">
                        {row.uncertaintyReason ? (
                          <span className="inline-flex items-start gap-1 text-[#D97868] font-medium">
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            <span>{row.uncertaintyReason}</span>
                          </span>
                        ) : (
                          <span className="text-[#398B78]">
                            Continuity{' '}
                            {row.trackContinuityScore !== null
                              ? `${Math.round(row.trackContinuityScore * 100)}%`
                              : 'verified'}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 text-right">
                        <Link
                          to={`/3d-conflicts?videoId=${encodeURIComponent(row.videoId)}&eventId=${encodeURIComponent(row.eventId)}`}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-[#DCEBDD] bg-white text-[#344B45] hover:border-[#398B78]"
                        >
                          <Eye className="w-3 h-3" /> Inspect
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
};
