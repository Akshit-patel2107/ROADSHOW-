import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, Cpu, FlaskConical, Lightbulb, Loader2, Plus, Save, ShieldCheck } from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import { RiskIndicator } from '../components/RiskBadge';
import { ConsultantPanel } from '../components/ConsultantPanel';
import { generateSmartSafetyRecommendations } from '../engine/actionEngine';
import { canPerformAction } from '../engine/validation';
import { roadshadowFetch } from '../lib/apiClient';
import type { ActionEngineRecommendation, RiskCategory, SafetyRecommendation } from '../types/roadshadow';

const CATEGORIES: SafetyRecommendation['category'][] = [
  'Engineering',
  'Signal Timing',
  'Signage & Marking',
  'Enforcement',
  'Pedestrian Infrastructure',
];

const STATUSES: SafetyRecommendation['status'][] = [
  'Proposed',
  'Under review',
  'Approved',
  'Implemented',
  'Deferred',
];

export function RecommendationsPage() {
  const {
    recommendations,
    locations,
    projects,
    conflictEvents,
    conflictFingerprints,
    selectedProjectId,
    currentUser,
    isDemoMode,
    createRecommendation,
    updateRecommendationStatus,
    pushToast,
  } = useRoadshadow();
  const navigate = useNavigate();

  const smartActionRecs = useMemo(() => {
    const evs = conflictEvents.filter((e) =>
      selectedProjectId === 'ALL' ? true : e.projectId === selectedProjectId
    );
    const fps = conflictFingerprints.filter((fp) =>
      selectedProjectId === 'ALL' ? true : fp.projectId === selectedProjectId
    );
    const locs = locations.filter((l) =>
      selectedProjectId === 'ALL' ? true : l.projectId === selectedProjectId
    );
    return generateSmartSafetyRecommendations({
      events: evs,
      fingerprints: fps,
      locations: locs.length > 0 ? locs : locations,
    });
  }, [conflictEvents, conflictFingerprints, locations, selectedProjectId]);

  const handlePromoteActionRec = async (act: ActionEngineRecommendation) => {
    const loc = locations.find((l) => l.id === act.locationId);
    if (!loc || !canCreate) return;
    await createRecommendation({
      projectId: loc.projectId,
      locationId: loc.id,
      fingerprintId: act.fingerprintId,
      title: `${act.identifiedIssue} — ${loc.name}`,
      category: act.interventionId.includes('signal')
        ? 'Signal Timing'
        : act.interventionId.includes('pedestrian')
          ? 'Pedestrian Infrastructure'
          : 'Engineering',
      priority: act.priorityLevel,
      rationale: `${act.suggestedIntervention} Expected mechanism: ${act.expectedMechanism}`,
      evidenceSummary: act.supportingEvidence,
      implementationSteps: [
        `Target incident timestamps: ${act.relevantTimestampsSec.map((t) => `${t}s`).join(', ')}`,
        `Digital Twin preset: ${act.interventionId}`,
        ...act.limitations,
      ],
      status: 'Proposed',
      generatedByAi: false,
    });
    pushToast({
      type: 'success',
      title: 'Action Engine Proposal Saved',
      description: `Added ranked intervention (${act.priorityLevel}) to saved project recommendations.`,
    });
  };

  const canCreate = currentUser ? canPerformAction(currentUser.role, 'create_reports') : false;

  const scopedLocations = useMemo(
    () =>
      locations.filter((l) =>
        selectedProjectId === 'ALL' ? true : l.projectId === selectedProjectId
      ),
    [locations, selectedProjectId]
  );

  const [title, setTitle] = useState('');
  const [locationId, setLocationId] = useState(scopedLocations[0]?.id || locations[0]?.id || '');
  const [category, setCategory] = useState<SafetyRecommendation['category']>('Engineering');
  const [priority, setPriority] = useState<RiskCategory>('High');
  const [rationale, setRationale] = useState('');
  const [evidenceSummary, setEvidenceSummary] = useState('');
  const [stepsText, setStepsText] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  useEffect(() => {
    const pool = scopedLocations.length > 0 ? scopedLocations : locations;
    if (pool.length === 0) return;
    if (!locationId || !pool.some((l) => l.id === locationId)) {
      setLocationId(pool[0].id);
    }
  }, [scopedLocations, locations, locationId]);

  const scoped = useMemo(
    () =>
      recommendations.filter((r) =>
        selectedProjectId === 'ALL' ? true : r.projectId === selectedProjectId
      ),
    [recommendations, selectedProjectId]
  );

  const handleManualAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const loc = locations.find((l) => l.id === (locationId || locations[0]?.id));
    if (!loc) {
      setFormError('Select a monitored road location.');
      return;
    }
    if (title.trim().length < 3 || rationale.trim().length < 5) {
      setFormError('Enter both a recommendation title and evidence-based rationale.');
      return;
    }
    await createRecommendation({
      projectId: loc.projectId,
      locationId: loc.id,
      title: title.trim(),
      category,
      priority,
      rationale: rationale.trim(),
      evidenceSummary: evidenceSummary.trim() || 'Analyst field assessment.',
      implementationSteps: stepsText
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean),
      status: 'Proposed',
      generatedByAi: false,
    });
    setTitle('');
    setRationale('');
    setEvidenceSummary('');
    setStepsText('');
  };

  const handleGenerateFromFingerprints = async () => {
    setAiError(null);
    const loc = locations.find((l) => l.id === (locationId || locations[0]?.id));
    if (!loc) return;
    const locFps = conflictFingerprints.filter((fp) => fp.locationId === loc.id);
    if (locFps.length === 0) {
      setAiError('This location does not yet have a recurring Conflict Fingerprint to ground AI recommendations.');
      return;
    }
    setAiBusy(true);
    try {
      const proj = projects.find((p) => p.id === loc.projectId);
      const resp = await roadshadowFetch('/api/ai/generate-recommendations', {
        method: 'POST',
        isDemoMode,
        demoRole: currentUser?.role,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectName: proj?.name || 'Road Safety Study',
          locationName: loc.name,
          locationType: loc.locationType,
          fingerprints: locFps.map((fp) => ({
            patternLabel: fp.patternLabel,
            conflictType: fp.conflictType,
            observedCount: fp.observedCount,
            isPreliminary: fp.isPreliminary,
            timeWindow: fp.timeWindow,
            roadUserCombo: fp.roadUserCombo,
            contributingFactors: fp.contributingFactors,
          })),
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Gemini recommendation generation failed.');

      for (const r of (data.recommendations || []).slice(0, 2)) {
        const cat = CATEGORIES.includes(r.category) ? r.category : 'Engineering';
        const prio: RiskCategory = ['Critical', 'High', 'Medium', 'Low'].includes(r.priority)
          ? r.priority
          : 'High';
        await createRecommendation({
          projectId: loc.projectId,
          locationId: loc.id,
          title: r.title,
          category: cat,
          priority: prio,
          rationale: r.rationale,
          evidenceSummary: r.evidenceSummary,
          implementationSteps: Array.isArray(r.implementationSteps) ? r.implementationSteps : [],
          status: 'Proposed',
          generatedByAi: true,
        });
      }
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'Unable to generate recommendations.');
    } finally {
      setAiBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[26px] sm:text-[32px] font-normal tracking-tight text-[#344B45]">
          Smart Road Safety Action Engine &amp; Recommendations
        </h1>
        <p className="text-sm text-[#52645C] mt-1">
          Transparent engineering interventions ranked by observed conflict frequency, severity, vulnerable user exposure, confidence, and implementation feasibility.
        </p>
      </div>

      {/* Feature 5: Ranked Deterministic Action Engine */}
      <section
        aria-label="Smart Road Safety Action Engine"
        className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[24px] p-5 shadow-2xs space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-[#344B45] flex items-center gap-2 flex-wrap">
              <ShieldCheck className="w-4 h-4 text-[#398B78]" />
              <span>Road Safety Intervention Engine Proposals ({smartActionRecs.length})</span>
              <span className="text-[10px] font-semibold uppercase tracking-wider px-2 py-0.5 rounded-full bg-[#EDF4EC] border border-[#B9D9CC] text-[#344B45]">
                Expert Engineering Review Required · Decision Support Only
              </span>
            </h2>
            <p className="text-xs text-[#52645C]">
              Every recommendation cites exact conflict counts, video timestamps, mechanism, complexity, and measurement limitations.
            </p>
          </div>
          <button
            type="button"
            onClick={() => navigate('/improvement-lab')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#EDF4EC] hover:bg-[#D5E0D0] border border-[#DCE5DC] text-xs font-semibold text-[#344B45]"
          >
            <FlaskConical className="w-3.5 h-3.5 text-[#398B78]" />
            Open Digital Twin Simulator
          </button>
        </div>

        {smartActionRecs.length === 0 ? (
          <p className="text-xs text-[#52645C] p-4 rounded-lg bg-[#F5F8F2] border border-[#DCE5DC]">
            No non-false-positive conflicts in the current scope yet. Analyse footage to auto-generate ranked engineering recommendations.
          </p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {smartActionRecs.map((act, idx) => (
              <div
                key={act.id}
                className="p-4 rounded-xl bg-[#F5F8F2] border border-[#DCE5DC] space-y-2.5 flex flex-col justify-between"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-[11px] font-mono text-[#398B78] font-semibold">
                        RANK #{idx + 1} · {act.locationName}
                      </span>
                      <h3 className="text-sm font-bold text-[#344B45] mt-0.5">
                        {act.identifiedIssue}
                      </h3>
                    </div>
                    <RiskIndicator category={act.priorityLevel} score={act.priorityScore} compact />
                  </div>

                  <p className="text-xs text-[#344B45] font-medium leading-relaxed">
                    {act.suggestedIntervention}
                  </p>
                  <p className="text-xs text-[#52645C] leading-relaxed">
                    <strong className="text-[#344B45]">Mechanism:</strong> {act.expectedMechanism}
                  </p>
                  <p className="text-xs text-[#52645C] leading-relaxed">
                    <strong className="text-[#344B45]">Evidence:</strong> {act.supportingEvidence}
                  </p>

                  <div className="flex flex-wrap gap-2 text-[11px] font-mono text-[#344B45] pt-1">
                    <span className="px-2 py-0.5 rounded bg-[#FFFFFF] border border-[#DCE5DC]">
                      Users: {act.involvedRoadUsers.join(', ')}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#FFFFFF] border border-[#DCE5DC]">
                      Complexity: {act.implementationComplexity}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#FFFFFF] border border-[#DCE5DC]">
                      Evidence: {act.evidenceSufficiency}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#FFFFFF] border border-[#DCE5DC]">
                      Timestamps: {act.relevantTimestampsSec.map((t) => `${t}s`).join(', ')}
                    </span>
                  </div>

                  <ul className="text-[11px] text-[#52645C] space-y-0.5 pt-1">
                    {act.limitations.map((lim, i) => (
                      <li key={i}>• {lim}</li>
                    ))}
                  </ul>
                </div>

                {canCreate && (
                  <div className="pt-2 border-t border-[#DCE5DC] flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => void handlePromoteActionRec(act)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#E9B94D] hover:bg-[#DBA738] text-[#344B45] border border-[#CFA032] text-xs font-semibold"
                    >
                      <Save className="w-3.5 h-3.5" />
                      Save to Workspace Recommendations
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 min-w-0">
        <div className="lg:col-span-5 min-w-0 space-y-4">
          <form
            onSubmit={handleManualAdd}
            className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-base font-semibold text-[#344B45] flex items-center gap-2">
                <Plus className="w-4 h-4 text-[#398B78]" />
                Add Recommendation
              </h2>
              {canCreate && (
                <button
                  type="button"
                  disabled={aiBusy}
                  onClick={handleGenerateFromFingerprints}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-[#EDF4EC] border border-[#344B45]/50 text-[#398B78] text-xs font-medium rounded-full hover:bg-[#D5E0D0]"
                >
                  {aiBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Cpu className="w-3.5 h-3.5" />}
                  Draft with Gemini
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
              <label htmlFor="rec-loc" className="block text-xs text-[#52645C] mb-1">
                Target Road Location
              </label>
              <select
                id="rec-loc"
                value={locationId}
                onChange={(e) => setLocationId(e.target.value)}
                className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-2 text-sm text-[#344B45]"
              >
                {(scopedLocations.length > 0 ? scopedLocations : locations).map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="rec-title" className="block text-xs text-[#52645C] mb-1">
                Intervention Title *
              </label>
              <input
                id="rec-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Install Raised Table-Top Crosswalk"
                className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-2 text-sm text-[#344B45]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="rec-cat" className="block text-xs text-[#52645C] mb-1">
                  Category
                </label>
                <select
                  id="rec-cat"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as SafetyRecommendation['category'])}
                  className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-1.5 text-sm text-[#344B45]"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="rec-prio" className="block text-xs text-[#52645C] mb-1">
                  Priority
                </label>
                <select
                  id="rec-prio"
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as RiskCategory)}
                  className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-1.5 text-sm text-[#344B45]"
                >
                  {(['Critical', 'High', 'Medium', 'Low'] as const).map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="rec-rationale" className="block text-xs text-[#52645C] mb-1">
                Engineering Rationale *
              </label>
              <textarea
                id="rec-rationale"
                rows={3}
                value={rationale}
                onChange={(e) => setRationale(e.target.value)}
                className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-2 text-sm text-[#344B45]"
              />
            </div>

            <div>
              <label htmlFor="rec-evidence" className="block text-xs text-[#52645C] mb-1">
                Evidence Summary
              </label>
              <input
                id="rec-evidence"
                type="text"
                value={evidenceSummary}
                onChange={(e) => setEvidenceSummary(e.target.value)}
                placeholder="e.g. 5 morning peak conflicts observed across 2 weeks"
                className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-2 text-sm text-[#344B45]"
              />
            </div>

            <div>
              <label htmlFor="rec-steps" className="block text-xs text-[#52645C] mb-1">
                Implementation Steps (one per line)
              </label>
              <textarea
                id="rec-steps"
                rows={3}
                value={stepsText}
                onChange={(e) => setStepsText(e.target.value)}
                className="w-full bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3 py-2 text-sm text-[#344B45]"
              />
            </div>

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
              Save Recommendation
            </button>
          </form>
        </div>

        <div className="lg:col-span-7 min-w-0 space-y-4">
          {scoped.length === 0 ? (
            <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-10 text-center text-sm text-[#52645C]">
              No safety recommendations documented for this project yet.
            </div>
          ) : (
            scoped.map((rec) => {
              const loc = locations.find((l) => l.id === rec.locationId);
              return (
                <div
                  key={rec.id}
                  className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2 text-xs text-[#52645C]">
                        <Lightbulb className="w-3.5 h-3.5 text-[#398B78]" />
                        <span>{rec.category}</span>
                        <span aria-hidden="true">·</span>
                        <span>{loc?.name || rec.locationId}</span>
                        {rec.generatedByAi && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-[#398B78]">Gemini-Assisted Draft</span>
                          </>
                        )}
                      </div>
                      <h3 className="text-base font-semibold text-[#344B45] mt-1">{rec.title}</h3>
                    </div>

                    <div className="flex items-center gap-2">
                      <RiskIndicator category={rec.priority} compact />
                      {canCreate ? (
                        <select
                          aria-label={`Update status for ${rec.title}`}
                          value={rec.status}
                          onChange={(e) =>
                            void updateRecommendationStatus(
                              rec.id,
                              e.target.value as SafetyRecommendation['status']
                            )
                          }
                          className="bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-2.5 py-1 text-xs text-[#344B45]"
                        >
                          {STATUSES.map((s) => (
                            <option key={s} value={s}>
                              {s}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className="text-xs font-mono text-[#344B45]">{rec.status}</span>
                      )}
                    </div>
                  </div>

                  <p className="text-sm text-[#52645C] leading-relaxed">{rec.rationale}</p>
                  <p className="text-xs text-[#344B45]">
                    <span className="text-[#52645C]">Supporting Evidence:</span> {rec.evidenceSummary}
                  </p>

                  {rec.implementationSteps.length > 0 && (
                    <div className="pt-2 border-t border-[#DCE5DC] text-xs">
                      <p className="font-medium text-[#344B45] mb-1">Implementation Steps</p>
                      <ol className="list-decimal list-inside space-y-1 text-[#52645C]">
                        {rec.implementationSteps.map((step, i) => (
                          <li key={i}>{step}</li>
                        ))}
                      </ol>
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Feature 7: Grounded AI Road Safety Consultant */}
      <ConsultantPanel />
    </div>
  );
}
