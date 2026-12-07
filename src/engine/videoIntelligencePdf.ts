import { jsPDF } from 'jspdf';
import { formatVideoTimestamp } from './videoIntelligenceSummary';
import type { RoadshadowAiVideoSummary, VideoRecord } from '../types/roadshadow';

/**
 * Generates and downloads a clean 8-section PDF report for the ROADSHADOW AI VIDEO SUMMARY.
 * Every claim comes strictly from analyzed telemetry and documented thresholds.
 */
export function downloadAiVideoSummaryPdf(
  video: VideoRecord,
  summary: RoadshadowAiVideoSummary
): string {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 42;
  const maxWidth = pageWidth - marginX * 2;
  let y = 52;

  const ensureSpace = (needed = 42) => {
    if (y + needed > pageHeight - 48) {
      doc.addPage();
      y = 50;
    }
  };

  const addSectionHeader = (title: string) => {
    ensureSpace(46);
    y += 8;
    doc.setFillColor(244, 247, 250);
    doc.roundedRect(marginX, y - 14, maxWidth, 22, 3, 3, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(37, 54, 74); // #25364A
    doc.text(title, marginX + 8, y + 1);
    y += 20;
  };

  const addBody = (text: string, opts?: { bold?: boolean; indent?: number; color?: [number, number, number] }) => {
    const indent = opts?.indent ?? 0;
    doc.setFont('helvetica', opts?.bold ? 'bold' : 'normal');
    doc.setFontSize(9.5);
    const rgb = opts?.color ?? [55, 65, 81];
    doc.setTextColor(rgb[0], rgb[1], rgb[2]);
    const lines = doc.splitTextToSize(text, maxWidth - indent) as string[];
    for (const line of lines) {
      ensureSpace(16);
      doc.text(line, marginX + indent, y);
      y += 13;
    }
  };

  // Document Header
  doc.setFillColor(22, 166, 182); // #16A6B6
  doc.rect(0, 0, pageWidth, 8, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.setTextColor(37, 54, 74);
  doc.text('ROADSHADOW AI VIDEO SUMMARY', marginX, y);
  y += 18;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(94, 113, 133);
  doc.text(
    `Video: ${video.title} (${summary.videoOverview.fileName}) · Generated: ${new Date(summary.generatedAt).toLocaleString()}`,
    marginX,
    y
  );
  y += 14;
  doc.text(
    `Engine: ${summary.generatorMode === 'local_cv_plus_gemini' ? 'Local YOLOv8 + ByteTrack + Grounded Gemini Narrative' : 'Local YOLOv8 + ByteTrack Deterministic Intelligence'}`,
    marginX,
    y
  );
  y += 10;

  // Section 1: Executive Summary
  addSectionHeader('1. Executive Summary');
  addBody(summary.executiveSummary);
  addBody(
    `Coverage Status: ${summary.coverageComplete ? 'Complete full-video coverage' : 'INCOMPLETE / PARTIAL COVERAGE'} — ${summary.coverageNote}`,
    {
      bold: true,
      color: summary.coverageComplete ? [39, 155, 105] : [185, 28, 28],
    }
  );

  // Section 2: Video Overview
  addSectionHeader('2. Video Overview');
  const ov = summary.videoOverview;
  addBody(
    `File Name: ${ov.fileName} | Camera: ${ov.cameraIdentifier} | Duration: ${formatVideoTimestamp(ov.durationSec)} (${ov.durationSec.toFixed(1)}s) | Resolution: ${ov.resolution} @ ${ov.fps} fps`
  );
  addBody(
    `Analysis Started: ${new Date(ov.analysisStartedAt).toLocaleString()} | Completed: ${new Date(ov.analysisCompletedAt).toLocaleString()}`
  );
  addBody(
    `Unique Tracked Vehicles: ${ov.totalTrackedVehicles} | Unique Pedestrians: ${ov.totalPedestrians} | Flagged Safety Events: ${ov.totalDetectedEvents}`
  );

  // Section 3: Major Incidents
  addSectionHeader(`3. Major Incidents (${summary.majorIncidents.length})`);
  if (summary.majorIncidents.length === 0) {
    addBody('No dangerous conflicts, possible collisions, or high-risk traffic interactions exceeded reporting thresholds.');
  } else {
    summary.majorIncidents.forEach((inc, idx) => {
      ensureSpace(64);
      addBody(
        `${idx + 1}. [${inc.severity}${inc.verificationStateLabel ? ` · ${inc.verificationStateLabel}` : ''}] ${inc.category} at ${inc.timestampLabel} (${inc.durationSec.toFixed(1)}s) — Confidence ${Math.round(inc.confidenceScore * 100)}%`,
        { bold: true }
      );
      addBody(
        `Involved: ${inc.objectsInvolved.join(', ')} (${inc.trackIds.join(' ↔ ') || 'N/A'}) · TTC: ${inc.ttcSec !== null ? `${inc.ttcSec.toFixed(2)}s` : 'N/A'} · PET: ${inc.petSec !== null ? `${inc.petSec.toFixed(2)}s` : 'N/A'} · Sep: ${inc.minSeparationText}`,
        { indent: 12 }
      );
      if (inc.fusionReasons && inc.fusionReasons.length > 0) {
        addBody(`Evidence Fusion: ${inc.fusionReasons.slice(0, 2).join('; ')}`, { indent: 12 });
      }
      addBody(`${inc.description} [${inc.verificationStatus}]`, { indent: 12 });
      y += 4;
    });
  }

  // Section 4: Chronological Event Timeline
  addSectionHeader(`4. Chronological Event Timeline (${summary.chronologicalTimeline.length})`);
  summary.chronologicalTimeline.slice(0, 60).forEach((item) => {
    addBody(
      `[${item.timestampLabel}] [${item.severity}] ${item.title} — ${item.description}`,
      { indent: 6 }
    );
  });
  if (summary.chronologicalTimeline.length > 60) {
    addBody(`(${summary.chronologicalTimeline.length - 60} additional timeline entries available in JSON/CSV export.)`, {
      indent: 6,
      color: [94, 113, 133],
    });
  }

  // Section 5: Safety Analysis
  addSectionHeader('5. Safety Analysis');
  const sa = summary.safetyAnalysis;
  addBody(`Most Concerning Observation: ${sa.mostConcerningTitle}`, { bold: true });
  addBody(`Reasoning: ${sa.whyFlagged}`);
  addBody(`Road Users Involved: ${sa.roadUsersInvolved.length > 0 ? sa.roadUsersInvolved.join(', ') : 'None flagged'}`);
  sa.supportingEvidence.forEach((evText) => {
    addBody(`• ${evText}`, { indent: 10 });
  });
  if (sa.humanVerificationRequired) {
    addBody('Verification Note: Automated risk indicators require qualified human operator review before official incident confirmation or enforcement action.', {
      bold: true,
      color: [180, 83, 9],
    });
  }

  // Section 6: Unusual Activity Report
  addSectionHeader(`6. Unusual Activity Report (${summary.unusualActivityReport.length})`);
  if (summary.unusualActivityReport.length === 0) {
    addBody('No unusual movement patterns, stationary obstructions, pedestrian clusters, or restricted-zone entries crossed configured automated thresholds.');
  } else {
    summary.unusualActivityReport.forEach((ua, idx) => {
      addBody(
        `${idx + 1}. [${ua.activity_type} · ${ua.category_label}] at ${formatVideoTimestamp(ua.timestamp)} (duration ${ua.duration_sec.toFixed(1)}s, confidence ${Math.round(ua.confidence * 100)}%)`,
        { bold: true }
      );
      addBody(`${ua.description} (Track IDs: ${ua.track_ids.join(', ') || 'N/A'}; Requires human review)`, {
        indent: 12,
      });
    });
  }

  // Section 7: Traffic Statistics
  addSectionHeader('7. Traffic Statistics (Unique Tracked IDs — Deduplicated)');
  const ts = summary.trafficStatistics;
  addBody(
    `Cars: ${ts.cars} | Motorcycles: ${ts.motorcycles} | Buses: ${ts.buses} | Trucks: ${ts.trucks} | Bicycles: ${ts.bicycles} | Pedestrians: ${ts.pedestrians} | Other: ${ts.otherVehicles}`
  );
  addBody(
    `Total Unique Tracked Road Users: ${ts.totalTrackedObjects} | Total Flagged Conflicts: ${ts.totalFlaggedEvents} | Unusual Activity Flags: ${ts.totalUnusualActivities}`
  );
  const intervalRows = ts.hourlySummaries.length > 1 ? ts.hourlySummaries : ts.intervals;
  if (intervalRows.length > 0) {
    addBody(
      ts.hourlySummaries.length > 1 ? 'Hourly Traffic & Event Breakdown:' : 'Time-Interval Traffic & Event Breakdown:',
      { bold: true }
    );
    intervalRows.slice(0, 24).forEach((iv) => {
      addBody(
        `• ${iv.label}: ${iv.active_vehicles} vehicles, ${iv.active_pedestrians} pedestrians, density ${iv.density_level}, dominant flow ${iv.dominant_flow}, ${iv.event_count} event(s)`,
        { indent: 10 }
      );
    });
  }

  // Section 8: Recommendations
  addSectionHeader(`8. Automated Recommendations (${summary.recommendations.length})`);
  summary.recommendations.forEach((rec, idx) => {
    addBody(`${idx + 1}. ${rec.title} [Automated — Requires Engineering Review]`, { bold: true });
    addBody(rec.rationale, { indent: 12 });
  });

  if (summary.roadDamageAnalysis) {
    const rd = summary.roadDamageAnalysis;
    addSectionHeader(`9. Road Damage Analysis (${rd.uniqueDefects} unique defects)`);
    addBody(
      `Inspection Status: ${rd.inspectionStatus} | Categories: ${Object.entries(rd.countsByCategory).map(([k, v]) => `${k}=${v}`).join(', ') || 'None detected'}`
    );
    rd.topDefects.forEach((d, idx) => {
      addBody(
        `${idx + 1}. ${d.defectId} [${d.category}] Severity ${d.severity} (Confidence ${Math.round(d.confidence * 100)}%) @ ${formatVideoTimestamp(d.timestampSec)} (${d.observationCount} obs)`,
        { indent: 10 }
      );
    });
    addBody(`Limitations: ${rd.limitationsNote}`, { indent: 6, color: [94, 113, 133] });
  }

  if (summary.trafficOverviewExtended || summary.riskInsights) {
    addSectionHeader('10. Traffic Intelligence & Experimental Risk Summary');
    if (summary.trafficOverviewExtended) {
      const tx = summary.trafficOverviewExtended;
      addBody(
        `Density: ${tx.overallDensityLevel} | Peak Concurrent: ${tx.peakConcurrentVehicles} | Congestion Windows: ${tx.congestionEventsCount} | Wrong-Way: ${tx.wrongWayCount} (${tx.wrongWayStatus}) | Sudden Braking: ${tx.suddenBrakingCount}`
      );
      addBody(tx.measurementDisclaimer, { indent: 6, color: [94, 113, 133] });
    }
    if (summary.riskInsights) {
      const rk = summary.riskInsights;
      addBody(
        `[EXPERIMENTAL] Risk Category: ${rk.riskCategory}${rk.riskScore !== null ? ` (${rk.riskScore}/100)` : ''} | Data Completeness: ${rk.dataCompletenessPct}%`,
        { bold: true }
      );
      rk.contributingFactors.forEach((f) => {
        addBody(`• ${f.factor} (+${f.points} pts, ${f.source}): ${f.detail}`, { indent: 10 });
      });
      addBody(`Next Action: ${rk.suggestedNextAction}`, { indent: 6 });
    }
  }

  // Page footers
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(120, 130, 145);
    doc.text(
      `ROADSHADOW 2.0 Local-First AI Video Intelligence · Evidence-grounded automated report (human review advised)`,
      marginX,
      pageHeight - 22
    );
    doc.text(`Page ${p} of ${totalPages}`, pageWidth - marginX - 55, pageHeight - 22);
  }

  const safeSlug = video.fileName.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '_') || video.id;
  const outName = `ROADSHADOW_AI_Summary_${safeSlug}.pdf`;
  doc.save(outName);
  return outName;
}
