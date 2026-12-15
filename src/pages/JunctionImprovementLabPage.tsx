import { useEffect, useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Box,
  Download,
  FlaskConical,
  Info,
  Layers,
  Plus,
  RotateCcw,
  Save,
  Sliders,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import {
  DEFAULT_DIGITAL_TWIN_ASSUMPTIONS,
  DIGITAL_TWIN_INTERVENTIONS,
  extractDigitalTwinTrajectories,
  runDigitalTwinScenario,
} from '../engine/digitalTwinSimulator';
import { Road3DViewport } from '../components/Road3DViewport';
import {
  buildConflict3DPoints,
  buildDefaultRoadElements,
  buildSimulatedProposedTrajectories,
  createDefaultRoad3DSceneSpec,
} from '../engine/road3dScene';
import { canPerformAction } from '../engine/validation';
import { RiskIndicator } from '../components/RiskBadge';
import type {
  DigitalTwinInterventionId,
  DigitalTwinScenarioAssumptions,
  RoadLayoutElement,
  RoadLayoutElementKind,
} from '../types/roadshadow';

export function JunctionImprovementLabPage() {
  const {
    currentUser,
    locations,
    videos,
    conflictEvents,
    selectedProjectId,
    createRecommendation,
    pushToast,
  } = useRoadshadow();

  const canSaveRec = currentUser ? canPerformAction(currentUser.role, 'review_events') : false;

  const scopedLocations = useMemo(
    () =>
      locations.filter((l) =>
        selectedProjectId === 'ALL' ? true : l.projectId === selectedProjectId
      ),
    [locations, selectedProjectId]
  );

  const [selectedLocationId, setSelectedLocationId] = useState(scopedLocations[0]?.id || '');
  const [selectedInterventions, setSelectedInterventions] = useState<DigitalTwinInterventionId[]>([
    'pedestrian_crossing_relocation',
    'modified_signal_timing',
  ]);
  const [assumptions, setAssumptions] = useState<DigitalTwinScenarioAssumptions>(
    DEFAULT_DIGITAL_TWIN_ASSUMPTIONS
  );
  const [twinView, setTwinView] = useState<'proposed' | 'baseline'>('proposed');
  const [renderMode, setRenderMode] = useState<'3d' | '2d'>('3d');
  const [customElements, setCustomElements] = useState<RoadLayoutElement[]>([]);
  const [savingProposals, setSavingProposals] = useState(false);

  useEffect(() => {
    if (scopedLocations.length === 0) {
      setSelectedLocationId('');
      return;
    }
    if (!selectedLocationId || !scopedLocations.some((l) => l.id === selectedLocationId)) {
      setSelectedLocationId(scopedLocations[0].id);
    }
  }, [scopedLocations, selectedLocationId]);

  const activeLocation =
    scopedLocations.find((l) => l.id === selectedLocationId) ?? scopedLocations[0] ?? null;

  const locationVideos = useMemo(
    () => (activeLocation ? videos.filter((v) => v.locationId === activeLocation.id) : []),
    [videos, activeLocation]
  );

  const locationEvents = useMemo(
    () => (activeLocation ? conflictEvents.filter((e) => e.locationId === activeLocation.id) : []),
    [conflictEvents, activeLocation]
  );

  const primaryVideo = locationVideos[0] ?? null;
  const locationTracks = useMemo(
    () => locationVideos.flatMap((v) => v.tracks || []),
    [locationVideos]
  );

  const twinTrajectories = useMemo(
    () => extractDigitalTwinTrajectories(locationTracks, locationEvents, 24),
    [locationTracks, locationEvents]
  );

  const simulated3DTrajectories = useMemo(
    () =>
      twinView === 'proposed'
        ? buildSimulatedProposedTrajectories(twinTrajectories, customElements, selectedInterventions)
        : twinTrajectories,
    [twinView, twinTrajectories, customElements, selectedInterventions]
  );

  const simSceneSpec = useMemo(() => {
    const base = createDefaultRoad3DSceneSpec({
      projectId: activeLocation?.projectId || 'default',
      ownerId: currentUser?.uid || 'local-user',
      locationId: activeLocation?.id,
      video: primaryVideo ?? undefined,
    });
    const baseEls = buildDefaultRoadElements(base.topology, true);
    const interventionEls: RoadLayoutElement[] = [];
    if (twinView === 'proposed') {
      if (selectedInterventions.includes('lane_separation')) {
        interventionEls.push({
          id: 'sim_el_divider',
          kind: 'lane_divider',
          label: 'Proposed Lane Divider',
          x1: 0.5,
          y1: 0.14,
          x2: 0.5,
          y2: 0.42,
          isProposed: true,
        });
      }
      if (selectedInterventions.includes('speed_calming')) {
        interventionEls.push({
          id: 'sim_el_calming',
          kind: 'speed_calming',
          label: 'Proposed Speed Table',
          x1: 0.34,
          y1: 0.22,
          x2: 0.66,
          y2: 0.22,
          isProposed: true,
        });
      }
    }
    return {
      ...base,
      elements:
        twinView === 'proposed'
          ? [...baseEls, ...interventionEls, ...customElements]
          : baseEls,
    };
  }, [activeLocation, currentUser?.uid, primaryVideo, twinView, selectedInterventions, customElements]);

  const simConflictPoints = useMemo(
    () => buildConflict3DPoints(locationEvents, locationVideos, simSceneSpec),
    [locationEvents, locationVideos, simSceneSpec]
  );

  const addCustomSimulatorElement = (kind: RoadLayoutElementKind, label: string) => {
    const n = customElements.length;
    const shift = (n % 4) * 0.08 - 0.1;
    setCustomElements((prev) => [
      ...prev,
      {
        id: `sim_custom_${Date.now()}_${n}`,
        kind,
        label,
        x1: Math.max(0.15, Math.min(0.85, 0.35 + shift)),
        y1: Math.max(0.15, Math.min(0.85, 0.32 + shift)),
        x2: Math.max(0.15, Math.min(0.85, 0.65 + shift)),
        y2: Math.max(0.15, Math.min(0.85, 0.32 + shift)),
        widthNorm: 0.06,
        isProposed: true,
      },
    ]);
    setTwinView('proposed');
  };

  const comparison = useMemo(() => {
    if (!activeLocation) return null;
    return runDigitalTwinScenario({
      location: activeLocation,
      events: locationEvents,
      videos: locationVideos,
      selectedInterventions,
      assumptions,
    });
  }, [activeLocation, locationEvents, locationVideos, selectedInterventions, assumptions]);

  const toggleIntervention = (id: DigitalTwinInterventionId) => {
    setSelectedInterventions((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const applyRecommendedPackage = () => {
    const types = new Set(locationEvents.map((e) => e.conflictType));
    const rec: DigitalTwinInterventionId[] = [];
    if (
      types.has('Pedestrian versus vehicle') ||
      locationEvents.some((e) => e.roadUsers.includes('person'))
    ) {
      rec.push('pedestrian_crossing_relocation', 'dedicated_pedestrian_crossing');
    }
    if (types.has('Motorcycle versus turning car')) {
      rec.push('dedicated_two_wheeler_zone', 'modified_signal_timing');
    }
    if (types.has('Crossing conflict') || types.has('Vehicle intersection conflict')) {
      rec.push('lane_separation', 'modified_signal_timing');
    }
    if (types.has('Unsafe merging')) rec.push('improved_merging_geometry');
    if (types.has('Sudden braking')) rec.push('speed_calming');
    if (types.has('Wrong-direction movement')) rec.push('restricted_vehicle_movement');
    if (rec.length === 0) {
      rec.push('pedestrian_crossing_relocation', 'speed_calming', 'modified_signal_timing');
    }
    setSelectedInterventions(Array.from(new Set(rec)));
  };

  const handleExportComparison = () => {
    if (!comparison) return;
    const payload = {
      exportedAt: new Date().toISOString(),
      platform: 'ROADSHOW — Road Digital Twin Scenario Comparison',
      comparison,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `roadshadow_digital_twin_${comparison.locationId}.json`;
    a.click();
    URL.revokeObjectURL(url);
    pushToast({ type: 'success', title: 'Digital Twin Scenario Exported' });
  };

  const handleSaveToRecommendations = async () => {
    if (!activeLocation || !comparison || selectedInterventions.length === 0 || !canSaveRec) return;
    setSavingProposals(true);
    try {
      const specs = selectedInterventions
        .map((id) => DIGITAL_TWIN_INTERVENTIONS.find((i) => i.id === id))
        .filter((d): d is NonNullable<typeof d> => Boolean(d));
      const names = specs.map((d) => d.label).join(', ');
      await createRecommendation({
        projectId: activeLocation.projectId,
        locationId: activeLocation.id,
        title: `Digital Twin Scenario Package — ${activeLocation.name}`,
        category: 'Engineering',
        priority: comparison.interventionPriority,
        rationale: `Geometric & scenario-based Digital Twin evaluation (${names}) estimates conflict exposure shift from ${comparison.baseline.modelledConflictExposureScore} to ${comparison.proposed.modelledConflictExposureScore} (${comparison.deltas.conflictExposureDeltaPct}%) and +${comparison.deltas.estimatedSeparationGainPct}% separation clearance gain. Requires physical engineering validation before implementation.`,
        evidenceSummary: `Grounded in ${locationEvents.length} observed conflict event(s) and ${comparison.baseline.hotspotCount} hotspot zone(s) (${comparison.geometryMode.replace('_', ' ')}).`,
        implementationSteps: specs.map((d) => `${d.label}: ${d.summary}`),
        status: 'Proposed',
        generatedByAi: false,
      });
      pushToast({
        type: 'success',
        title: 'Digital Twin Proposal Saved',
        description: 'Added to Safety Recommendations.',
      });
    } catch {
      pushToast({ type: 'error', title: 'Could not save Digital Twin proposal' });
    } finally {
      setSavingProposals(false);
    }
  };

  if (!activeLocation || !comparison) {
    return (
      <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] p-10 text-center max-w-xl mx-auto">
        <FlaskConical className="w-8 h-8 text-[#398B78] mx-auto" />
        <h1 className="text-lg font-bold text-[#344B45] mt-3">
          No Monitored Junctions Available
        </h1>
        <p className="text-sm text-[#52645C] mt-1">
          Register a road location and analyze traffic footage to open the Road Digital Twin.
        </p>
      </div>
    );
  }

  const hasSet = new Set(selectedInterventions);
  const showProposed = twinView === 'proposed' && selectedInterventions.length > 0;

  const chartData = [
    {
      metric: 'Conflict Exposure',
      Baseline: comparison.baseline.modelledConflictExposureScore,
      Proposed: comparison.proposed.modelledConflictExposureScore,
    },
    {
      metric: 'Hotspot Zones',
      Baseline: comparison.baseline.hotspotCount * 10,
      Proposed: comparison.proposed.hotspotCount * 10,
    },
    {
      metric: 'Pedestrian Conflicts',
      Baseline: comparison.baseline.pedestrianConflictCount * 10,
      Proposed: comparison.proposed.pedestrianConflictCount * 10,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-[26px] sm:text-[32px] font-normal tracking-tight text-[#344B45]">
              Road Digital Twin &amp; What-If Simulator
            </h1>
            <span className="text-[11px] font-mono px-2.5 py-0.5 rounded-full bg-[#398B78]/12 text-[#398B78] border border-[#398B78]/30 font-semibold">
              {comparison.geometryMode === 'calibrated_ground_plane'
                ? 'Calibrated Ground-Plane Twin'
                : 'Simplified Schematic Twin'}
            </span>
            <span className="text-[11px] font-semibold px-2.5 py-0.5 rounded-full bg-[#E9B94D]/15 text-[#9B630C] border border-[#E9B94D]/35">
              {comparison.simulationTypeLabel}
            </span>
          </div>
          <p className="text-sm text-[#52645C] mt-1">
            Visualize observed road-user trajectories and test 8 geometric &amp; control interventions before civil deployment.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Select junction for Digital Twin"
            value={activeLocation.id}
            onChange={(e) => setSelectedLocationId(e.target.value)}
            className="bg-[#FFFFFF] border border-[#DCE5DC] text-sm font-medium text-[#344B45] rounded-lg px-3 py-2"
          >
            {scopedLocations.map((loc) => (
              <option key={loc.id} value={loc.id}>
                {loc.name}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={applyRecommendedPackage}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#EDF4EC] hover:bg-[#D5E0D0] border border-[#DCE5DC] text-[#344B45] text-xs font-semibold rounded-lg"
          >
            <Sparkles className="w-3.5 h-3.5 text-[#398B78]" />
            Auto-Select From Observed Conflicts
          </button>

          <button
            type="button"
            onClick={handleExportComparison}
            className="inline-flex items-center gap-1.5 px-3 py-2 bg-[#FFFFFF] hover:bg-[#EDF4EC] border border-[#DCE5DC] text-[#344B45] text-xs font-semibold rounded-lg"
          >
            <Download className="w-3.5 h-3.5 text-[#398B78]" />
            Export Scenario
          </button>
        </div>
      </div>

      {locationEvents.length === 0 && (
        <div className="p-3.5 rounded-xl bg-[#E9B94D]/12 border border-[#E9B94D]/35 flex items-center gap-2.5 text-xs text-[#344B45]">
          <AlertTriangle className="w-4 h-4 text-[#E9B94D] shrink-0" />
          <span>
            No conflict events have been analyzed for <strong>{activeLocation.name}</strong> yet. Upload traffic footage for this site to anchor the Digital Twin in observed trajectories.
          </span>
        </div>
      )}

      {/* Main Digital Twin Canvas + 8 Interventions Controls */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 min-w-0">
        {/* Left: Interactive Junction Digital Twin SVG */}
        <div className="lg:col-span-7 min-w-0 bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] p-5 shadow-2xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-bold text-[#344B45] flex items-center gap-2">
                <Layers className="w-4 h-4 text-[#398B78]" />
                <span>Interactive Junction Digital Twin — {activeLocation.name}</span>
              </h2>
              <p className="text-xs text-[#52645C]">
                {twinTrajectories.length} observed track trajectory path(s) · {comparison.modifiedHotspots.length} observed hotspot zone(s)
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-[#DCE5DC] overflow-hidden text-xs">
                <button
                  type="button"
                  onClick={() => setRenderMode('3d')}
                  className={`inline-flex items-center gap-1 px-2.5 py-1.5 font-medium ${
                    renderMode === '3d'
                      ? 'bg-[#344B45] text-white'
                      : 'bg-[#F5F8F2] text-[#52645C]'
                  }`}
                >
                  <Box className="w-3.5 h-3.5" /> 3D View
                </button>
                <button
                  type="button"
                  onClick={() => setRenderMode('2d')}
                  className={`px-2.5 py-1.5 font-medium ${
                    renderMode === '2d'
                      ? 'bg-[#344B45] text-white'
                      : 'bg-[#F5F8F2] text-[#52645C]'
                  }`}
                >
                  2D Schematic
                </button>
              </div>
              <div className="inline-flex rounded-lg border border-[#DCE5DC] overflow-hidden text-xs">
                <button
                  type="button"
                  onClick={() => setTwinView('baseline')}
                  className={`px-3 py-1.5 font-medium ${
                    twinView === 'baseline'
                      ? 'bg-[#2F7565] text-white'
                      : 'bg-[#F5F8F2] text-[#52645C]'
                  }`}
                >
                  Baseline Layout
                </button>
                <button
                  type="button"
                  onClick={() => setTwinView('proposed')}
                  className={`px-3 py-1.5 font-medium ${
                    twinView === 'proposed'
                      ? 'bg-[#2F7565] text-white'
                      : 'bg-[#F5F8F2] text-[#52645C]'
                  }`}
                >
                  Proposed ({selectedInterventions.length + customElements.length})
                </button>
              </div>
            </div>
          </div>

          {renderMode === '3d' ? (
            <div className="space-y-2.5">
              <Road3DViewport
                sceneSpec={simSceneSpec}
                conflictPoints={simConflictPoints}
                trajectories={simulated3DTrajectories}
                showTrajectories
                showHeatmap
                showLabels
                isSimulation
                heightClassName="h-[360px]"
              />
              <div className="flex flex-wrap items-center justify-between gap-2 bg-[#F5F8F2] border border-[#DCEBDD] rounded-lg p-2.5 text-[11px]">
                <span className="font-semibold text-[#344B45]">
                  SIMULATED Layout Elements (Analytical Model Only):
                </span>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => addCustomSimulatorElement('crosswalk', 'Proposed Crosswalk')}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white border border-[#DCEBDD] hover:border-[#398B78] text-[#344B45]"
                  >
                    <Plus className="w-3 h-3 text-[#398B78]" /> Crosswalk
                  </button>
                  <button
                    type="button"
                    onClick={() => addCustomSimulatorElement('lane_divider', 'Proposed Lane Divider')}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white border border-[#DCEBDD] hover:border-[#398B78] text-[#344B45]"
                  >
                    <Plus className="w-3 h-3 text-[#398B78]" /> Lane Divider
                  </button>
                  <button
                    type="button"
                    onClick={() => addCustomSimulatorElement('turning_channelizer', 'Turning Curb')}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white border border-[#DCEBDD] hover:border-[#398B78] text-[#344B45]"
                  >
                    <Plus className="w-3 h-3 text-[#398B78]" /> Turning Curb
                  </button>
                  <button
                    type="button"
                    onClick={() => addCustomSimulatorElement('speed_calming', 'Speed Table')}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white border border-[#DCEBDD] hover:border-[#398B78] text-[#344B45]"
                  >
                    <Plus className="w-3 h-3 text-[#398B78]" /> Speed Table
                  </button>
                  {customElements.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setCustomElements([])}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded bg-white border border-[#DCEBDD] text-[#C65346]"
                    >
                      <Trash2 className="w-3 h-3" /> Clear ({customElements.length})
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="relative aspect-[16/10] rounded-xl overflow-hidden border border-[#DCE5DC] bg-[#EDF4EC]">
            {primaryVideo?.posterUrl && (
              <img
                src={primaryVideo.posterUrl}
                alt={activeLocation.name}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover opacity-20"
              />
            )}

            <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 w-full h-full">
              {/* Road Carriageway Geometry (4-way / intersection schematic) */}
              <rect x="0" y="34" width="100" height="32" fill="#334155" fillOpacity="0.82" />
              <rect x="34" y="0" width="32" height="100" fill="#334155" fillOpacity="0.82" />
              {/* Center intersection box */}
              <rect x="34" y="34" width="32" height="32" fill="#475569" fillOpacity="0.9" />

              {/* Lane centerlines */}
              <line x1="0" y1="50" x2="32" y2="50" stroke="#CBD5E1" strokeWidth="0.6" strokeDasharray="2 1.5" />
              <line x1="68" y1="50" x2="100" y2="50" stroke="#CBD5E1" strokeWidth="0.6" strokeDasharray="2 1.5" />
              <line x1="50" y1="0" x2="50" y2="32" stroke="#CBD5E1" strokeWidth="0.6" strokeDasharray="2 1.5" />
              <line x1="50" y1="68" x2="50" y2="100" stroke="#CBD5E1" strokeWidth="0.6" strokeDasharray="2 1.5" />

              {/* Pedestrian Crosswalk (relocated farther back if intervention active) */}
              {(() => {
                const setback = showProposed && hasSet.has('pedestrian_crossing_relocation') ? 4.5 : 0;
                const isDedicated = showProposed && hasSet.has('dedicated_pedestrian_crossing');
                return (
                  <g>
                    <rect
                      x={34}
                      y={27 - setback}
                      width={32}
                      height={5}
                      fill={isDedicated ? '#398B78' : '#F8FAFC'}
                      fillOpacity={isDedicated ? 0.45 : 0.35}
                      stroke={isDedicated ? '#398B78' : '#FFFFFF'}
                      strokeWidth="0.4"
                      strokeDasharray="1.5 1"
                    />
                    <rect
                      x={34}
                      y={68 + setback}
                      width={32}
                      height={5}
                      fill={isDedicated ? '#398B78' : '#F8FAFC'}
                      fillOpacity={isDedicated ? 0.45 : 0.35}
                      stroke={isDedicated ? '#398B78' : '#FFFFFF'}
                      strokeWidth="0.4"
                      strokeDasharray="1.5 1"
                    />
                    {/* Central Pedestrian Refuge Island */}
                    {isDedicated && (
                      <rect x={48.2} y={66 + setback} width={3.6} height={8} rx={1} fill="#398B78" stroke="#FFFFFF" strokeWidth="0.4" />
                    )}
                  </g>
                );
              })()}

              {/* Proposed Lane Separation Curbs */}
              {showProposed && hasSet.has('lane_separation') && (
                <g>
                  <rect x="0" y="49.2" width="30" height="1.6" fill="#398B78" />
                  <rect x="70" y="49.2" width="30" height="1.6" fill="#398B78" />
                  <rect x="49.2" y="0" width="1.6" height="30" fill="#398B78" />
                  <rect x="49.2" y="70" width="1.6" height="30" fill="#398B78" />
                </g>
              )}

              {/* Proposed Speed Calming Strips */}
              {showProposed && hasSet.has('speed_calming') && (
                <g>
                  <rect x="16" y="34" width="2.2" height="15" fill="#E9B94D" />
                  <rect x="81.8" y="51" width="2.2" height="15" fill="#E9B94D" />
                  <rect x="51" y="16" width="15" height="2.2" fill="#E9B94D" />
                  <rect x="34" y="81.8" width="15" height="2.2" fill="#E9B94D" />
                </g>
              )}

              {/* Proposed Dedicated Two-Wheeler Zone */}
              {showProposed && hasSet.has('dedicated_two_wheeler_zone') && (
                <g>
                  <rect x="34" y="34" width="4.5" height="32" fill="#F28C38" fillOpacity="0.35" stroke="#F28C38" strokeWidth="0.4" />
                  <rect x="27" y="51" width="6" height="15" fill="#F28C38" fillOpacity="0.35" stroke="#F28C38" strokeWidth="0.4" />
                </g>
              )}

              {/* Proposed Improved Merging Taper */}
              {showProposed && hasSet.has('improved_merging_geometry') && (
                <polygon points="66,34 86,25 86,34" fill="#398B78" fillOpacity="0.35" stroke="#398B78" strokeWidth="0.5" />
              )}

              {/* Proposed Restricted Movement Barricade */}
              {showProposed && hasSet.has('restricted_vehicle_movement') && (
                <line x1="36" y1="36" x2="64" y2="64" stroke="#D97868" strokeWidth="1.0" strokeDasharray="2 1" />
              )}

              {/* Real Observed Video Trajectories */}
              {twinTrajectories.map((traj) => {
                if (traj.pointsNorm.length < 2) return null;
                const d = traj.pointsNorm
                  .map((p) => `${(p.x * 100).toFixed(1)},${(p.y * 100).toFixed(1)}`)
                  .join(' ');
                const stroke = traj.isInvolvedInConflict
                  ? '#F28C38'
                  : traj.objectClass === 'person'
                    ? '#398B78'
                    : '#398B78';
                return (
                  <polyline
                    key={traj.trackId}
                    points={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={traj.isInvolvedInConflict ? 0.9 : 0.55}
                    strokeOpacity={0.85}
                  />
                );
              })}

              {/* Conflict Hotspots (risk drops dynamically in Proposed View) */}
              {comparison.modifiedHotspots.map((h) => {
                const score = showProposed ? h.residualRiskScore : h.avgRiskScore;
                const hex = score >= 75 ? '#D97868' : score >= 50 ? '#F28C38' : '#398B78';
                const rad = showProposed ? Math.max(3.2, h.radiusNorm * 32) : Math.max(4.5, h.radiusNorm * 44);
                return (
                  <g key={h.id}>
                    <circle
                      cx={h.centerNorm[0] * 100}
                      cy={h.centerNorm[1] * 100}
                      r={rad}
                      fill={hex}
                      fillOpacity={0.32}
                      stroke={hex}
                      strokeWidth="0.7"
                    />
                    <text
                      x={h.centerNorm[0] * 100}
                      y={h.centerNorm[1] * 100 + 1}
                      textAnchor="middle"
                      fill="#FFFFFF"
                      fontSize="2.8"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {score}
                    </text>
                  </g>
                );
              })}
            </svg>

            <div className="absolute top-2.5 left-2.5 px-2.5 py-1 rounded bg-[#1F2D29]/80 text-white text-[11px] font-mono">
              {showProposed ? 'PROPOSED INTERVENTION OVERLAY' : 'BASELINE OBSERVED LAYOUT'}
              {showProposed && hasSet.has('modified_signal_timing')
                ? ` · +${assumptions.signalProtectionSplitSec}s Protected Phase`
                : ''}
            </div>

            <div className="absolute bottom-2.5 left-2.5 flex flex-wrap gap-3 px-2.5 py-1 rounded bg-[#1F2D29]/80 text-white text-[10px]">
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#F28C38]" /> Conflict Paths / 2W Zone
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#398B78]" /> Vehicle Lanes / Curbs
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#398B78]" /> Pedestrian Refuge
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="w-2 h-2 rounded-full bg-[#D97868]" /> Conflict Hotspot Score
              </span>
            </div>
          </div>
          )}

          {/* Parametric Assumptions Sliders */}
          <div className="p-4 rounded-xl bg-[#F5F8F2] border border-[#DCE5DC] space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#344B45] flex items-center gap-1.5">
                <Sliders className="w-3.5 h-3.5 text-[#398B78]" />
                Configurable Simulation Assumptions
              </span>
              <button
                type="button"
                onClick={() => setAssumptions(DEFAULT_DIGITAL_TWIN_ASSUMPTIONS)}
                className="text-[11px] text-[#52645C] hover:text-[#344B45] inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" /> Reset
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div>
                <label className="flex justify-between text-[#52645C] mb-1">
                  <span>Speed Reduction</span>
                  <span className="font-mono text-[#344B45] font-semibold">
                    {assumptions.speedCalmingReductionPct}%
                  </span>
                </label>
                <input
                  type="range"
                  min={10}
                  max={35}
                  step={5}
                  value={assumptions.speedCalmingReductionPct}
                  onChange={(e) =>
                    setAssumptions((a) => ({
                      ...a,
                      speedCalmingReductionPct: Number(e.target.value),
                    }))
                  }
                  className="w-full accent-[#F28C38]"
                />
              </div>
              <div>
                <label className="flex justify-between text-[#52645C] mb-1">
                  <span>Crosswalk Setback</span>
                  <span className="font-mono text-[#344B45] font-semibold">
                    {assumptions.crossingSetbackMeters}m
                  </span>
                </label>
                <input
                  type="range"
                  min={2}
                  max={10}
                  step={1}
                  value={assumptions.crossingSetbackMeters}
                  onChange={(e) =>
                    setAssumptions((a) => ({
                      ...a,
                      crossingSetbackMeters: Number(e.target.value),
                    }))
                  }
                  className="w-full accent-[#398B78]"
                />
              </div>
              <div>
                <label className="flex justify-between text-[#52645C] mb-1">
                  <span>Signal Split Buffer</span>
                  <span className="font-mono text-[#344B45] font-semibold">
                    +{assumptions.signalProtectionSplitSec}s
                  </span>
                </label>
                <input
                  type="range"
                  min={4}
                  max={14}
                  step={2}
                  value={assumptions.signalProtectionSplitSec}
                  onChange={(e) =>
                    setAssumptions((a) => ({
                      ...a,
                      signalProtectionSplitSec: Number(e.target.value),
                    }))
                  }
                  className="w-full accent-[#398B78]"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Right: 8 Engineering Interventions Checklist */}
        <div className="lg:col-span-5 min-w-0 bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] p-5 shadow-2xs space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#344B45]">
              Engineering Interventions ({DIGITAL_TWIN_INTERVENTIONS.length})
            </h2>
            <span className="text-xs font-mono text-[#398B78] font-semibold">
              {selectedInterventions.length} active
            </span>
          </div>

          <div className="space-y-2 max-h-[460px] overflow-y-auto pr-1">
            {DIGITAL_TWIN_INTERVENTIONS.map((item) => {
              const checked = hasSet.has(item.id);
              return (
                <label
                  key={item.id}
                  className={`flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors ${
                    checked
                      ? 'bg-[#F5F8F2] border-[#344B45]'
                      : 'bg-[#FFFFFF] border-[#DCE5DC] hover:border-[#398B78]'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleIntervention(item.id)}
                    className="mt-1 accent-[#F28C38]"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#344B45]">{item.label}</span>
                      <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-[#EDF4EC] text-[#52645C] shrink-0">
                        {item.complexity}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#52645C] mt-0.5 leading-snug">
                      {item.summary}
                    </p>
                  </div>
                </label>
              );
            })}
          </div>

          {canSaveRec && (
            <button
              type="button"
              disabled={savingProposals || selectedInterventions.length === 0}
              onClick={() => void handleSaveToRecommendations()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 bg-[#E9B94D] hover:bg-[#DBA738] disabled:opacity-50 text-[#344B45] border border-[#CFA032] text-sm font-semibold rounded-lg"
            >
              <Save className="w-4 h-4" />
              {savingProposals ? 'Saving Package...' : 'Save Scenario to Recommendations'}
            </button>
          )}
        </div>
      </div>

      {/* Baseline vs Proposed Comparison Dashboard */}
      <section className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] p-5 shadow-2xs space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-[#344B45]">
              Baseline vs. Proposed Scenario Comparison
            </h2>
            <p className="text-xs text-[#52645C]">
              Complexity: <strong className="text-[#344B45]">{comparison.overallComplexity}</strong> · Priority:{' '}
              <RiskIndicator category={comparison.interventionPriority} compact />
            </p>
          </div>
          <span className="text-[11px] font-mono px-2.5 py-1 rounded bg-[#EDF4EC] text-[#344B45] border border-[#DCE5DC]">
            Parametric Scenario Estimate — Not Proven Real-World Crash Reduction
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="p-4 rounded-xl bg-[#F5F8F2] border border-[#DCE5DC]">
            <p className="text-xs text-[#52645C]">Modelled Conflict Exposure</p>
            <p className="text-lg font-bold font-mono text-[#344B45] mt-1">
              {comparison.baseline.modelledConflictExposureScore} →{' '}
              <span className="text-[#398B78]">{comparison.proposed.modelledConflictExposureScore}</span>
            </p>
            <p className="text-[11px] font-mono text-[#398B78] mt-0.5">
              {comparison.deltas.conflictExposureDeltaPct}% scenario delta
            </p>
          </div>

          <div className="p-4 rounded-xl bg-[#F5F8F2] border border-[#DCE5DC]">
            <p className="text-xs text-[#52645C]">Conflict-Point Separation</p>
            <p className="text-lg font-bold font-mono text-[#344B45] mt-1">
              {comparison.baseline.avgMinSeparationMeters !== null
                ? `${comparison.baseline.avgMinSeparationMeters}m → ${comparison.proposed.avgMinSeparationMeters}m`
                : comparison.baseline.avgMinSeparationPx !== null
                  ? `${comparison.baseline.avgMinSeparationPx}px → ${comparison.proposed.avgMinSeparationPx}px`
                  : 'N/A'}
            </p>
            <p className="text-[11px] font-mono text-[#398B78] mt-0.5">
              +{comparison.deltas.estimatedSeparationGainPct}% clearance gain
            </p>
          </div>

          <div className="p-4 rounded-xl bg-[#F5F8F2] border border-[#DCE5DC]">
            <p className="text-xs text-[#52645C]">Modelled Mean TTC</p>
            <p className="text-lg font-bold font-mono text-[#344B45] mt-1">
              {comparison.baseline.avgTtcSec !== null && comparison.proposed.avgTtcSec !== null
                ? `${comparison.baseline.avgTtcSec}s → ${comparison.proposed.avgTtcSec}s`
                : 'N/A'}
            </p>
            <p className="text-[11px] font-mono text-[#52645C] mt-0.5">
              {comparison.deltas.modelledTtcDeltaSec !== null
                ? `+${comparison.deltas.modelledTtcDeltaSec}s reaction margin`
                : 'Insufficient baseline TTC'}
            </p>
          </div>

          <div className="p-4 rounded-xl bg-[#F5F8F2] border border-[#DCE5DC]">
            <p className="text-xs text-[#52645C]">Modelled Mean PET</p>
            <p className="text-lg font-bold font-mono text-[#344B45] mt-1">
              {comparison.baseline.avgPetSec !== null && comparison.proposed.avgPetSec !== null
                ? `${comparison.baseline.avgPetSec}s → ${comparison.proposed.avgPetSec}s`
                : 'N/A'}
            </p>
            <p className="text-[11px] font-mono text-[#52645C] mt-0.5">
              {comparison.deltas.modelledPetDeltaSec !== null
                ? `+${comparison.deltas.modelledPetDeltaSec}s encroachment gap`
                : 'Insufficient baseline PET'}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          <div className="lg:col-span-6 h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#DCE5DC" />
                <XAxis dataKey="metric" tick={{ fill: '#52645C', fontSize: 11 }} />
                <YAxis tick={{ fill: '#52645C', fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="Baseline" fill="#52645C" radius={[4, 4, 0, 0]} />
                <Bar dataKey="Proposed" fill="#398B78" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="lg:col-span-6 space-y-3 text-xs">
            <div className="p-3.5 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC] space-y-1">
              <p className="font-bold text-[#344B45] flex items-center gap-1.5">
                <Info className="w-3.5 h-3.5 text-[#398B78]" />
                Model Assumptions
              </p>
              {comparison.assumptionsList.map((a, i) => (
                <p key={i} className="text-[#52645C]">
                  • {a}
                </p>
              ))}
            </div>
            <div className="p-3.5 rounded-lg bg-[#E9B94D]/10 border border-[#E9B94D]/35 space-y-1">
              <p className="font-bold text-[#9B630C]">Simulation Limitations</p>
              {comparison.limitationsList.map((l, i) => (
                <p key={i} className="text-[#52645C]">
                  • {l}
                </p>
              ))}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
