import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AlertCircle, Cpu, Loader2, Send } from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import { ConsultantPanel } from '../components/ConsultantPanel';
import { roadshadowFetch } from '../lib/apiClient';

export function AnalyticsPage() {
  const {
    conflictEvents,
    conflictFingerprints,
    locations,
    videos,
    selectedProjectId,
    currentUser,
    isDemoMode,
  } = useRoadshadow();

  const scopedEvents = useMemo(
    () =>
      conflictEvents.filter((e) =>
        selectedProjectId === 'ALL' ? true : e.projectId === selectedProjectId
      ),
    [conflictEvents, selectedProjectId]
  );

  const scopedFingerprints = useMemo(
    () =>
      conflictFingerprints.filter((fp) =>
        selectedProjectId === 'ALL' ? true : fp.projectId === selectedProjectId
      ),
    [conflictFingerprints, selectedProjectId]
  );

  const [question, setQuestion] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aiAnswer, setAiAnswer] = useState<{
    answer: string;
    supportingMetrics: string[];
    dataLimitations: string;
  } | null>(null);

  // Average risk score by conflict classification
  const avgRiskByType = useMemo(() => {
    const agg = new Map<string, { total: number; count: number }>();
    for (const ev of scopedEvents) {
      if (ev.validationStatus === 'False positive') continue;
      const prev = agg.get(ev.conflictType) ?? { total: 0, count: 0 };
      prev.total += ev.riskScore;
      prev.count += 1;
      agg.set(ev.conflictType, prev);
    }
    return Array.from(agg.entries()).map(([type, s]) => ({
      type: type.length > 22 ? `${type.slice(0, 20)}…` : type,
      avgScore: Math.round(s.total / s.count),
      count: s.count,
    }));
  }, [scopedEvents]);

  // Validation accuracy breakdown
  const validationBreakdown = useMemo(() => {
    const statuses = [
      'Verified',
      'Pending review',
      'Under investigation',
      'Uncertain',
      'False positive',
    ] as const;
    return statuses.map((status) => ({
      status,
      count: scopedEvents.filter((e) => e.validationStatus === status).length,
    }));
  }, [scopedEvents]);

  const handleQuery = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (question.trim().length < 3) {
      setError('Enter a specific road safety analytics question (at least 3 characters).');
      return;
    }

    setLoading(true);
    try {
      const scopedVideos = videos.filter((v) =>
        selectedProjectId === 'ALL' ? true : v.projectId === selectedProjectId
      );
      const scopedLocations = locations.filter((l) =>
        selectedProjectId === 'ALL' ? true : l.projectId === selectedProjectId
      );
      const contextSummary = {
        totalVideos: scopedVideos.length,
        totalEvents: scopedEvents.length,
        verifiedEvents: scopedEvents.filter((ev) => ev.validationStatus === 'Verified').length,
        criticalEvents: scopedEvents.filter((ev) => ev.riskCategory === 'Critical').length,
        highEvents: scopedEvents.filter((ev) => ev.riskCategory === 'High').length,
        locations: scopedLocations.map((l) => ({
          name: l.name,
          type: l.locationType,
          events: scopedEvents.filter((ev) => ev.locationId === l.id).length,
        })),
        fingerprints: scopedFingerprints.map((fp) => ({
          location: fp.locationName,
          pattern: fp.patternLabel,
          observedCount: fp.observedCount,
          isPreliminary: fp.isPreliminary,
        })),
      };

      const resp = await roadshadowFetch('/api/ai/query-analytics', {
        method: 'POST',
        isDemoMode,
        demoRole: currentUser?.role,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question: question.trim(),
          contextSummary,
        }),
      });
      const data = await resp.json();
      if (!resp.ok) throw new Error(data.error || 'Analytics query failed.');
      setAiAnswer(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to complete analytics query.');
    } finally {
      setLoading(false);
    }
  };

  const quickPrompts = [
    'Which monitored location has the most critical two-wheeler conflicts?',
    'Summarize our established vs preliminary conflict fingerprints.',
    'What time-of-day windows show peak vulnerable road-user risk?',
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-[26px] sm:text-[32px] font-normal tracking-tight text-[#344B45]">Traffic Safety Analytics</h1>
        <p className="text-sm text-[#52645C] mt-1">
          Comparative severity metrics, analyst validation funnel, and Gemini-powered natural-language analytics grounded strictly in stored project records.
        </p>
      </div>

      {/* Evidence-Grounded AI Road Safety Consultant */}
      <ConsultantPanel />

      {/* Natural-Language Analytics Query Panel */}
      <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-5 space-y-4">
        <div className="flex items-center gap-2">
          <Cpu className="w-5 h-5 text-[#398B78]" />
          <div>
            <h2 className="text-base font-semibold text-[#344B45]">
              Natural-Language Safety Analytics Query
            </h2>
            <p className="text-xs text-[#52645C]">
              Ask questions about observed conflict patterns, time windows, or location comparisons. Answers cite structured project records only.
            </p>
          </div>
        </div>

        <form onSubmit={handleQuery} className="flex flex-col sm:flex-row gap-2">
          <label htmlFor="nl-query-input" className="sr-only">
            Ask a safety analytics question
          </label>
          <input
            id="nl-query-input"
            type="text"
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="e.g. Which intersection shows recurring morning turning conflicts involving motorcycles?"
            className="flex-1 bg-[#EDF4EC] border border-[#DCE5DC] rounded-md px-3.5 py-2 text-sm text-[#344B45] focus:outline-none focus:ring-2 focus:ring-[#344B45]/20"
          />
          <button
            type="submit"
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 bg-[#E9B94D] hover:bg-[#DBA738] disabled:opacity-50 text-[#344B45] border border-[#CFA032] text-sm font-medium rounded-full whitespace-nowrap"
          >
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
            Run Query
          </button>
        </form>

        <div className="flex flex-wrap gap-2">
          {quickPrompts.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => setQuestion(prompt)}
              className="text-xs text-[#52645C] hover:text-[#344B45] bg-[#EDF4EC] border border-[#DCE5DC] hover:border-[#B9D9CC]/50 rounded-md px-3 py-1.5 transition-colors text-left"
            >
              {prompt}
            </button>
          ))}
        </div>

        {error && (
          <div role="alert" className="p-3 rounded-md bg-[#D97868]/10 border border-[#D97868]/40 text-xs text-[#344B45] flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-[#D97868] shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {aiAnswer && (
          <div className="p-4 rounded-md bg-[#EDF4EC] border border-[#344B45]/40 space-y-3">
            <p className="text-sm text-[#344B45] leading-relaxed">{aiAnswer.answer}</p>
            {aiAnswer.supportingMetrics.length > 0 && (
              <div className="pt-2 border-t border-[#DCE5DC] text-xs">
                <p className="font-semibold text-[#398B78] mb-1">Supporting Project Records</p>
                <ul className="space-y-1 text-[#52645C]">
                  {aiAnswer.supportingMetrics.map((m, i) => (
                    <li key={i}>• {m}</li>
                  ))}
                </ul>
              </div>
            )}
            <p className="text-[11px] text-[#52645C] italic">
              Limitation: {aiAnswer.dataLimitations}
            </p>
          </div>
        )}
      </div>

      {/* Comparative Analytics Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-5">
          <h2 className="text-base font-semibold text-[#344B45]">
            Mean Provisional Risk Score by Conflict Type
          </h2>
          <p className="text-xs text-[#52645C] mb-4">
            Average 0–100 provisional severity score (excludes false positives)
          </p>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={avgRiskByType} layout="vertical" margin={{ left: 20, right: 16 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#DCE5DC" horizontal={false} />
                <XAxis type="number" domain={[0, 100]} stroke="#52645C" fontSize={12} />
                <YAxis type="category" dataKey="type" stroke="#52645C" fontSize={11} width={150} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#EDF4EC',
                    borderColor: '#DCE5DC',
                    color: '#344B45',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="avgScore" name="Mean Risk Score" fill="#F28C38" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-5">
          <h2 className="text-base font-semibold text-[#344B45]">Human Validation Pipeline</h2>
          <p className="text-xs text-[#52645C] mb-4">
            Distribution of analyst review outcomes across candidate detections
          </p>
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={validationBreakdown} margin={{ left: -12, right: 12 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#DCE5DC" />
                <XAxis dataKey="status" stroke="#52645C" fontSize={11} />
                <YAxis allowDecimals={false} stroke="#52645C" fontSize={12} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#EDF4EC',
                    borderColor: '#DCE5DC',
                    color: '#344B45',
                    fontSize: '12px',
                  }}
                />
                <Bar dataKey="count" name="Events" fill="#F28C38" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>
    </div>
  );
}
