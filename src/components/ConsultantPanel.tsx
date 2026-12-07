import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Bot, ExternalLink, Loader2, Send, ShieldCheck, Sparkles } from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import { answerSafetyConsultantQuestion } from '../engine/safetyConsultant';
import { computeRoadSafetyPriorityIndex } from '../engine/safetyPriorityIndex';
import { generateSmartSafetyRecommendations } from '../engine/actionEngine';
import { runDigitalTwinScenario } from '../engine/digitalTwinSimulator';
import { roadshadowFetch } from '../lib/apiClient';
import type {
  DigitalTwinInterventionId,
  RoadDefectRecord,
  RoadRiskAssessmentRecord,
  SafetyConsultantAnswer,
  TrafficIntelligenceRecord,
} from '../types/roadshadow';

const QUICK_PROMPTS = [
  'Which location has the highest observed conflict frequency?',
  'What was the most common conflict type?',
  'Were any potholes or road cracks detected?',
  'Which video had the highest traffic congestion or wrong-way events?',
  'Which road location has the highest experimental risk score?',
  'Show the evidence behind the highest-risk incident',
];

export function ConsultantPanel({
  compact = false,
  activeDigitalTwinInterventions = ['modified_signal_timing', 'dedicated_pedestrian_crossing'],
}: {
  compact?: boolean;
  activeDigitalTwinInterventions?: DigitalTwinInterventionId[];
}) {
  const {
    conflictEvents,
    conflictFingerprints,
    locations,
    videos,
    selectedProjectId,
    isDemoMode,
    currentUser,
  } = useRoadshadow();
  const navigate = useNavigate();

  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<SafetyConsultantAnswer | null>(null);
  const [roadDefects, setRoadDefects] = useState<RoadDefectRecord[]>([]);
  const [trafficRecords, setTrafficRecords] = useState<TrafficIntelligenceRecord[]>([]);
  const [riskAssessments, setRiskAssessments] = useState<RoadRiskAssessmentRecord[]>([]);

  useEffect(() => {
    if (isDemoMode || !currentUser) return;
    let active = true;
    void (async () => {
      try {
        const [rdRes, trRes, rkRes] = await Promise.all([
          roadshadowFetch('/api/road-damage', { isDemoMode, demoRole: currentUser.role }),
          roadshadowFetch('/api/traffic-intelligence', { isDemoMode, demoRole: currentUser.role }),
          roadshadowFetch('/api/risk-intelligence', { isDemoMode, demoRole: currentUser.role }),
        ]);
        if (!active) return;
        if (rdRes.ok) {
          const d = await rdRes.json();
          if (Array.isArray(d.defects)) setRoadDefects(d.defects);
        }
        if (trRes.ok) {
          const d = await trRes.json();
          if (Array.isArray(d.records)) setTrafficRecords(d.records);
        }
        if (rkRes.ok) {
          const d = await rkRes.json();
          const combined = [
            ...(Array.isArray(d.locationAssessments) ? d.locationAssessments : []),
            ...(Array.isArray(d.videoAssessments) ? d.videoAssessments : []),
          ];
          setRiskAssessments(combined);
        }
      } catch {
        // Optional enrichment; fallback cleanly
      }
    })();
    return () => {
      active = false;
    };
  }, [currentUser, isDemoMode]);

  const scoped = useMemo(() => {
    const events = conflictEvents.filter((e) =>
      selectedProjectId === 'ALL' ? true : e.projectId === selectedProjectId
    );
    const fps = conflictFingerprints.filter((fp) =>
      selectedProjectId === 'ALL' ? true : fp.projectId === selectedProjectId
    );
    const locs = locations.filter((l) =>
      selectedProjectId === 'ALL' ? true : l.projectId === selectedProjectId
    );
    const vids = videos.filter((v) =>
      selectedProjectId === 'ALL' ? true : v.projectId === selectedProjectId
    );
    const targetLoc = locs[0] || locations[0];
    const priorityIndex = computeRoadSafetyPriorityIndex({
      location: targetLoc || null,
      events,
      fingerprints: fps,
      videos: vids,
      totalSiteCountForComparison: locs.length,
    });
    const recommendations = generateSmartSafetyRecommendations({
      events,
      fingerprints: fps,
      locations: locs.length > 0 ? locs : locations,
    });
    const digitalTwinComparison = targetLoc
      ? runDigitalTwinScenario({
          location: targetLoc,
          events: events.filter((e) => e.locationId === targetLoc.id),
          videos: vids,
          selectedInterventions: activeDigitalTwinInterventions,
        })
      : null;

    return { events, fps, locs, vids, priorityIndex, recommendations, digitalTwinComparison };
  }, [
    conflictEvents,
    conflictFingerprints,
    locations,
    videos,
    selectedProjectId,
    activeDigitalTwinInterventions,
  ]);

  const askQuestion = async (rawQ: string) => {
    const trimmed = rawQ.trim();
    if (trimmed.length < 3) return;
    setQuestion(trimmed);
    const deterministic = answerSafetyConsultantQuestion(trimmed, {
      events: scoped.events,
      fingerprints: scoped.fps,
      locations: scoped.locs.length > 0 ? scoped.locs : locations,
      priorityIndex: scoped.priorityIndex,
      recommendations: scoped.recommendations,
      digitalTwinComparison: scoped.digitalTwinComparison,
      roadDefects: roadDefects.filter((d) =>
        selectedProjectId === 'ALL' ? true : d.projectId === selectedProjectId
      ),
      trafficRecords: trafficRecords.filter((t) =>
        selectedProjectId === 'ALL' ? true : t.projectId === selectedProjectId
      ),
      riskAssessments: riskAssessments.filter((r) =>
        selectedProjectId === 'ALL' ? true : r.projectId === selectedProjectId
      ),
    });
    setAnswer(deterministic);

    setBusy(true);
    try {
      const resp = await roadshadowFetch('/api/ai/consultant', {
        method: 'POST',
        isDemoMode,
        demoRole: currentUser?.role,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: trimmed,
          deterministicAnswer: deterministic,
          evidenceSnapshot: {
            priorityIndex: scoped.priorityIndex.score,
            eventCount: scoped.events.length,
            topRecs: scoped.recommendations.slice(0, 3),
          },
        }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as SafetyConsultantAnswer;
        if (data?.answer) {
          setAnswer(data);
        }
      }
    } catch {
      // Deterministic retrieval result is already shown cleanly
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] p-5 shadow-2xs space-y-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-lg bg-[#398B78]/12 border border-[#398B78]/30 flex items-center justify-center shrink-0">
            <Bot className="w-4 h-4 text-[#398B78]" />
          </div>
          <div>
            <h3 className="text-base font-bold text-[#344B45] flex items-center gap-2">
              <span>AI Road Safety Consultant</span>
              <span className="text-[11px] font-medium px-2 py-0.5 rounded-full bg-[#EDF4EC] text-[#344B45] border border-[#DCE5DC]">
                Evidence-Grounded
              </span>
            </h3>
            <p className="text-xs text-[#52645C]">
              Queries real incident IDs, timestamps, TTC/PET metrics, and Digital Twin comparisons — never invents events.
            </p>
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {(compact ? QUICK_PROMPTS.slice(0, 4) : QUICK_PROMPTS).map((prompt) => (
          <button
            key={prompt}
            type="button"
            onClick={() => void askQuestion(prompt)}
            className="text-xs px-2.5 py-1.5 rounded-lg bg-[#F5F8F2] hover:bg-[#EDF4EC] text-[#344B45] border border-[#DCE5DC] transition-colors text-left"
          >
            {prompt}
          </button>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          void askQuestion(question);
        }}
        className="flex gap-2"
      >
        <input
          type="text"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="Ask about pedestrian risks, incident IDs, TTC/PET evidence, or Digital Twin comparisons..."
          aria-label="Ask AI Road Safety Consultant"
          className="flex-1 bg-[#F5F8F2] border border-[#DCE5DC] rounded-lg px-3.5 py-2 text-sm text-[#344B45] placeholder:text-[#52645C] focus:outline-none focus:ring-2 focus:ring-[#398B78]"
        />
        <button
          type="submit"
          disabled={busy || question.trim().length < 3}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#398B78] hover:bg-[#2F7565] disabled:opacity-50 text-white text-sm font-semibold transition-colors shrink-0"
        >
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          <span>Ask</span>
        </button>
      </form>

      {answer && (
        <div className="p-4 rounded-xl bg-[#F5F8F2] border border-[#DCE5DC] space-y-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#398B78]">
              {answer.generatedBy === 'gemini_grounded_retrieval' ? (
                <>
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Gemini Phrasing + Deterministic Evidence Retrieval</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-3.5 h-3.5" />
                  <span>Deterministic Evidence Retrieval (Offline-Safe)</span>
                </>
              )}
            </span>
          </div>

          <p className="text-sm text-[#344B45] leading-relaxed">{answer.answer}</p>

          {answer.unsupportedNotice && (
            <p className="text-xs px-3 py-2 rounded-lg bg-[#E9B94D]/15 border border-[#E9B94D]/35 text-[#8A5608]">
              Unsupported query boundary: {answer.unsupportedNotice}
            </p>
          )}

          {answer.groundedFacts.length > 0 && (
            <ul className="space-y-1 text-xs text-[#52645C]">
              {answer.groundedFacts.map((fact, idx) => (
                <li key={idx} className="font-mono">
                  • {fact}
                </li>
              ))}
            </ul>
          )}

          {answer.citations.length > 0 && (
            <div className="pt-2 border-t border-[#DCE5DC] flex flex-wrap items-center gap-2">
              <span className="text-[11px] font-semibold text-[#52645C]">Cited Incidents:</span>
              {answer.citations.map((c) => (
                <button
                  key={c.incidentId}
                  type="button"
                  onClick={() =>
                    navigate(
                      c.videoId
                        ? `/video-analysis/${c.videoId}?t=${c.timestampSec}&event=${c.incidentId}`
                        : `/events?event=${c.incidentId}`
                    )
                  }
                  className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#FFFFFF] hover:bg-[#EDF4EC] border border-[#DCE5DC] text-[11px] font-mono text-[#344B45]"
                >
                  <span>
                    {c.incidentId} @ {c.timestampSec}s ({c.riskScore}/100)
                  </span>
                  <ExternalLink className="w-3 h-3 text-[#398B78]" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
