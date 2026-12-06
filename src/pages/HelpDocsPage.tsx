import {
  AlertTriangle,
  BookOpen,
  Cpu,
  KeyRound,
  Scale,
  Server,
  ShieldCheck,
} from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';

export function HelpDocsPage() {
  const { serverHealth, settings } = useRoadshadow();

  return (
    <div className="space-y-6">
      <div className="border-b border-[#DCE5DC] pb-5">
        <h1 className="text-2xl font-bold tracking-tight text-[#344B45]">
          Help &amp; Methodology Documentation
        </h1>
        <p className="text-sm text-[#52645C] mt-1 max-w-3xl">
          Scientific methodology, provisional risk scoring transparency, computer vision worker deployment, and authentication configuration for ROADSHADOW.
        </p>
      </div>

      {/* Scientific Boundaries & Non-Probability Disclaimer */}
      <section className="bg-[#FFFFFF] border border-[#E9B94D]/40 rounded-lg p-5 space-y-3">
        <h2 className="text-base font-semibold text-[#344B45] flex items-center gap-2">
          <AlertTriangle className="w-5 h-5 text-[#E9B94D]" aria-hidden="true" />
          Scientific Boundaries &amp; Risk Score Disclaimer
        </h2>
        <p className="text-sm text-[#52645C] leading-relaxed">
          ROADSHADOW identifies and prioritizes <strong className="text-[#344B45]">potential near-miss conflicts</strong> observed in traffic video footage. It does <strong className="text-[#344B45]">not</strong> claim to predict accidents with certainty, and the provisional 0–100 Risk Score is <strong className="text-[#344B45]">not a statistical probability of an accident</strong>.
        </p>
        <ul className="list-disc pl-5 space-y-1.5 text-sm text-[#52645C]">
          <li>
            <strong className="text-[#344B45]">Separation of Metrics:</strong> Detection Confidence (0–100%) reflects object detector certainty in identifying road users, whereas the Provisional Risk Score (0–100) reflects proximity, closing velocity, time-to-collision (TTC), and vulnerable road user vulnerability.
          </li>
          <li>
            <strong className="text-[#344B45]">Human-in-the-Loop Validation:</strong> Analysts review and confirm or reject flagged events. Original AI classifications are preserved immutably alongside human corrections for auditability.
          </li>
          <li>
            <strong className="text-[#344B45]">Uncalibrated Camera Warnings:</strong> Monocular CCTV footage without homography calibration yields pixel-domain proximity estimates; such events are explicitly tagged as uncalibrated and carry measurement limitations.
          </li>
        </ul>
      </section>

      {/* Provisional Risk Scoring Formula */}
      <section className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-5 space-y-4">
        <h2 className="text-base font-semibold text-[#344B45] flex items-center gap-2">
          <Scale className="w-5 h-5 text-[#398B78]" aria-hidden="true" />
          Provisional Risk Scoring Model (RS-PROVISIONAL-1.0)
        </h2>
        <p className="text-sm text-[#52645C] leading-relaxed">
          All numerical scores are calculated deterministically from structured trajectory measurements—never fabricated by a generative text model. Missing metrics (such as absent depth calibration) lower the effective weight and append a measurement limitation note rather than inventing numbers.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3">
          {[
            {
              title: 'Estimated TTC',
              weight: '34% weight',
              detail: 'Shorter time-to-collision (<=1.0s = 95 pts) produces highest urgency; reweighted cleanly when unavailable.',
            },
            {
              title: 'Minimum Separation',
              weight: '24% weight',
              detail: 'Minimum inter-object clearance in image-plane pixels or calibrated space during peak convergence.',
            },
            {
              title: 'Relative Velocity',
              weight: '16% weight',
              detail: 'Higher closing speed between road users increases severity prior to any evasive maneuver.',
            },
            {
              title: 'Convergence Angle',
              weight: '14% weight',
              detail: 'Crossing (55°–135°) and opposing (>135°) vectors score higher than near-parallel movement.',
            },
            {
              title: 'VRU & Modifiers',
              weight: '12% + mods',
              detail: 'Pedestrians/two-wheelers vs motorized traffic plus +8 pts abrupt braking and +12 pts wrong-direction movement.',
            },
          ].map((factor) => (
            <div
              key={factor.title}
              className="p-3.5 rounded-md bg-[#EDF4EC] border border-[#DCE5DC]"
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-[#344B45]">{factor.title}</h3>
                <span className="text-xs font-mono text-[#398B78]">{factor.weight}</span>
              </div>
              <p className="text-xs text-[#52645C] mt-1.5 leading-relaxed">{factor.detail}</p>
            </div>
          ))}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
          <div className="p-3 rounded bg-[#F5F8F2] border border-[#398B78]/30">
            <p className="text-xs font-semibold text-[#398B78]">Low Risk</p>
            <p className="text-sm font-mono tabular-nums text-[#344B45] mt-0.5">
              0 – {settings.riskBands.lowMax}
            </p>
          </div>
          <div className="p-3 rounded bg-[#F5F8F2] border border-[#E9B94D]/30">
            <p className="text-xs font-semibold text-[#7A5810]">Medium Risk</p>
            <p className="text-sm font-mono tabular-nums text-[#344B45] mt-0.5">
              {settings.riskBands.lowMax + 1} – {settings.riskBands.mediumMax}
            </p>
          </div>
          <div className="p-3 rounded bg-[#F5F8F2] border border-[#344B45]/30">
            <p className="text-xs font-semibold text-[#398B78]">High Risk</p>
            <p className="text-sm font-mono tabular-nums text-[#344B45] mt-0.5">
              {settings.riskBands.mediumMax + 1} – {settings.riskBands.highMax}
            </p>
          </div>
          <div className="p-3 rounded bg-[#F5F8F2] border border-[#D97868]/30">
            <p className="text-xs font-semibold text-[#D97868]">Critical Risk</p>
            <p className="text-sm font-mono tabular-nums text-[#344B45] mt-0.5">
              {settings.riskBands.highMax + 1} – 100
            </p>
          </div>
        </div>
      </section>

      {/* Conflict Fingerprinting Rules */}
      <section className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-5 space-y-3">
        <h2 className="text-base font-semibold text-[#344B45] flex items-center gap-2">
          <BookOpen className="w-5 h-5 text-[#398B78]" aria-hidden="true" />
          Conflict Fingerprinting Criteria
        </h2>
        <p className="text-sm text-[#52645C] leading-relaxed">
          Conflict Fingerprints aggregate recurring near-miss interactions sharing the same location, conflict type, road-user combination, movement corridor, and time-of-day window.
        </p>
        <ul className="list-disc pl-5 space-y-1 text-sm text-[#52645C]">
          <li>Events marked as <strong className="text-[#344B45]">False positive</strong> are excluded from fingerprint calculations.</li>
          <li>A minimum of <strong className="text-[#344B45]">2 matching observations</strong> is required to form a fingerprint.</li>
          <li>Patterns with <strong className="text-[#344B45]">2–3 observations</strong> are labelled <strong className="text-[#7A5810]">Preliminary</strong>; patterns with <strong className="text-[#344B45]">4 or more observations</strong> are promoted to <strong className="text-[#398B78]">Established</strong>.</li>
        </ul>
      </section>

      {/* Gemini AI Video Analysis Pipeline & Environment Setup */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-5 space-y-3">
          <h2 className="text-base font-semibold text-[#344B45] flex items-center gap-2">
            <Cpu className="w-5 h-5 text-[#398B78]" aria-hidden="true" />
            Gemini AI Video Analysis Pipeline
          </h2>
          <p className="text-sm text-[#52645C] leading-relaxed">
            Current backend analysis engine:{' '}
            <span className="font-mono text-[#344B45]">{serverHealth.cvAdapter.mode}</span>{' '}
            ({serverHealth.cvAdapter.modelVersion || 'gemini-4-hydrogen'}). Uploaded videos are analysed end-to-end on the server without any external Python service:
          </p>
          <ol className="list-decimal pl-5 space-y-1.5 text-xs text-[#52645C] leading-relaxed">
            <li>Uploaded MP4, MOV, or WebM clips are validated via <code className="text-[#344B45]">ffprobe</code> and stored securely on the backend.</li>
            <li>The server uploads the stored clip to the official Gemini Files API, runs structured multimodal analysis, and deletes the temporary remote file upon completion.</li>
            <li>Validated summaries, detected object estimates, safety observations, and duration-clamped timestamped events are saved to Cloud Firestore and displayed in Video Analysis and Dashboard views.</li>
          </ol>
        </div>

        <div className="bg-[#FFFFFF] border border-[#DCE5DC] rounded-[22px] p-5 space-y-3">
          <h2 className="text-base font-semibold text-[#344B45] flex items-center gap-2">
            <KeyRound className="w-5 h-5 text-[#398B78]" aria-hidden="true" />
            Firebase Auth &amp; Gemini API Configuration
          </h2>
          <div className="space-y-2.5 text-xs text-[#52645C] leading-relaxed">
            <div className="p-3 rounded bg-[#EDF4EC] border border-[#DCE5DC]">
              <p className="font-medium text-[#344B45] flex items-center gap-1.5">
                <Server className="w-3.5 h-3.5 text-[#398B78]" aria-hidden="true" />
                Gemini Server-Side Integration
              </p>
              <p className="mt-1">
                Status: <span className="font-mono text-[#344B45]">{serverHealth.geminiConfigured ? 'Configured' : 'API key required'}</span>. Configure <code className="text-[#344B45]">GEMINI_API_KEY</code> in AI Studio Secrets so server-side explanation, recommendation, report summary, and natural-language query endpoints operate securely without exposing keys to the browser.
              </p>
            </div>
            <div className="p-3 rounded bg-[#EDF4EC] border border-[#DCE5DC]">
              <p className="font-medium text-[#344B45] flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-[#398B78]" aria-hidden="true" />
                Enabling Email/Password Sign-In
              </p>
              <p className="mt-1">
                Google Sign-In is ready immediately. To also accept Email/Password registrations, enable the Email/Password provider inside Firebase Console &rarr; Authentication &rarr; Sign-in method. New email accounts must verify their email before writing to Cloud Firestore.
              </p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
