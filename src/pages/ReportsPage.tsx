import React, { useEffect, useMemo, useState } from 'react';
import { jsPDF } from 'jspdf';
import { AlertCircle, Cpu, Download, FileText, Loader2, Printer } from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import { buildConflictFingerprints } from '../engine/conflictFingerprint';
import { buildSpatialHotspots } from '../engine/spatialHeatmap';
import { computeRoadSafetyPriorityIndex } from '../engine/safetyPriorityIndex';
import { generateSmartSafetyRecommendations } from '../engine/actionEngine';
import { runDigitalTwinScenario } from '../engine/digitalTwinSimulator';
import { canPerformAction } from '../engine/validation';
import { roadshadowFetch } from '../lib/apiClient';
import type { OperationalMetricsSummary, OperationalReportRecord, SafetyReport } from '../types/roadshadow';

const REPORT_TYPES: SafetyReport['reportType'][] = [
  'Location Safety Audit',
  'Conflict Fingerprint Brief',
  'Monthly Traffic Safety Review',
  'Executive Summary',
];

export function ReportsPage() {
  const {
    reports,
    projects,
    locations,
    cameras,
    videos,
    processingJobs,
    conflictEvents,
    conflictFingerprints,
    recommendations,
    selectedProjectId,
    currentUser,
    isDemoMode,
    createReport,
    pushToast,
  } = useRoadshadow();

  const canCreate = currentUser ? canPerformAction(currentUser.role, 'create_reports') : false;

  const [title, setTitle] = useState('');
  const [projectId, setProjectId] = useState(
    selectedProjectId !== 'ALL' ? selectedProjectId : projects[0]?.id || ''
  );
  const [reportType, setReportType] = useState<SafetyReport['reportType']>(
    'Monthly Traffic Safety Review'
  );
  const [dateRangeStart, setDateRangeStart] = useState('2026-11-01');
  const [dateRangeEnd, setDateRangeEnd] = useState(new Date().toISOString().slice(0, 10));
  const [summary, setSummary] = useState('');
  const [aiExecutiveSummary, setAiExecutiveSummary] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (selectedProjectId !== 'ALL' && projects.some((p) => p.id === selectedProjectId)) {
      setProjectId(selectedProjectId);
      return;
    }
    if (!projectId || !projects.some((p) => p.id === projectId)) {
      if (projects[0]) setProjectId(projects[0].id);
    }
  }, [selectedProjectId, projects, projectId]);

  const scopedReports = useMemo(
    () =>
      reports.filter((r) =>
        selectedProjectId === 'ALL' ? true : r.projectId === selectedProjectId
      ),
    [reports, selectedProjectId]
  );

  const computeSnapshot = (projId: string) => {
    const pVids = videos.filter((v) => v.projectId === projId);
    const pEvents = conflictEvents.filter(
      (e) => e.projectId === projId && e.validationStatus !== 'False positive'
    );
    const pFps = conflictFingerprints.filter((f) => f.projectId === projId);
    return {
      videosAnalyzed: pVids.filter((v) => v.status === 'Completed').length,
      totalEvents: pEvents.length,
      criticalEvents: pEvents.filter((e) => e.riskCategory === 'Critical').length,
      highEvents: pEvents.filter((e) => e.riskCategory === 'High').length,
      verifiedEvents: pEvents.filter((e) => e.validationStatus === 'Verified').length,
      fingerprintsIdentified: pFps.length,
    };
  };

  const handleGenerateAiSummary = async () => {
    setAiError(null);
    const effectiveProjId = projectId || projects[0]?.id;
    const proj = projects.find((p) => p.id === effectiveProjId);
    if (!proj) return;

    setAiBusy(true);
    try {
      const metrics = computeSnapshot(proj.id);
      const projLocs = locations.filter((l) => l.projectId === proj.id);
      const topLocations = projLocs.map((l) => {
        const evs = conflictEvents.filter((e) => e.locationId === l.id);
        return {
          name: l.name,
          eventCount: evs.length,
          dominantConflict: evs[0]?.conflictType || 'None recorded',
        };
      });

      const resp = await roadshadowFetch('/api/ai/summarize-report', {
        method: 'POST',
        isDemoMode,
        demoRole: currentUser?.role,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectName: proj.name,
          reportType,
          dateRangeStart,
          dateRangeEnd,
          metrics,
          topLocations,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Gemini report summary failed.');

      const formatted = [
        data.executiveSummary,
        '',
        'Key Findings:',
        ...(data.keyFindings || []).map((k: string) => `• ${k}`),
        '',
        'Priority Next Actions:',
        ...(data.priorityNextActions || []).map((a: string) => `• ${a}`),
      ].join('\n');

      setAiExecutiveSummary(formatted);
      if (!summary.trim()) {
        setSummary(data.executiveSummary || '');
      }
      pushToast({ type: 'success', title: 'Gemini Executive Summary Drafted' });
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to generate report summary.');
    } finally {
      setAiBusy(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const effectiveProjId = projectId || projects[0]?.id;
    if (!effectiveProjId) {
      setFormError('Create a project first.');
      return;
    }
    if (title.trim().length < 3) {
      setFormError('Enter a report title (minimum 3 characters).');
      return;
    }
    const metricsSnapshot = computeSnapshot(effectiveProjId);
    const includedLocationIds = locations
      .filter((l) => l.projectId === effectiveProjId)
      .map((l) => l.id);

    await createReport({
      projectId: effectiveProjId,
      title: title.trim(),
      reportType,
      dateRangeStart,
      dateRangeEnd,
      summary:
        summary.trim() ||
        `Automated snapshot covering ${metricsSnapshot.videosAnalyzed} analysed videos and ${metricsSnapshot.totalEvents} potential conflict events.`,
      aiExecutiveSummary: aiExecutiveSummary.trim() || undefined,
      includedLocationIds,
      metricsSnapshot,
    });
    setTitle('');
    setSummary('');
    setAiExecutiveSummary('');
  };

  const downloadJson = (rep: SafetyReport) => {
    const projLocs = locations.filter((l) => l.projectId === rep.projectId);
    const projVids = videos.filter((v) => v.projectId === rep.projectId);
    const projEvents = conflictEvents.filter(
      (e) => e.projectId === rep.projectId && e.validationStatus !== 'False positive'
    );
    const projFps = conflictFingerprints.filter((f) => f.projectId === rep.projectId);
    const hotspots = buildSpatialHotspots(projEvents, projVids);
    const priorityIndex = computeRoadSafetyPriorityIndex({
      location: projLocs[0] || null,
      events: projEvents,
      fingerprints: projFps,
      videos: projVids,
      totalSiteCountForComparison: projLocs.length,
    });
    const actionRecommendations = generateSmartSafetyRecommendations({
      events: projEvents,
      fingerprints: projFps,
      locations: projLocs,
    });
    const digitalTwinComparison = projLocs[0]
      ? runDigitalTwinScenario({
          location: projLocs[0],
          events: projEvents.filter((e) => e.locationId === projLocs[0].id),
          videos: projVids,
          selectedInterventions: [
            'pedestrian_crossing_relocation',
            'lane_separation',
            'modified_signal_timing',
          ],
        })
      : null;

    const payload = {
      report: rep,
      priorityIndex,
      spatialHotspots: hotspots,
      fingerprints: projFps,
      actionRecommendations,
      digitalTwinComparison,
      events: projEvents,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `roadshadow_report_${rep.id}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadCsv = (rep: SafetyReport) => {
    const evs = conflictEvents.filter((e) => e.projectId === rep.projectId);
    const headers = [
      'EventID',
      'VideoID',
      'TimestampSec',
      'FrameNumber',
      'OccurredAt',
      'LocationID',
      'ConflictType',
      'RoadUsers',
      'TrackIDs',
      'EstimatedTTC_s',
      'EstimatedPET_s',
      'MinSeparation_m',
      'MinSeparation_px',
      'ConvergenceDeg',
      'ProvisionalRiskScore',
      'RiskCategory',
      'DetectionConfidence',
      'MeasurementQuality',
      'EvidenceScreenshot',
      'ValidationStatus',
    ];
    const rows = evs.map((e) =>
      [
        e.id,
        e.videoId,
        e.timestampSec,
        e.frameNumber,
        e.occurredAt,
        e.locationId,
        `"${e.conflictType}"`,
        `"${e.roadUsers.join('+')}"`,
        `"${(e.involvedTrackIds || []).join(';')}"`,
        e.estimatedTtcSec ?? '',
        e.estimatedPetSec ?? '',
        e.estimatedMinSeparationMeters ?? '',
        e.estimatedMinSeparationPx ?? '',
        e.trajectoryConvergenceDeg ?? '',
        e.riskScore,
        e.riskCategory,
        e.detectionConfidence,
        e.measurementQuality,
        `"${e.evidenceScreenshotUrl || ''}"`,
        `"${e.validationStatus}"`,
      ].join(',')
    );
    const csv = [headers.join(','), ...rows].join('\n');
    if (!isDemoMode) {
      void roadshadowFetch(`/api/workspace/reports/${encodeURIComponent(rep.id)}/artifacts/csv`, {
        method: 'POST',
        isDemoMode: false,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ contentText: csv }),
      }).catch(() => {});
    }
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `roadshadow_events_${rep.id}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadPdf = (rep: SafetyReport) => {
    const doc = new jsPDF({ unit: 'pt', format: 'a4' });
    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const margin = 44;
    const maxWidth = pageWidth - margin * 2;
    let y = 52;

    const ensureSpace = (needed: number) => {
      if (y + needed > pageHeight - 48) {
        doc.addPage();
        y = 52;
      }
    };

    const addHeading = (text: string) => {
      ensureSpace(28);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11.5);
      doc.setTextColor(37, 54, 74);
      doc.text(text, margin, y);
      y += 6;
      doc.setDrawColor(242, 140, 56);
      doc.setLineWidth(1.2);
      doc.line(margin, y, pageWidth - margin, y);
      y += 14;
    };

    const addWrappedText = (text: string, fontSize = 9.2, isBold = false) => {
      doc.setFont('helvetica', isBold ? 'bold' : 'normal');
      doc.setFontSize(fontSize);
      doc.setTextColor(37, 54, 74);
      const lines = doc.splitTextToSize(text, maxWidth);
      for (const line of lines) {
        ensureSpace(14);
        doc.text(line, margin, y);
        y += 12.5;
      }
      y += 3;
    };

    const proj = projects.find((p) => p.id === rep.projectId);
    const projLocs = locations.filter((l) => l.projectId === rep.projectId);
    const projCams = cameras.filter((c) => c.projectId === rep.projectId);
    const projVideos = videos.filter((v) => v.projectId === rep.projectId);
    const projJobs = processingJobs.filter((j) => j.projectId === rep.projectId);
    const projEvents = conflictEvents.filter(
      (e) => e.projectId === rep.projectId && e.validationStatus !== 'False positive'
    );
    const projFps = conflictFingerprints.filter((f) => f.projectId === rep.projectId);
    const projRecs = recommendations.filter((r) => r.projectId === rep.projectId);
    const hotspots = buildSpatialHotspots(projEvents, projVideos);
    const locCounts = new Map<string, number>();
    for (const ev of projEvents) {
      locCounts.set(ev.locationId, (locCounts.get(ev.locationId) ?? 0) + 1);
    }
    const rankedLocs = [...projLocs].sort(
      (a, b) => (locCounts.get(b.id) ?? 0) - (locCounts.get(a.id) ?? 0)
    );
    const topLoc = rankedLocs[0] ?? null;
    const priorityIndex = computeRoadSafetyPriorityIndex({
      location: topLoc,
      events: topLoc ? projEvents.filter((e) => e.locationId === topLoc.id) : projEvents,
      fingerprints: projFps,
      videos: projVideos,
      totalSiteCountForComparison: projLocs.length,
    });
    const actionEngineRecs = generateSmartSafetyRecommendations({
      events: projEvents,
      fingerprints: projFps,
      locations: projLocs,
    });

    // Header banner (clean light-enterprise dark navy header band with orange accent strip)
    doc.setFillColor(37, 54, 74);
    doc.rect(0, 0, pageWidth, 84, 'F');
    doc.setFillColor(242, 140, 56);
    doc.rect(0, 81, pageWidth, 3, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(15.5);
    doc.setTextColor(255, 255, 255);
    doc.text('ROADSHOW — Predictive Road Safety Decision Report', margin, 36);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9.5);
    doc.setTextColor(226, 232, 240);
    doc.text('TEAM ADIT (Akshit Patel & Shah Darshil) | i-Hack IIT Bombay', margin, 54);
    doc.text(`Generated: ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`, margin, 70);
    y = 108;

    addHeading('1. Project & Junction Information');
    addWrappedText(`Report Title: ${rep.title}`, 10, true);
    addWrappedText(
      `Project: ${proj?.name || rep.projectId}  |  Type: ${rep.reportType}  |  Period: ${rep.dateRangeStart} to ${rep.dateRangeEnd}`
    );
    addWrappedText(
      `Junctions (${projLocs.length}): ${
        projLocs.map((l) => `${l.name} (${l.city}, ${l.locationType})`).join('; ') || 'None'
      }  |  Cameras: ${projCams.length}`
    );

    addHeading('2. Video Metadata');
    if (projVideos.length === 0) {
      addWrappedText('No video clips attached to this project yet.');
    } else {
      for (const vid of projVideos.slice(0, 6)) {
        const job = projJobs.find((j) => j.videoId === vid.id);
        addWrappedText(
          `• ${vid.title} (${vid.fileName}) — ${vid.width || '?'}x${vid.height || '?'} @ ${vid.fps || '?'} FPS, ${vid.durationSec}s | Analysed Frames: ${job?.analyzedFrames ?? Math.round((vid.fps || 25) * (vid.durationSec || 0))} | Engine: ${job?.engineMode || 'N/A'}`,
          9,
          true
        );
      }
    }

    addHeading('3. Detection & Tracking Summary');
    for (const vid of projVideos.slice(0, 6)) {
      const job = projJobs.find((j) => j.videoId === vid.id);
      const classDist = vid.detectionsSummary?.unique_by_class || vid.detectionsSummary?.by_class || {};
      const distStr = Object.entries(classDist)
        .filter(([, count]) => Number(count) > 0)
        .map(([cls, count]) => `${cls}: ${count}`)
        .join(', ');
      addWrappedText(
        `• ${vid.title}: Total Detections=${vid.detectionsSummary?.total_detections ?? vid.detections?.length ?? job?.detectedObjectCount ?? 0} | Unique Tracks=${vid.tracks?.length ?? vid.trajectories?.length ?? job?.trackingCount ?? 0} | Classes: ${distStr || 'None recorded'}`
      );
    }
    if (projVideos.length === 0) addWrappedText('No CV detection data available.');

    addHeading('4. Camera Calibration Information');
    for (const vid of projVideos.slice(0, 6)) {
      const cal = vid.calibration;
      addWrappedText(
        cal
          ? `• ${vid.title}: Mode=${cal.mode} | Quality=${cal.quality_label} | Mean Reprojection Error=${cal.reprojection_error_m ?? 'N/A'} m | ${cal.message}`
          : `• ${vid.title}: Uncalibrated image-space pixel mode (px, px/s).`
      );
    }

    addHeading('5. Observed Traffic Movement Patterns');
    const dirCounts = new Map<string, number>();
    for (const ev of projEvents) {
      const d = ev.movementDirection || 'Converging trajectories';
      dirCounts.set(d, (dirCounts.get(d) ?? 0) + 1);
    }
    addWrappedText(
      Array.from(dirCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([dir, cnt]) => `${dir} (${cnt})`)
        .join(' | ') || 'No movement patterns logged.'
    );

    addHeading('6. Incident Timeline');
    const chronological = projEvents.slice().sort((a, b) => a.timestampSec - b.timestampSec);
    if (chronological.length === 0) {
      addWrappedText('No conflict timeline events recorded.');
    } else {
      for (const ev of chronological.slice(0, 10)) {
        addWrappedText(
          `• T=${ev.timestampSec.toFixed(2)}s (Frame #${ev.frameNumber}) — [${ev.id}] ${ev.conflictType} (${ev.roadUsers.join(' + ')}) | Risk ${ev.riskScore}/100 (${ev.riskCategory})`
        );
      }
    }

    addHeading('7. Spatial Conflict Heatmap & Observed Hotspots');
    if (hotspots.length === 0) {
      addWrappedText('No spatial hotspots identified.');
    } else {
      for (const h of hotspots.slice(0, 6)) {
        addWrappedText(
          `• [${h.id}] ${h.zoneLabel} (${h.classificationLabel}) — ${h.eventCount} event(s), Peak ${h.maxRiskScore}/100, Dominant: ${h.dominantType}, Coords: ${
            h.centerWorldM ? `(${h.centerWorldM[0]}m, ${h.centerWorldM[1]}m)` : `Norm (${h.centerNorm[0]}, ${h.centerNorm[1]})`
          }`
        );
      }
    }

    addHeading('8. Highest-Priority Incidents');
    const topEvents = projEvents.slice().sort((a, b) => b.riskScore - a.riskScore).slice(0, 5);
    if (topEvents.length === 0) {
      addWrappedText('No high-priority incidents recorded.');
    } else {
      for (const ev of topEvents) {
        addWrappedText(
          `• [${ev.id}] ${ev.conflictType} — Risk ${ev.riskScore}/100 (${ev.riskCategory}), Confidence ${Math.round(ev.detectionConfidence * 100)}%, Tracks: ${ev.involvedTrackIds.join(' ↔ ') || 'N/A'}`,
          9.2,
          true
        );
        addWrappedText(`  Why risky: ${ev.evidenceSummary}`);
      }
    }

    addHeading('9. Evidence Frame References');
    if (topEvents.length === 0) {
      addWrappedText('No evidence frames logged.');
    } else {
      for (const ev of topEvents) {
        addWrappedText(
          `• Frame #${ev.frameNumber} (@ ${ev.timestampSec.toFixed(2)}s) | Pixel XY: ${ev.locationXy ? `(${ev.locationXy[0]}, ${ev.locationXy[1]})` : 'N/A'} | World XY: ${ev.locationWorldM ? `(${ev.locationWorldM[0]}m, ${ev.locationWorldM[1]}m)` : 'N/A'} | Video: ${ev.videoId}`
        );
      }
    }

    addHeading('10. TTC & PET Measurements');
    const ttcVals = projEvents
      .map((e) => e.estimatedTtcSec)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    const petVals = projEvents
      .map((e) => e.estimatedPetSec)
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    addWrappedText(
      `Time-to-Collision (TTC): ${
        ttcVals.length > 0
          ? `mean ${(ttcVals.reduce((a, b) => a + b, 0) / ttcVals.length).toFixed(2)}s, min ${Math.min(...ttcVals).toFixed(2)}s (n=${ttcVals.length})`
          : 'Unavailable'
      }`
    );
    addWrappedText(
      `Post-Encroachment Time (PET): ${
        petVals.length > 0
          ? `mean ${(petVals.reduce((a, b) => a + b, 0) / petVals.length).toFixed(2)}s, min ${Math.min(...petVals).toFixed(2)}s (n=${petVals.length})`
          : 'Unavailable'
      }`
    );

    addHeading('11. Conflict Fingerprints');
    if (projFps.length === 0) {
      addWrappedText('No recurring conflict fingerprints met the minimum 2-observation threshold.');
    } else {
      for (const fp of projFps.slice(0, 8)) {
        addWrappedText(
          `• [${fp.id}] ${fp.locationName} — ${fp.conflictType} (${fp.roadUserCombo}) | ${fp.observedCount} events [${fp.isPreliminary ? 'Preliminary' : 'Established'}] | Zone: ${fp.conflictZone || 'Core'}`
        );
      }
    }

    addHeading('12. Road Safety Priority Index (Observed-Footage Triage)');
    addWrappedText(
      `Site: ${priorityIndex.locationName} | Priority Score: ${priorityIndex.score}/100 (${priorityIndex.band}) | Calibration: ${priorityIndex.calibrationStatus} | Frames: ${priorityIndex.analyzedFrames} (${priorityIndex.analyzedDurationSec}s)`,
      9.2,
      true
    );
    addWrappedText(priorityIndex.limitationDisclosure);

    addHeading('13. Recommended Engineering Interventions (Smart Action Engine)');
    if (actionEngineRecs.length === 0 && projRecs.length === 0) {
      addWrappedText('No interventions generated yet.');
    } else {
      for (const act of actionEngineRecs.slice(0, 4)) {
        addWrappedText(
          `• [${act.priorityLevel} · Rank ${act.priorityScore}] ${act.identifiedIssue} (${act.implementationComplexity} complexity)`,
          9.2,
          true
        );
        addWrappedText(`  Proposal: ${act.suggestedIntervention}`);
      }
      for (const rec of projRecs.slice(0, 3)) {
        addWrappedText(`• [Saved · ${rec.priority}] ${rec.title} (${rec.status}): ${rec.rationale}`);
      }
    }

    addHeading('14. Digital Twin Before-and-After Scenario Comparison');
    if (topLoc) {
      const topEventsLoc = projEvents.filter((e) => e.locationId === topLoc.id);
      const dtSim = runDigitalTwinScenario({
        location: topLoc,
        events: topEventsLoc,
        videos: projVideos.filter((v) => v.locationId === topLoc.id),
        selectedInterventions: [
          'pedestrian_crossing_relocation',
          'lane_separation',
          'modified_signal_timing',
        ],
      });
      addWrappedText(
        `${dtSim.simulationTypeLabel} (${dtSim.geometryMode}) for ${topLoc.name}:`,
        9.2,
        true
      );
      addWrappedText(
        `  Exposure Score: ${dtSim.baseline.modelledConflictExposureScore} -> ${dtSim.proposed.modelledConflictExposureScore} (${dtSim.deltas.conflictExposureDeltaPct}%) | Clearance Gain: +${dtSim.deltas.estimatedSeparationGainPct}% | TTC Shift: ${dtSim.deltas.modelledTtcDeltaSec !== null ? `+${dtSim.deltas.modelledTtcDeltaSec}s` : 'N/A'} | PET Shift: ${dtSim.deltas.modelledPetDeltaSec !== null ? `+${dtSim.deltas.modelledPetDeltaSec}s` : 'N/A'}`
      );
    } else {
      addWrappedText('No monitored junction available for Digital Twin comparison.');
    }

    addHeading('15. Data Quality, Confidence & Technical Limitations');
    addWrappedText(`Analyst Summary: ${rep.summary}`);
    if (rep.aiExecutiveSummary) {
      addWrappedText(`Gemini AI Executive Narrative (grounded in project data):\n${rep.aiExecutiveSummary}`);
    }
    addWrappedText(
      'Limitations & Integrity Notice: (a) Computer vision outputs (YOLOv8 boxes, ByteTrack IDs) are direct observations subject to camera occlusion; (b) Provisional risk scores and the Road Safety Priority Index are safety-triage indicators, NOT validated accident probabilities; (c) Uncalibrated videos express speed and distance strictly in pixels; (d) Digital Twin intervention comparisons are parametric geometric scenario estimates requiring physical municipal engineering survey prior to construction.'
    );

    if (!isDemoMode) {
      try {
        const pdfBase64 = doc.output('datauristring').split(',')[1] || '';
        if (pdfBase64) {
          void roadshadowFetch(
            `/api/workspace/reports/${encodeURIComponent(rep.id)}/artifacts/pdf`,
            {
              method: 'POST',
              isDemoMode: false,
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ contentBase64: pdfBase64 }),
            }
          ).catch(() => {});
        }
      } catch {
        // Non-blocking artifact archival
      }
    }
    doc.save(`roadshadow_report_${rep.id}.pdf`);
    pushToast({
      type: 'success',
      title: '15-Section Competition PDF Downloaded',
      description: `Saved roadshadow_report_${rep.id}.pdf`,
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[26px] sm:text-[32px] font-normal tracking-tight text-[#344B45]">Automated Safety Reports</h1>
        <p className="text-sm text-[#52645C] mt-1">
          Generate municipal audit briefs with verified metrics snapshots, optional Gemini executive summaries, and PDF/CSV/JSON/Print export.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 min-w-0">
        <form
          onSubmit={handleCreate}
          className="lg:col-span-5 min-w-0 bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-5 space-y-4"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[#344B45]">Generate Report</h2>
            {canCreate && (
              <button
                type="button"
                disabled={aiBusy}
                onClick={handleGenerateAiSummary}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-[#EDF4EC] border border-[#344B45]/50 text-[#398B78] text-xs font-medium rounded-full hover:bg-[#D5E0D0]"
              >
                {aiBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Cpu className="w-3.5 h-3.5" />}
                Summarize with Gemini
              </button>
            )}
          </div>

          {aiError && (
            <div role="alert" className="p-3 rounded-md bg-[#D97868]/10 border border-[#D97868]/40 text-xs text-[#344B45] flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-[#D97868] shrink-0 mt-0.5" />
              <span>{aiError}</span>
            </div>
          )}

          <div>
            <label htmlFor="rep-title" className="block text-xs text-[#52645C] mb-1">
              Report Title *
            </label>
            <input
              id="rep-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Anand Municipal Safety Review — Q4"
              className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-2 text-sm text-[#344B45]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label htmlFor="rep-proj" className="block text-xs text-[#52645C] mb-1">
                Project
              </label>
              <select
                id="rep-proj"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-1.5 text-sm text-[#344B45]"
              >
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="rep-type" className="block text-xs text-[#52645C] mb-1">
                Report Type
              </label>
              <select
                id="rep-type"
                value={reportType}
                onChange={(e) => setReportType(e.target.value as SafetyReport['reportType'])}
                className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-1.5 text-sm text-[#344B45]"
              >
                {REPORT_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="rep-start" className="block text-xs text-[#52645C] mb-1">
                Start Date
              </label>
              <input
                id="rep-start"
                type="date"
                value={dateRangeStart}
                onChange={(e) => setDateRangeStart(e.target.value)}
                className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-1.5 text-sm font-mono text-[#344B45]"
              />
            </div>
            <div>
              <label htmlFor="rep-end" className="block text-xs text-[#52645C] mb-1">
                End Date
              </label>
              <input
                id="rep-end"
                type="date"
                value={dateRangeEnd}
                onChange={(e) => setDateRangeEnd(e.target.value)}
                className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-1.5 text-sm font-mono text-[#344B45]"
              />
            </div>
          </div>

          <div>
            <label htmlFor="rep-summary" className="block text-xs text-[#52645C] mb-1">
              Analyst Summary
            </label>
            <textarea
              id="rep-summary"
              rows={4}
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="Document key location findings, field observations, and provisional risk caveats..."
              className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-2 text-sm text-[#344B45]"
            />
          </div>

          {aiExecutiveSummary && (
            <div className="p-3 rounded-md bg-[#EDF4EC] border border-[#344B45]/40 text-xs text-[#344B45] whitespace-pre-line">
              {aiExecutiveSummary}
            </div>
          )}

          {formError && (
            <p role="alert" className="text-xs text-[#D97868]">
              {formError}
            </p>
          )}

          <button
            type="submit"
            disabled={!canCreate}
            className="w-full px-4 py-2 bg-[#E9B94D] hover:bg-[#DBA738] disabled:opacity-50 text-[#344B45] border border-[#CFA032] text-sm font-medium rounded-full"
          >
            Save Safety Report
          </button>
        </form>

        <div className="lg:col-span-7 min-w-0 space-y-4">
          {scopedReports.length === 0 ? (
            <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-10 text-center text-sm text-[#52645C]">
              No road safety reports generated yet.
            </div>
          ) : (
            scopedReports.map((rep) => (
              <div
                key={rep.id}
                className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-5 space-y-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-[#398B78]">
                      <FileText className="w-3.5 h-3.5" />
                      <span>{rep.reportType}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-[#52645C]">
                        {rep.dateRangeStart} to {rep.dateRangeEnd}
                      </span>
                    </div>
                    <h3 className="text-base font-semibold text-[#344B45] mt-1">{rep.title}</h3>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => downloadPdf(rep)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#F28C38] hover:bg-[#D97322] text-xs font-medium text-white rounded-md whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Download PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadCsv(rep)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#EDF4EC] border border-[#DCE5DC] hover:border-[#B9D9CC] text-xs text-[#344B45] rounded-md whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      CSV
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadJson(rep)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#EDF4EC] border border-[#DCE5DC] hover:border-[#B9D9CC] text-xs text-[#344B45] rounded-md whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      JSON
                    </button>
                    <button
                      type="button"
                      onClick={() => window.print()}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#EDF4EC] border border-[#DCE5DC] hover:border-[#B9D9CC] text-xs text-[#344B45] rounded-md whitespace-nowrap"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Print
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 p-3 rounded-md bg-[#EDF4EC] border border-[#DCE5DC] text-xs">
                  <div>
                    <p className="text-[#52645C]">Videos</p>
                    <p className="font-mono font-semibold text-[#344B45]">
                      {rep.metricsSnapshot?.videosAnalyzed ??
                        (rep.metricsSnapshot as Record<string, unknown> | undefined)?.processedVideos ??
                        '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#52645C]">Events</p>
                    <p className="font-mono font-semibold text-[#344B45]">
                      {rep.metricsSnapshot?.totalEvents ?? '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#D97868]">Critical</p>
                    <p className="font-mono font-semibold text-[#344B45]">
                      {rep.metricsSnapshot?.criticalEvents ?? '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#398B78]">High</p>
                    <p className="font-mono font-semibold text-[#344B45]">
                      {rep.metricsSnapshot?.highEvents ?? '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#398B78]">Verified</p>
                    <p className="font-mono font-semibold text-[#344B45]">
                      {rep.metricsSnapshot?.verifiedEvents ?? '—'}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#398B78]">Patterns</p>
                    <p className="font-mono font-semibold text-[#344B45]">
                      {rep.metricsSnapshot?.fingerprintsIdentified ?? '—'}
                    </p>
                  </div>
                </div>

                <p className="text-sm text-[#52645C] leading-relaxed">{rep.summary}</p>

                {rep.aiExecutiveSummary && (
                  <div className="p-3.5 rounded-md bg-[#EDF4EC] border border-[#344B45]/35 text-xs text-[#344B45] whitespace-pre-line leading-relaxed">
                    <p className="font-semibold text-[#398B78] mb-1">Gemini Executive Brief</p>
                    {rep.aiExecutiveSummary}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      </div>

      {/* Phase 6.8 Authority Operational Performance & Maintenance Accountability */}
      <AuthorityOperationalReportsSection
        dateRangeStart={dateRangeStart}
        dateRangeEnd={dateRangeEnd}
        isDemoMode={isDemoMode}
        canCreate={canCreate}
        onToast={pushToast}
      />
    </div>
  );
}

function AuthorityOperationalReportsSection({
  dateRangeStart,
  dateRangeEnd,
  isDemoMode,
  canCreate,
  onToast,
}: {
  dateRangeStart: string;
  dateRangeEnd: string;
  isDemoMode: boolean;
  canCreate: boolean;
  onToast: (t: { type: 'success' | 'error' | 'info' | 'warning'; title: string; description?: string }) => void;
}) {
  const [metrics, setMetrics] = useState<OperationalMetricsSummary | null>(null);
  const [opReports, setOpReports] = useState<OperationalReportRecord[]>([]);
  const [opTitle, setOpTitle] = useState('');

  const loadOpReports = async () => {
    if (isDemoMode) return;
    const q = new URLSearchParams();
    if (dateRangeStart) q.set('dateFrom', dateRangeStart);
    if (dateRangeEnd) q.set('dateTo', dateRangeEnd);
    const resp = await roadshadowFetch(`/api/phase6/reports?${q.toString()}`);
    if (resp.ok) {
      const d = await resp.json();
      setMetrics(d.metrics || null);
      setOpReports(Array.isArray(d.reports) ? d.reports : []);
    }
  };

  useEffect(() => {
    void loadOpReports();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isDemoMode, dateRangeStart, dateRangeEnd]);

  const handleGenerateOpReport = async (e: React.FormEvent) => {
    e.preventDefault();
    const resp = await roadshadowFetch('/api/phase6/reports', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        reportType: 'Authority Operational Audit',
        title: opTitle || `Authority Operational Review (${dateRangeStart} to ${dateRangeEnd})`,
        filters: { dateFrom: dateRangeStart, dateTo: dateRangeEnd },
      }),
    });
    const d = await resp.json();
    if (!resp.ok) {
      onToast({ type: 'error', title: 'Operational Report Failed', description: d.error || 'Error' });
      return;
    }
    onToast({ type: 'success', title: 'Authority Report Generated', description: `Saved ${d.report.id}` });
    setOpTitle('');
    await loadOpReports();
  };

  return (
    <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-5 space-y-4">
      <div>
        <h2 className="text-base font-bold text-[#344B45]">Authority Operational Performance &amp; Accountability</h2>
        <p className="text-xs text-[#52645C] mt-0.5">
          Calculated directly from verified SQLite incident &amp; inspection timestamps (unreviewed/incomplete records excluded and disclosed).
        </p>
      </div>

      {metrics && (
        <div className="space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5 text-xs">
            {[
              { label: 'Avg Review (hrs)', val: metrics.avgReviewHours ?? 'N/A' },
              { label: 'Avg Assign (hrs)', val: metrics.avgAssignmentHours ?? 'N/A' },
              { label: 'Avg Complete (hrs)', val: metrics.avgInspectionCompletionHours ?? 'N/A' },
              { label: 'Open Incidents', val: metrics.openIncidents },
              { label: 'Resolved Incidents', val: metrics.resolvedIncidents },
              { label: 'Overdue Tasks', val: metrics.overdueTasks },
              { label: 'Repeat Defects', val: metrics.repeatedlyObservedDefects },
            ].map((m) => (
              <div key={m.label} className="p-2.5 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC]">
                <p className="text-[10px] text-[#52645C]">{m.label}</p>
                <p className="font-mono font-bold text-[#344B45] mt-0.5">{m.val}</p>
              </div>
            ))}
          </div>
          {metrics.exclusionsDisclosed.length > 0 && (
            <div className="text-[11px] text-[#52645C] bg-[#EDF4EC] rounded-lg px-3 py-2 border border-[#DCE5DC]">
              {metrics.exclusionsDisclosed.join(' · ')}
            </div>
          )}
        </div>
      )}

      {canCreate && (
        <form onSubmit={handleGenerateOpReport} className="flex flex-wrap gap-2 text-xs">
          <input
            type="text"
            value={opTitle}
            onChange={(e) => setOpTitle(e.target.value)}
            placeholder="Operational report title..."
            className="flex-1 min-w-[220px] px-3 py-1.5 rounded-lg border border-[#DCE5DC] bg-[#F5F8F2]"
          />
          <button type="submit" className="px-4 py-1.5 rounded-full bg-[#344B45] text-white font-medium">
            Snapshot Operational Report
          </button>
        </form>
      )}

      {opReports.length > 0 && (
        <div className="space-y-2 text-xs">
          {opReports.map((r) => (
            <div key={r.id} className="p-3 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC] space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-[#344B45]">
                  {r.title} <span className="font-mono font-normal text-[#52645C]">({r.id})</span>
                </span>
                <span className="text-[11px] font-mono text-[#52645C]">
                  {new Date(r.createdAt).toLocaleString()} · {r.generatedByName}
                </span>
              </div>
              <p className="text-[#52645C]">{r.summaryText}</p>
              <p className="text-[10px] text-[#52645C] italic">{r.limitationsText}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
