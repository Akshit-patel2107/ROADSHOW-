import React, { useEffect, useRef } from 'react';
import { getIllustratedGsap, ILLUSTRATED_FONTS } from '../../tokens/natureIllustratedTokens';

export const RoadJourneyScenes1To3: React.FC = () => {
  const wrapRef = useRef<HTMLDivElement>(null);
  const scene1RoadRef = useRef<SVGPathElement>(null);
  const scene1SunRef = useRef<SVGCircleElement>(null);
  const scene2CarRef = useRef<SVGGElement>(null);
  const scene3VehicleRef = useRef<SVGGElement>(null);
  const scene3Bar1Ref = useRef<SVGRectElement>(null);
  const scene3Bar2Ref = useRef<SVGRectElement>(null);
  const scene3Bar3Ref = useRef<SVGRectElement>(null);

  useEffect(() => {
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || !wrapRef.current) return;

    const gsap = getIllustratedGsap();
    const ctx = gsap.context(() => {
      // Scene 1: Road draws downward as visitor begins journey & sun rises gently
      if (scene1RoadRef.current) {
        const len = scene1RoadRef.current.getTotalLength();
        gsap.set(scene1RoadRef.current, { strokeDasharray: len, strokeDashoffset: len });
        gsap.to(scene1RoadRef.current, {
          strokeDashoffset: 0,
          ease: 'none',
          scrollTrigger: {
            trigger: '#scene-beginning',
            start: 'top 78%',
            end: 'center center',
            scrub: 0.6,
          },
        });
      }

      if (scene1SunRef.current) {
        gsap.fromTo(
          scene1SunRef.current,
          { attr: { cy: 145 } },
          {
            attr: { cy: 86 },
            ease: 'none',
            scrollTrigger: {
              trigger: '#scene-beginning',
              start: 'top bottom',
              end: 'bottom top',
              scrub: 0.7,
            },
          },
        );
      }

      // Scene 2: Illustrated vehicle glides smoothly along curved countryside highway
      if (scene2CarRef.current) {
        gsap.fromTo(
          scene2CarRef.current,
          { x: -130, y: 18 },
          {
            x: 155,
            y: -14,
            ease: 'none',
            scrollTrigger: {
              trigger: '#scene-countryside',
              start: 'top 80%',
              end: 'bottom 25%',
              scrub: 0.7,
            },
          },
        );
      }

      // Scene 3: Tracked vehicle + calm monitoring bars activate under overhead camera
      if (scene3VehicleRef.current) {
        gsap.fromTo(
          scene3VehicleRef.current,
          { x: -120 },
          {
            x: 115,
            ease: 'none',
            scrollTrigger: {
              trigger: '#scene-intelligence',
              start: 'top 80%',
              end: 'bottom 30%',
              scrub: 0.7,
            },
          },
        );
      }

      [scene3Bar1Ref.current, scene3Bar2Ref.current, scene3Bar3Ref.current].forEach((bar, i) => {
        if (!bar) return;
        gsap.fromTo(
          bar,
          { scaleY: 0.2, transformOrigin: 'bottom center' },
          {
            scaleY: 1,
            duration: 0.65,
            delay: i * 0.1,
            ease: 'power2.out',
            scrollTrigger: {
              trigger: '#scene-intelligence',
              start: 'top 65%',
              toggleActions: 'play none none reverse',
            },
          },
        );
      });
    }, wrapRef);

    return () => ctx.revert();
  }, []);

  return (
    <div ref={wrapRef}>
      {/* SCENE 1 — THE BEGINNING (Sky Blue + Deep Blue Mountain Pass) */}
      <section
        id="scene-beginning"
        className="relative py-24 sm:py-32 px-5 sm:px-8 lg:px-12 bg-gradient-to-b from-[#9DBDDD] to-[#648EBA] text-[#263B52] overflow-hidden"
      >
        <div className="max-w-[1640px] w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center">
          <div className="lg:col-span-5">
            <span className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-[#F1E9DC]/90 text-xs font-semibold text-[#263B52]">
              Scene 01 · Mountain Horizon
            </span>
            <h2
              style={{ fontFamily: ILLUSTRATED_FONTS.heading }}
              className="mt-4 text-3xl sm:text-5xl font-bold tracking-tight leading-[1.09] text-[#F1E9DC]"
            >
              Every road begins with a journey.
            </h2>
            <p
              style={{ fontFamily: ILLUSTRATED_FONTS.body }}
              className="mt-5 text-base sm:text-lg leading-relaxed text-[#F1E9DC]/90"
            >
              Before vehicles merge onto busy arteries, open mountain corridors frame the quiet clarity every commuter relies on.
            </p>
          </div>

          <div className="lg:col-span-7">
            <div className="rounded-3xl overflow-hidden border border-[#F1E9DC]/35 bg-[#F1E9DC] p-3 shadow-lg">
              <svg
                viewBox="0 0 720 420"
                className="w-full h-auto rounded-2xl block"
                role="img"
                aria-label="Vector illustration of a mountain pass road extending toward rising morning sunlight"
              >
                <defs>
                  <linearGradient id="s1Sky" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#648EBA" />
                    <stop offset="65%" stopColor="#9DBDDD" />
                    <stop offset="100%" stopColor="#E5D4B9" />
                  </linearGradient>
                </defs>
                <rect width="720" height="420" fill="url(#s1Sky)" />
                <circle ref={scene1SunRef} cx="520" cy="115" r="44" fill="#E8B978" />
                <g className="rs-cloud-drift" opacity="0.88">
                  <path d="M90 95 Q115 74 148 84 Q174 64 210 86 Q236 86 248 98 Z" fill="#F1E9DC" />
                </g>
                {/* Layered Mountains */}
                <path d="M0 290 L140 165 L295 250 L455 130 L610 230 L720 175 L720 420 L0 420 Z" fill="#263B52" opacity="0.45" />
                <path d="M0 325 L195 215 L370 295 L555 205 L720 285 L720 420 L0 420 Z" fill="#789B83" />
                <path d="M0 365 Q230 330 460 368 T720 345 L720 420 L0 420 Z" fill="#A6BE91" />
                {/* Pine Clusters */}
                <g fill="#263B52">
                  <polygon points="85,295 62,360 108,360" />
                  <polygon points="122,312 102,366 142,366" />
                  <polygon points="620,285 595,355 645,355" />
                </g>
                {/* Extending Mountain Road */}
                <path
                  d="M275 420 C310 350, 385 320, 445 275 C478 250, 465 232, 485 212"
                  fill="none"
                  stroke="#E5D4B9"
                  strokeWidth="80"
                  strokeLinecap="round"
                />
                <path
                  ref={scene1RoadRef}
                  d="M275 420 C310 350, 385 320, 445 275 C478 250, 465 232, 485 212"
                  fill="none"
                  stroke="#263B52"
                  strokeWidth="62"
                  strokeLinecap="round"
                />
                <path
                  d="M275 420 C310 350, 385 320, 445 275 C478 250, 465 232, 485 212"
                  fill="none"
                  stroke="#E8B978"
                  strokeWidth="3"
                  strokeLinecap="round"
                  className="rs-svg-flow"
                />
              </svg>
            </div>
          </div>
        </div>
      </section>

      {/* SCENE 2 — THE WORLD AROUND US (Forest Sage & Leaf Green Countryside) */}
      <section
        id="scene-countryside"
        className="relative py-24 sm:py-32 px-5 sm:px-8 lg:px-12 bg-[#789B83] text-[#F1E9DC] overflow-hidden"
      >
        <div className="max-w-[1640px] w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center">
          <div className="lg:col-span-7 order-2 lg:order-1">
            <div className="rounded-3xl overflow-hidden border border-[#F1E9DC]/30 bg-[#F1E9DC] p-3 shadow-lg">
              <svg
                viewBox="0 0 720 420"
                className="w-full h-auto rounded-2xl block"
                role="img"
                aria-label="Vector countryside landscape with curving road, rolling meadows, and a traveling car"
              >
                <defs>
                  <linearGradient id="s2Sky" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#9DBDDD" />
                    <stop offset="100%" stopColor="#F1E9DC" />
                  </linearGradient>
                </defs>
                <rect width="720" height="420" fill="url(#s2Sky)" />
                {/* Rolling Countryside Hills */}
                <path d="M0 245 Q180 185 390 240 T720 215 L720 420 L0 420 Z" fill="#A6BE91" />
                <path d="M0 305 Q250 250 510 305 T720 275 L720 420 L0 420 Z" fill="#789B83" />
                <path d="M0 365 Q280 340 540 370 T720 355 L720 420 L0 420 Z" fill="#E5D4B9" />

                {/* Deciduous & Conifer Trees */}
                <g>
                  <circle cx="135" cy="245" r="30" fill="#789B83" />
                  <circle cx="165" cy="255" r="22" fill="#A6BE91" />
                  <rect x="132" y="272" width="5" height="22" fill="#263B52" />

                  <circle cx="575" cy="222" r="28" fill="#263B52" opacity="0.85" />
                  <circle cx="605" cy="235" r="20" fill="#789B83" />
                  <rect x="572" y="248" width="5" height="20" fill="#263B52" />
                </g>

                {/* Winding Countryside Highway */}
                <path
                  d="M-30 335 C180 330, 310 275, 445 290 C585 305, 650 265, 760 255"
                  fill="none"
                  stroke="#E5D4B9"
                  strokeWidth="66"
                />
                <path
                  d="M-30 335 C180 330, 310 275, 445 290 C585 305, 650 265, 760 255"
                  fill="none"
                  stroke="#263B52"
                  strokeWidth="52"
                />
                <path
                  d="M-30 335 C180 330, 310 275, 445 290 C585 305, 650 265, 760 255"
                  fill="none"
                  stroke="#F1E9DC"
                  strokeWidth="2.5"
                  className="rs-svg-flow"
                />

                {/* Moving Vector Vehicle */}
                <g ref={scene2CarRef} transform="translate(340, 272)">
                  <rect x="-26" y="-12" width="52" height="16" rx="5" fill="#E8B978" />
                  <path d="M-16 -12 L-8 -22 L12 -22 L19 -12 Z" fill="#F1E9DC" />
                  <circle cx="-15" cy="5" r="5" fill="#263B52" />
                  <circle cx="15" cy="5" r="5" fill="#263B52" />
                </g>
              </svg>
            </div>
          </div>

          <div className="lg:col-span-5 order-1 lg:order-2">
            <span className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-[#F1E9DC] text-xs font-semibold text-[#263B52]">
              Scene 02 · Connecting Communities
            </span>
            <h2
              style={{ fontFamily: ILLUSTRATED_FONTS.heading }}
              className="mt-4 text-3xl sm:text-5xl font-bold tracking-tight leading-[1.09] text-[#F1E9DC]"
            >
              Every day, millions of journeys happen on roads that connect our world.
            </h2>
            <p
              style={{ fontFamily: ILLUSTRATED_FONTS.body }}
              className="mt-5 text-base sm:text-lg leading-relaxed text-[#F1E9DC]/90"
            >
              From countryside highways to neighborhood avenues, safe mobility depends on spotting changing patterns early.
            </p>
          </div>
        </div>
      </section>

      {/* SCENE 3 — WHEN INTELLIGENCE MEETS THE ROAD (Ocean Teal & Architectural Analytics) */}
      <section
        id="about"
        className="relative py-24 sm:py-32 px-5 sm:px-8 lg:px-12 bg-[#7FAEAA] text-[#263B52] overflow-hidden"
      >
        <div className="max-w-[1640px] w-full mx-auto grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-14 items-center">
          <div className="lg:col-span-5">
            <span className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-[#263B52] text-xs font-semibold text-[#F1E9DC]">
              Scene 03 · Architectural Intelligence
            </span>
            <h2
              style={{ fontFamily: ILLUSTRATED_FONTS.heading }}
              className="mt-4 text-3xl sm:text-5xl font-bold tracking-tight leading-[1.09] text-[#263B52]"
            >
              What if every road could tell us what is happening?
            </h2>
            <p
              style={{ fontFamily: ILLUSTRATED_FONTS.body }}
              className="mt-5 text-base sm:text-lg leading-relaxed text-[#263B52]/85"
            >
              Calm vision geometry observes lane speed, separation, and trajectories right above existing road cameras.
            </p>

            <div className="mt-7 flex flex-wrap gap-3 text-xs font-semibold">
              <span className="px-3.5 py-2 rounded-full bg-[#F1E9DC] text-[#263B52]">
                Blue · Corridor Tracking
              </span>
              <span className="px-3.5 py-2 rounded-full bg-[#E8B978] text-[#263B52]">
                Amber · Conflict Signal
              </span>
              <span className="px-3.5 py-2 rounded-full bg-[#FFFFFF] text-[#263B52]">
                Teal · Telemetry Ready
              </span>
            </div>
          </div>

          <div className="lg:col-span-7">
            <div className="rounded-3xl overflow-hidden border border-[#263B52]/20 bg-[#F1E9DC] p-3 shadow-lg">
              <svg
                viewBox="0 0 720 420"
                className="w-full h-auto rounded-2xl block"
                role="img"
                aria-label="Vector highway with overhead surveillance camera, vehicle detection marker, and mini analytics card"
              >
                <rect width="720" height="420" fill="#9DBDDD" />
                <path d="M0 240 Q260 205 720 235 L720 420 L0 420 Z" fill="#A6BE91" />
                <path d="M0 285 L720 285 L720 420 L0 420 Z" fill="#E5D4B9" />

                {/* Straight Multi-Lane Modern Highway */}
                <rect x="0" y="295" width="720" height="92" fill="#263B52" />
                <line x1="0" y1="341" x2="720" y2="341" stroke="#F1E9DC" strokeWidth="3" className="rs-svg-flow" />

                {/* Overhead Monitoring Pole & Camera */}
                <g>
                  <rect x="176" y="138" width="8" height="162" rx="3" fill="#263B52" />
                  <path d="M180 144 L290 144" stroke="#263B52" strokeWidth="6" strokeLinecap="round" />
                  <rect x="275" y="134" width="32" height="18" rx="4" fill="#648EBA" />
                  <circle cx="305" cy="143" r="4" fill="#E8B978" />
                  {/* Subtle Observation Cone */}
                  <polygon points="300,152 245,295 395,295" fill="#9DBDDD" opacity="0.28" />
                </g>

                {/* Active Waypoint Node */}
                <g transform="translate(320, 295)">
                  <circle r="10" fill="#E8B978" opacity="0.45" />
                  <circle r="5" fill="#D99A55" />
                </g>

                {/* Tracked Vehicle + Tasteful Indicator Bracket */}
                <g ref={scene3VehicleRef} transform="translate(350, 316)">
                  <rect
                    x="-36"
                    y="-22"
                    width="72"
                    height="36"
                    rx="6"
                    fill="none"
                    stroke="#E8B978"
                    strokeWidth="2.5"
                    strokeDasharray="6 4"
                  />
                  <rect x="-26" y="-12" width="52" height="16" rx="5" fill="#F1E9DC" />
                  <path d="M-15 -12 L-7 -20 L11 -20 L18 -12 Z" fill="#9DBDDD" />
                  <circle cx="-15" cy="5" r="4.5" fill="#263B52" />
                  <circle cx="15" cy="5" r="4.5" fill="#263B52" />
                </g>

                {/* Mini Tasteful Analytics Card */}
                <g transform="translate(475, 76)">
                  <rect width="205" height="136" rx="16" fill="#FFFFFF" stroke="#648EBA" strokeWidth="1.5" />
                  <rect x="16" y="16" width="76" height="8" rx="4" fill="#648EBA" opacity="0.85" />
                  <rect x="16" y="32" width="120" height="6" rx="3" fill="#E5D4B9" />
                  <rect ref={scene3Bar1Ref} x="24" y="66" width="24" height="50" rx="5" fill="#648EBA" />
                  <rect ref={scene3Bar2Ref} x="62" y="54" width="24" height="62" rx="5" fill="#7FAEAA" />
                  <rect ref={scene3Bar3Ref} x="100" y="76" width="24" height="40" rx="5" fill="#D99A55" />
                  <path d="M138 102 L156 80 L172 88 L190 64" fill="none" stroke="#263B52" strokeWidth="2.5" strokeLinecap="round" />
                </g>
              </svg>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
