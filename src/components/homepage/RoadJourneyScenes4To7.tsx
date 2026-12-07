import React, { useEffect, useRef } from 'react';
import { ArrowRight } from 'lucide-react';
import {
  getIllustratedGsap,
  ILLUSTRATED_FONTS,
  ROAD_CAPABILITIES,
  VECTOR_WORKFLOW_STEPS,
} from '../../tokens/natureIllustratedTokens';

function CapabilityVectorArt({ id }: { id: string }) {
  switch (id) {
    case 'video-intelligence':
      return (
        <svg viewBox="0 0 220 120" className="w-full h-28 rounded-xl bg-[#9DBDDD]/35" aria-hidden="true">
          <rect x="20" y="22" width="110" height="76" rx="10" fill="#263B52" />
          <path d="M36 74 L68 48 L96 64 L118 42" fill="none" stroke="#9DBDDD" strokeWidth="3.5" strokeLinecap="round" />
          <rect x="46" y="34" width="26" height="18" rx="4" fill="none" stroke="#E8B978" strokeWidth="2.5" />
          <rect x="144" y="28" width="56" height="64" rx="10" fill="#FFFFFF" stroke="#648EBA" strokeWidth="2" />
          <rect x="154" y="42" width="36" height="6" rx="3" fill="#648EBA" />
          <rect x="154" y="56" width="28" height="6" rx="3" fill="#7FAEAA" />
          <rect x="154" y="70" width="20" height="6" rx="3" fill="#D99A55" />
        </svg>
      );
    case 'incident-detection':
      return (
        <svg viewBox="0 0 220 120" className="w-full h-28 rounded-xl bg-[#E5D4B9]/65" aria-hidden="true">
          <path d="M24 92 C72 88, 108 58, 178 28" fill="none" stroke="#263B52" strokeWidth="14" strokeLinecap="round" />
          <path d="M36 30 C90 48, 125 68, 188 90" fill="none" stroke="#648EBA" strokeWidth="10" strokeLinecap="round" />
          <circle cx="114" cy="60" r="16" fill="#C68E72" opacity="0.35" />
          <circle cx="114" cy="60" r="7" fill="#C68E72" />
          <rect x="95" y="42" width="38" height="36" rx="6" fill="none" stroke="#263B52" strokeWidth="2" strokeDasharray="5 3" />
        </svg>
      );
    case 'smart-monitoring':
      return (
        <svg viewBox="0 0 220 120" className="w-full h-28 rounded-xl bg-[#7FAEAA]/35" aria-hidden="true">
          <line x1="20" y1="86" x2="200" y2="86" stroke="#263B52" strokeWidth="18" strokeLinecap="round" />
          <line x1="20" y1="86" x2="200" y2="86" stroke="#F1E9DC" strokeWidth="2" className="rs-svg-flow" />
          <rect x="44" y="34" width="6" height="46" fill="#263B52" />
          <rect x="44" y="34" width="32" height="14" rx="4" fill="#648EBA" />
          <circle cx="72" cy="41" r="3" fill="#E8B978" />
          <path d="M126 54 Q142 36 158 54" fill="none" stroke="#263B52" strokeWidth="2.5" strokeLinecap="round" />
          <path d="M118 62 Q142 28 166 62" fill="none" stroke="#648EBA" strokeWidth="2" strokeLinecap="round" opacity="0.7" />
          <rect x="132" y="79" width="22" height="13" rx="4" fill="#E8B978" />
        </svg>
      );
    default:
      return (
        <svg viewBox="0 0 220 120" className="w-full h-28 rounded-xl bg-[#E8B978]/35" aria-hidden="true">
          <rect x="26" y="20" width="168" height="80" rx="12" fill="#FFFFFF" stroke="#D99A55" strokeWidth="2" />
          <rect x="42" y="36" width="52" height="8" rx="4" fill="#263B52" />
          <rect x="42" y="54" width="134" height="6" rx="3" fill="#E5D4B9" />
          <circle cx="52" cy="78" r="7" fill="#648EBA" />
          <circle cx="110" cy="78" r="7" fill="#D99A55" />
          <circle cx="168" cy="78" r="7" fill="#789B83" />
          <line x1="59" y1="78" x2="103" y2="78" stroke="#9DBDDD" strokeWidth="2.5" />
          <line x1="117" y1="78" x2="161" y2="78" stroke="#E8B978" strokeWidth="2.5" />
        </svg>
      );
  }
}

interface RoadJourneyScenes4To7Props {
  onStartScanning: () => void;
  onHistory: () => void;
  onExperience: () => void;
}

export const RoadJourneyScenes4To7: React.FC<RoadJourneyScenes4To7Props> = ({
  onStartScanning,
  onHistory,
  onExperience,
}) => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const roadSpineRef = useRef<SVGPathElement>(null);
  const cityCarLeftRef = useRef<SVGRectElement>(null);
  const cityCarRightRef = useRef<SVGRectElement>(null);

  useEffect(() => {
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || !wrapRef.current) return;

    const gsap = getIllustratedGsap();
    const ctx = gsap.context(() => {
      if (roadSpineRef.current) {
        const len = roadSpineRef.current.getTotalLength();
        gsap.set(roadSpineRef.current, { strokeDasharray: len, strokeDashoffset: len });
        gsap.to(roadSpineRef.current, {
          strokeDashoffset: 0,
          ease: 'none',
          scrollTrigger: {
            trigger: '#features',
            start: 'top 75%',
            end: 'bottom 35%',
            scrub: 0.7,
          },
        });
      }

      gsap.utils.toArray<HTMLElement>('.cap-seq-card').forEach((card) => {
        gsap.fromTo(
          card,
          { opacity: 0, y: 24 },
          {
            opacity: 1,
            y: 0,
            duration: 0.7,
            ease: 'power2.out',
            scrollTrigger: {
              trigger: card,
              start: 'top 82%',
              toggleActions: 'play none none reverse',
            },
          },
        );
      });

      gsap.from('.workflow-svg-node', {
        opacity: 0,
        y: 22,
        stagger: 0.1,
        duration: 0.65,
        ease: 'power2.out',
        scrollTrigger: {
          trigger: '#how-it-works',
          start: 'top 74%',
          toggleActions: 'play none none reverse',
        },
      });

      if (cityCarLeftRef.current) {
        gsap.to(cityCarLeftRef.current, {
          x: 240,
          ease: 'none',
          scrollTrigger: { trigger: '#scene-city', start: 'top bottom', end: 'bottom top', scrub: 0.8 },
        });
      }
      if (cityCarRightRef.current) {
        gsap.to(cityCarRightRef.current, {
          x: -220,
          ease: 'none',
          scrollTrigger: { trigger: '#scene-city', start: 'top bottom', end: 'bottom top', scrub: 0.8 },
        });
      }
    }, wrapRef);

    return () => ctx.revert();
  }, []);

  return (
    <div ref={wrapRef}>
      {/* SCENE 4 — INTRODUCING ROADSHOW (Sand Beige & Warm Cream with Connecting SVG Road) */}
      <section
        id="features"
        className="relative py-24 sm:py-32 px-5 sm:px-8 lg:px-12 bg-gradient-to-b from-[#E5D4B9] to-[#F1E9DC] text-[#263B52] overflow-hidden"
      >
        <div className="max-w-[1640px] w-full mx-auto relative">
          <div className="text-center max-w-2xl mx-auto mb-16 sm:mb-20">
            <span className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-[#263B52] text-xs font-semibold text-[#F1E9DC]">
              Scene 04 · Introducing ROADSHOW
            </span>
            <h2
              style={{ fontFamily: ILLUSTRATED_FONTS.heading }}
              className="mt-4 text-3xl sm:text-5xl font-bold tracking-tight text-[#263B52]"
            >
              One continuous road connects every capability.
            </h2>
          </div>

          {/* Centered Continuous Curved SVG Road Spine Behind Capability Cards (Desktop) */}
          <svg
            viewBox="0 0 120 760"
            preserveAspectRatio="none"
            className="hidden lg:block pointer-events-none absolute left-1/2 -translate-x-1/2 top-36 h-[74%] w-24 z-0"
            aria-hidden="true"
          >
            <path
              d="M60 0 C22 140, 98 280, 60 400 C22 520, 98 640, 60 760"
              fill="none"
              stroke="#D6CBB8"
              strokeWidth="44"
            />
            <path
              ref={roadSpineRef}
              d="M60 0 C22 140, 98 280, 60 400 C22 520, 98 640, 60 760"
              fill="none"
              stroke="#263B52"
              strokeWidth="30"
            />
            <path
              d="M60 0 C22 140, 98 280, 60 400 C22 520, 98 640, 60 760"
              fill="none"
              stroke="#E8B978"
              strokeWidth="2.5"
              className="rs-svg-flow"
            />
          </svg>

          <div className="relative z-10 grid grid-cols-1 md:grid-cols-2 gap-8 lg:gap-x-32 lg:gap-y-12">
            {ROAD_CAPABILITIES.map((cap) => (
              <article
                key={cap.id}
                className="cap-seq-card rounded-3xl bg-[#FFFFFF] border border-[#D6CBB8] p-6 sm:p-7 shadow-xs hover:shadow-md transition-shadow"
              >
                <CapabilityVectorArt id={cap.id} />

                <div className="mt-5 flex items-center justify-between gap-3">
                  <span
                    style={{ backgroundColor: cap.badgeColor }}
                    className="px-3 py-1 rounded-full text-xs font-bold text-[#263B52]"
                  >
                    {cap.number}
                  </span>
                  <span
                    style={{ color: cap.accent, fontFamily: ILLUSTRATED_FONTS.mono }}
                    className="text-[11px] font-semibold uppercase tracking-[0.12em]"
                  >
                    Illustrated Engine
                  </span>
                </div>

                <h3
                  style={{ fontFamily: ILLUSTRATED_FONTS.heading }}
                  className="mt-3 text-xl sm:text-2xl font-bold text-[#263B52]"
                >
                  {cap.title}
                </h3>
                <p
                  style={{ fontFamily: ILLUSTRATED_FONTS.body }}
                  className="mt-2.5 text-sm sm:text-base leading-relaxed text-[#43586D]"
                >
                  {cap.description}
                </p>
              </article>
            ))}
          </div>
        </div>
      </section>

      {/* SCENE 5 — FROM RECORDINGS TO INTELLIGENCE (Deep Blue Bridge to Real App Workflow) */}
      <section
        id="how-it-works"
        className="relative py-24 sm:py-32 px-5 sm:px-8 lg:px-12 bg-[#648EBA] text-[#F1E9DC] overflow-hidden"
      >
        <div className="max-w-[1640px] w-full mx-auto">
          <div className="max-w-2xl mb-14">
            <span className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-[#F1E9DC] text-xs font-semibold text-[#263B52]">
              Scene 05 · Illustrated Software Workflow
            </span>
            <h2
              style={{ fontFamily: ILLUSTRATED_FONTS.heading }}
              className="mt-4 text-3xl sm:text-5xl font-bold tracking-tight text-[#F1E9DC]"
            >
              From raw recordings to structured road intelligence.
            </h2>
          </div>

          {/* 5-Stage Connected Workflow Pipeline */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            {VECTOR_WORKFLOW_STEPS.map((node, index) => (
              <div
                key={node.id}
                className="workflow-svg-node relative rounded-2xl bg-[#F1E9DC] text-[#263B52] p-5 border border-[#FFFFFF]/60 shadow-sm flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span
                      style={{ backgroundColor: node.bg, color: node.stroke }}
                      className="h-10 w-10 rounded-xl flex items-center justify-center text-xs font-bold shadow-xs"
                    >
                      {node.step}
                    </span>
                    {index < VECTOR_WORKFLOW_STEPS.length - 1 && (
                      <span className="hidden lg:inline text-xs font-bold text-[#648EBA]">
                        &rarr;
                      </span>
                    )}
                  </div>
                  <h3
                    style={{ fontFamily: ILLUSTRATED_FONTS.heading }}
                    className="mt-4 text-base font-bold tracking-wide text-[#263B52]"
                  >
                    {node.title}
                  </h3>
                  <div className="text-xs font-semibold text-[#648EBA] mt-0.5">{node.subtitle}</div>
                  <p className="mt-2.5 text-xs leading-relaxed text-[#43586D]">{node.detail}</p>
                </div>
              </div>
            ))}
          </div>

          {/* Live Route Integration Strip */}
          <div className="mt-10 rounded-3xl bg-[#263B52] border border-[#9DBDDD]/30 p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div>
              <h3
                style={{ fontFamily: ILLUSTRATED_FONTS.heading }}
                className="text-xl font-bold text-[#F1E9DC]"
              >
                Connected directly to the working ROADSHOW application
              </h3>
              <p className="mt-1.5 text-sm text-[#9DBDDD]">
                Upload real footage into local SQLite + CV analysis or inspect recorded corridor history anytime.
              </p>
            </div>
            <div className="flex flex-wrap gap-3 shrink-0">
              <button
                type="button"
                onClick={onStartScanning}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#E8B978] hover:bg-[#D99A55] text-[#263B52] text-sm font-semibold transition-colors cursor-pointer"
              >
                Open Video Upload
                <ArrowRight className="w-4 h-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={onHistory}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-full bg-[#F1E9DC]/10 hover:bg-[#F1E9DC]/20 border border-[#9DBDDD]/40 text-[#F1E9DC] text-sm font-semibold transition-colors cursor-pointer"
              >
                View Video History
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* SCENE 6 — THE BIGGER IMPACT (Terracotta Glow into Stylized Connected City Network) */}
      <section
        id="scene-city"
        className="relative py-24 sm:py-32 px-5 sm:px-8 lg:px-12 bg-[#C68E72] text-[#263B52] overflow-hidden"
      >
        <div className="max-w-[1640px] w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center">
          <div className="lg:col-span-5">
            <span className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-[#F1E9DC] text-xs font-semibold text-[#263B52]">
              Scene 06 · Connected Cities
            </span>
            <h2
              style={{ fontFamily: ILLUSTRATED_FONTS.heading }}
              className="mt-4 text-3xl sm:text-5xl font-bold tracking-tight leading-[1.08] text-[#F1E9DC]"
            >
              Building Safer Roads. Creating Smarter Journeys.
            </h2>
            <p
              style={{ fontFamily: ILLUSTRATED_FONTS.body }}
              className="mt-5 text-base sm:text-lg leading-relaxed text-[#F1E9DC]/95"
            >
              Supporting traffic engineers, municipalities, and urban corridors with shared visibility into high-risk junctions.
            </p>
          </div>

          <div className="lg:col-span-7">
            <div className="rounded-3xl overflow-hidden border border-[#F1E9DC]/35 bg-[#F1E9DC] p-3 shadow-lg">
              <svg
                viewBox="0 0 720 400"
                className="w-full h-auto rounded-2xl block"
                role="img"
                aria-label="Stylized city skyline with trees, elevated highways, and flowing vehicles"
              >
                <defs>
                  <linearGradient id="citySunset" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#9DBDDD" />
                    <stop offset="55%" stopColor="#E8B978" />
                    <stop offset="100%" stopColor="#F1E9DC" />
                  </linearGradient>
                </defs>
                <rect width="720" height="400" fill="url(#citySunset)" />

                {/* Distant & Foreground City Towers */}
                <g fill="#648EBA" opacity="0.55">
                  <rect x="45" y="135" width="58" height="165" rx="4" />
                  <rect x="122" y="95" width="66" height="205" rx="4" />
                  <rect x="210" y="155" width="50" height="145" rx="4" />
                  <rect x="455" y="110" width="70" height="190" rx="4" />
                  <rect x="545" y="140" width="60" height="160" rx="4" />
                </g>
                <g fill="#263B52" opacity="0.9">
                  <rect x="85" y="165" width="64" height="135" rx="4" />
                  <rect x="285" y="120" width="84" height="180" rx="4" />
                  <rect x="392" y="170" width="56" height="130" rx="4" />
                  <rect x="615" y="128" width="68" height="172" rx="4" />
                </g>
                {/* Lit Building Windows */}
                <g fill="#E8B978" opacity="0.8">
                  <rect x="302" y="142" width="10" height="12" rx="1" />
                  <rect x="322" y="142" width="10" height="12" rx="1" />
                  <rect x="342" y="142" width="10" height="12" rx="1" />
                  <rect x="302" y="168" width="10" height="12" rx="1" />
                  <rect x="342" y="168" width="10" height="12" rx="1" />
                </g>

                {/* Urban Park Greenery */}
                <path d="M0 285 Q240 265 720 290 L720 400 L0 400 Z" fill="#789B83" />
                <circle cx="242" cy="272" r="22" fill="#A6BE91" />
                <circle cx="515" cy="276" r="24" fill="#A6BE91" />

                {/* Multi-Level Urban Highway Flyover */}
                <path d="M0 325 C220 290, 480 290, 720 325" fill="none" stroke="#E5D4B9" strokeWidth="52" />
                <path d="M0 325 C220 290, 480 290, 720 325" fill="none" stroke="#263B52" strokeWidth="40" />
                <path d="M0 325 C220 290, 480 290, 720 325" fill="none" stroke="#E8B978" strokeWidth="2.5" className="rs-svg-flow" />

                {/* Flowing City Vehicles */}
                <rect ref={cityCarLeftRef} x="160" y="302" width="38" height="13" rx="5" fill="#9DBDDD" />
                <rect ref={cityCarRightRef} x="520" y="318" width="42" height="14" rx="5" fill="#E8B978" />
              </svg>
            </div>
          </div>
        </div>
      </section>

      {/* SCENE 7 — THE FINAL DESTINATION (Sunshine Gold & Warm Amber Sunrise into Slate Navy) */}
      <section className="relative pt-24 pb-28 sm:pt-32 sm:pb-36 px-5 sm:px-8 lg:px-12 bg-gradient-to-b from-[#E8B978] via-[#D99A55]/75 to-[#263B52] text-[#263B52] overflow-hidden">
        <svg
          viewBox="0 0 1440 460"
          preserveAspectRatio="xMidYMid slice"
          className="absolute inset-0 w-full h-full pointer-events-none opacity-85"
          aria-hidden="true"
        >
          <circle cx="720" cy="215" r="145" fill="#F1E9DC" opacity="0.55" />
          <path d="M0 310 L260 220 L540 295 L830 205 L1140 290 L1440 215 L1440 460 L0 460 Z" fill="#789B83" opacity="0.5" />
          <path d="M0 375 L1440 375 L1440 460 L0 460 Z" fill="#263B52" opacity="0.7" />
          <path d="M620 460 L702 285 L738 285 L820 460 Z" fill="#263B52" />
          <line x1="720" y1="285" x2="720" y2="460" stroke="#E8B978" strokeWidth="3.5" className="rs-svg-flow" />
        </svg>

        <div className="relative z-10 max-w-4xl mx-auto text-center">
          <span className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-[#F1E9DC] text-xs font-semibold text-[#263B52] shadow-xs">
            Scene 07 · Horizon Destination
          </span>
          <h2
            style={{ fontFamily: ILLUSTRATED_FONTS.heading }}
            className="mt-5 text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight leading-[1.07] text-[#263B52]"
          >
            Every road deserves a safer tomorrow.
          </h2>
          <div className="mt-9 flex justify-center">
            <button
              type="button"
              onClick={onExperience}
              className="inline-flex items-center gap-2.5 px-8 py-4 rounded-full bg-[#263B52] hover:bg-[#1C2C3E] text-[#F1E9DC] font-semibold text-sm shadow-lg transition-all cursor-pointer"
            >
              Experience ROADSHOW 2.0
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
};
