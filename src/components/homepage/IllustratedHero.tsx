import React, { useEffect, useRef } from 'react';
import { ArrowDown, ArrowRight } from 'lucide-react';
import { getIllustratedGsap, ILLUSTRATED_FONTS } from '../../tokens/natureIllustratedTokens';

interface IllustratedHeroProps {
  onStartScanning: () => void;
  onExplore: () => void;
}

export const IllustratedHero: React.FC<IllustratedHeroProps> = ({
  onStartScanning,
  onExplore,
}) => {
  const heroRef = useRef<HTMLElement>(null);
  const roadDrawRef = useRef<SVGPathElement>(null);
  const sunGroupRef = useRef<SVGGElement>(null);
  const mountainsFarRef = useRef<SVGGElement>(null);
  const mountainsMidRef = useRef<SVGGElement>(null);
  const treesGroupRef = useRef<SVGGElement>(null);

  useEffect(() => {
    const reduced =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced || !heroRef.current) return;

    const gsap = getIllustratedGsap();
    const ctx = gsap.context(() => {
      const tl = gsap.timeline({ defaults: { ease: 'power2.out' } });

      if (sunGroupRef.current) {
        tl.fromTo(sunGroupRef.current, { y: 42, opacity: 0 }, { y: 0, opacity: 1, duration: 0.9 }, 0.05);
      }
      if (mountainsFarRef.current) {
        tl.fromTo(mountainsFarRef.current, { y: 24, opacity: 0 }, { y: 0, opacity: 1, duration: 0.8 }, 0.15);
      }
      if (mountainsMidRef.current) {
        tl.fromTo(mountainsMidRef.current, { y: 28, opacity: 0 }, { y: 0, opacity: 1, duration: 0.8 }, 0.25);
      }
      if (treesGroupRef.current) {
        tl.fromTo(treesGroupRef.current, { y: 18, opacity: 0 }, { y: 0, opacity: 1, duration: 0.7 }, 0.35);
      }

      if (roadDrawRef.current) {
        const len = roadDrawRef.current.getTotalLength();
        gsap.set(roadDrawRef.current, { strokeDasharray: len, strokeDashoffset: len });
        tl.to(roadDrawRef.current, { strokeDashoffset: 0, duration: 1.25, ease: 'power2.inOut' }, 0.28);
      }

      tl.from(
        '.hero-copy-reveal',
        { y: 20, opacity: 0, duration: 0.7, stagger: 0.1, clearProps: 'transform,opacity' },
        0.45,
      );

      // Subtle scroll parallax on mountains
      if (mountainsFarRef.current) {
        gsap.to(mountainsFarRef.current, {
          y: 35,
          ease: 'none',
          scrollTrigger: { trigger: heroRef.current, start: 'top top', end: 'bottom top', scrub: true },
        });
      }
    }, heroRef);

    return () => ctx.revert();
  }, []);

  return (
    <section
      id="hero"
      ref={heroRef}
      className="relative min-h-[100svh] flex items-center overflow-hidden bg-[#9DBDDD] pt-24 pb-20"
    >
      {/* Full-Screen Original Multi-Layer Vector Landscape */}
      <svg
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 w-full h-full pointer-events-none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="heroSkyGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#648EBA" />
            <stop offset="42%" stopColor="#9DBDDD" />
            <stop offset="76%" stopColor="#E5D4B9" />
            <stop offset="100%" stopColor="#F1E9DC" />
          </linearGradient>
          <radialGradient id="sunHalo" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stopColor="#E8B978" stopOpacity="0.85" />
            <stop offset="55%" stopColor="#D99A55" stopOpacity="0.28" />
            <stop offset="100%" stopColor="#E8B978" stopOpacity="0" />
          </radialGradient>
        </defs>

        {/* 1. Illustrated Sunrise Sky */}
        <rect width="1440" height="900" fill="url(#heroSkyGrad)" />

        {/* 2. Warm Sun & Subtle Rays */}
        <g ref={sunGroupRef}>
          <circle cx="1050" cy="275" r="220" fill="url(#sunHalo)" className="rs-sun-rays" />
          <circle cx="1050" cy="275" r="66" fill="#E8B978" />
          <circle cx="1050" cy="275" r="46" fill="#F1E9DC" opacity="0.55" />
        </g>

        {/* 3. Drifting Vector Clouds */}
        <g className="rs-cloud-drift" opacity="0.85">
          <path
            d="M170 215 Q200 185 245 196 Q278 168 326 190 Q365 186 385 215 Z"
            fill="#F1E9DC"
          />
          <path
            d="M660 158 Q695 134 736 144 Q770 118 815 142 Q852 140 868 158 Z"
            fill="#F1E9DC"
            opacity="0.8"
          />
          <path
            d="M1110 180 Q1142 154 1185 166 Q1218 144 1265 168 Q1298 166 1315 182 Z"
            fill="#F1E9DC"
            opacity="0.72"
          />
        </g>

        {/* Gliding Skyline Birds */}
        <g fill="none" stroke="#263B52" strokeWidth="2.2" strokeLinecap="round" opacity="0.58">
          <path d="M510 210 Q522 198 534 210 Q546 198 558 210" />
          <path d="M582 184 Q590 175 598 184 Q606 175 614 184" />
          <path d="M890 236 Q900 226 910 236 Q920 226 930 236" />
        </g>

        {/* 4. Distant Slate & Deep-Blue Mountain Peaks */}
        <g ref={mountainsFarRef}>
          <path
            d="M0 545 L190 400 L370 485 L595 345 L825 465 L1060 355 L1275 450 L1440 375 L1440 900 L0 900 Z"
            fill="#648EBA"
            opacity="0.58"
          />
          <path
            d="M0 590 L240 465 L490 545 L720 420 L955 520 L1210 430 L1440 505 L1440 900 L0 900 Z"
            fill="#7FAEAA"
            opacity="0.72"
          />
        </g>

        {/* 5. Rolling Sage & Leaf-Green Countryside Hills */}
        <g ref={mountainsMidRef}>
          <path
            d="M0 620 Q360 545 730 625 T1440 575 L1440 900 L0 900 Z"
            fill="#789B83"
          />
          <path
            d="M0 690 Q420 625 890 695 T1440 650 L1440 900 L0 900 Z"
            fill="#A6BE91"
          />
          <path
            d="M0 770 Q540 725 1040 775 T1440 745 L1440 900 L0 900 Z"
            fill="#E5D4B9"
          />
        </g>

        {/* 6. Stylized Foreground & Roadside Trees */}
        <g ref={treesGroupRef}>
          {/* Left Pines & Leaf Canopy */}
          <g fill="#263B52" opacity="0.88">
            <polygon points="110,615 80,715 140,715" />
            <polygon points="155,640 130,725 180,725" />
          </g>
          <g fill="#789B83">
            <circle cx="240" cy="680" r="32" />
            <circle cx="268" cy="690" r="24" fill="#A6BE91" />
            <rect x="237" y="704" width="6" height="24" fill="#263B52" />
          </g>

          {/* Right Hillside Trees */}
          <g fill="#263B52" opacity="0.85">
            <polygon points="1310,605 1278,708 1342,708" />
            <polygon points="1365,632 1338,718 1392,718" />
          </g>
          <g fill="#789B83">
            <circle cx="1210" cy="665" r="28" />
            <circle cx="1184" cy="676" r="22" fill="#A6BE91" />
            <rect x="1207" y="688" width="5" height="22" fill="#263B52" />
          </g>
        </g>

        {/* 7. Signature Winding Horizon Highway + Animated Road Markings */}
        <path
          d="M720 900 C745 815, 885 750, 975 685 C1060 622, 1020 572, 1040 538"
          fill="none"
          stroke="#E5D4B9"
          strokeWidth="122"
          strokeLinecap="round"
        />
        <path
          ref={roadDrawRef}
          d="M720 900 C745 815, 885 750, 975 685 C1060 622, 1020 572, 1040 538"
          fill="none"
          stroke="#263B52"
          strokeWidth="98"
          strokeLinecap="round"
        />
        <path
          d="M720 900 C745 815, 885 750, 975 685 C1060 622, 1020 572, 1040 538"
          fill="none"
          stroke="#E8B978"
          strokeWidth="4"
          strokeLinecap="round"
          className="rs-svg-flow"
        />
      </svg>

      {/* Soft Cream Legibility Gradient behind Left Typography */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-0 left-0 w-full lg:w-[66%] bg-gradient-to-r from-[#F1E9DC]/92 via-[#F1E9DC]/72 to-transparent"
      />

      {/* Editorial Foreground */}
      <div className="relative z-10 max-w-[1640px] mx-auto px-5 sm:px-8 lg:px-12 w-full">
        <div className="max-w-2xl">
          <div className="hero-copy-reveal inline-flex items-center gap-2.5 px-4 py-1.5 rounded-full bg-[#E5D4B9]/90 border border-[#C68E72]/35 text-xs font-semibold text-[#263B52] shadow-xs">
            <span className="h-2 w-2 rounded-full bg-[#789B83]" />
            SEE THE RISK BEFORE THE CRASH. · Akshit Patel &amp; Shrey Patel
          </div>

          <div
            style={{ fontFamily: ILLUSTRATED_FONTS.heading }}
            className="hero-copy-reveal mt-6 text-sm font-bold tracking-[0.16em] uppercase text-[#648EBA]"
          >
            ROADSHOW 3.0
          </div>

          <h1
            style={{ fontFamily: ILLUSTRATED_FONTS.heading }}
            className="hero-copy-reveal mt-2.5 text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight leading-[1.07] text-[#263B52]"
          >
            Road Intelligence for a Safer, Smarter Tomorrow.
          </h1>

          <p
            style={{ fontFamily: ILLUSTRATED_FONTS.body }}
            className="hero-copy-reveal mt-5 text-base sm:text-xl font-medium text-[#263B52]/80"
          >
            Monitor. Analyse. Ensure Safety.
          </p>

          <div className="hero-copy-reveal mt-8 flex flex-col sm:flex-row items-stretch sm:items-center gap-3.5">
            <button
              type="button"
              onClick={onStartScanning}
              className="inline-flex items-center justify-center gap-2.5 px-7 py-3.5 rounded-full bg-[#263B52] hover:bg-[#1C2C3E] text-[#F1E9DC] font-semibold text-sm shadow-sm hover:shadow-md transition-all cursor-pointer"
            >
              Start Scanning
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>

            <button
              type="button"
              onClick={onExplore}
              className="inline-flex items-center justify-center gap-2 px-7 py-3.5 rounded-full bg-[#F1E9DC]/95 hover:bg-[#FFFFFF] border border-[#648EBA]/45 text-[#263B52] font-semibold text-sm shadow-xs transition-all cursor-pointer"
            >
              Explore ROADSHOW
            </button>
          </div>

          <div className="hero-copy-reveal mt-11 inline-flex items-center gap-2 text-xs font-semibold text-[#263B52]/75">
            <ArrowDown className="w-4 h-4 text-[#D99A55]" aria-hidden="true" />
            <span>Scroll to follow the road journey</span>
          </div>
        </div>
      </div>
    </section>
  );
};
