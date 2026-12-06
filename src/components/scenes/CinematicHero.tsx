import { useEffect, useRef } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { ArrowRight, Sparkles, Upload } from 'lucide-react';
import { TRANSITION_PRESETS } from '../../tokens/motionTokens';
import {
  ensureGsapScrollTrigger,
  prefersReducedMotionMedia,
  SCROLL_TIMELINE_PRESETS,
} from '../../tokens/scrollTimelines';
import { Button } from '../ui';
import { SceneBackground } from './SceneBackground';

export interface CinematicHeroProps {
  onExploreDemo: () => void;
  onUploadFootage: () => void;
}

export function CinematicHero({ onExploreDemo, onUploadFootage }: CinematicHeroProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const sectionRef = useRef<HTMLElement | null>(null);
  const backdropRef = useRef<HTMLDivElement | null>(null);
  const mountainsRef = useRef<HTMLDivElement | null>(null);
  const villageRef = useRef<HTMLDivElement | null>(null);
  const cloudsRef = useRef<HTMLDivElement | null>(null);
  const busRef = useRef<HTMLDivElement | null>(null);
  const foregroundRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (prefersReducedMotion || prefersReducedMotionMedia()) return;
    if (!sectionRef.current) return;
    if (window.innerWidth < 768) return;

    const gsap = ensureGsapScrollTrigger();
    const ctx = gsap.context(() => {
      const tl = gsap.timeline({
        scrollTrigger: {
          trigger: sectionRef.current,
          start: SCROLL_TIMELINE_PRESETS.heroSection.start,
          end: SCROLL_TIMELINE_PRESETS.heroSection.end,
          scrub: SCROLL_TIMELINE_PRESETS.heroSection.scrub,
        },
      });

      if (backdropRef.current) {
        tl.to(backdropRef.current, { y: 42, scale: 1.04, ease: 'none' }, 0);
      }
      if (mountainsRef.current) {
        tl.to(mountainsRef.current, { y: 24, ease: 'none' }, 0);
      }
      if (villageRef.current) {
        tl.to(villageRef.current, { y: 16, ease: 'none' }, 0);
      }
      if (cloudsRef.current) {
        tl.to(cloudsRef.current, { x: 38, ease: 'none' }, 0);
      }
      if (busRef.current) {
        tl.fromTo(
          busRef.current,
          { x: -64, y: 8, scale: 0.96 },
          { x: 84, y: -12, scale: 0.88, ease: 'none' },
          0
        );
      }
      if (foregroundRef.current) {
        tl.to(foregroundRef.current, { y: -16, ease: 'none' }, 0);
      }
    }, sectionRef);

    return () => ctx.revert();
  }, [prefersReducedMotion]);

  return (
    <section ref={sectionRef} className="relative w-full">
      <SceneBackground
        scene="hero"
        className="min-h-[88vh] w-full flex items-end"
        sceneRefs={{
          backdrop: backdropRef,
          mountains: mountainsRef,
          village: villageRef,
          clouds: cloudsRef,
          bus: busRef,
          foreground: foregroundRef,
        }}
      >
        {/* Clean restrained teal telemetry vector accent over right countryside corridor */}
        <svg
          aria-hidden="true"
          viewBox="0 0 1200 700"
          className="hidden lg:block absolute inset-0 w-full h-full pointer-events-none opacity-80"
        >
          <path
            d="M 960 125 L 790 420 M 960 125 L 1120 390"
            stroke="#398B78"
            strokeOpacity="0.32"
            strokeDasharray="6 6"
          />
          <circle cx="960" cy="125" r="7" fill="#398B78" fillOpacity="0.85" />
          <text
            x="976"
            y="129"
            fill="#344B45"
            fontSize="11"
            fontWeight="600"
            fontFamily="JetBrains Mono, monospace"
          >
            CORRIDOR MONITOR
          </text>
          <path
            d="M 815 585 Q 905 485 1045 445"
            stroke="#398B78"
            strokeWidth="2.2"
            fill="none"
            className="rs-svg-flow"
          />
          <ellipse
            cx="890"
            cy="475"
            rx="78"
            ry="32"
            fill="#398B78"
            fillOpacity="0.08"
            stroke="#398B78"
            strokeOpacity="0.45"
            strokeDasharray="4 4"
          />
        </svg>

        <div className="relative z-10 w-full max-w-6xl mx-auto px-5 sm:px-8 pt-32 pb-16 sm:pb-24">
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={TRANSITION_PRESETS.hero}
            className="max-w-2xl space-y-6"
          >
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#FFFFFF]/88 backdrop-blur-md border border-[#DCE5DC] text-[11px] font-semibold uppercase tracking-[0.12em] text-[#398B78] shadow-xs">
              <Sparkles className="w-3.5 h-3.5 text-[#E9B94D]" aria-hidden="true" />
              <span>ROADSHADOW 2.0 · Road-Safety Intelligence</span>
            </div>

            <h1 className="text-[44px] sm:text-[60px] lg:text-[68px] font-medium tracking-[-0.028em] text-[#344B45] leading-[1.06]">
              SEE THE RISK.
              <br />
              BEFORE THE CRASH.
            </h1>

            <p className="text-base sm:text-[19px] text-[#52645C] font-normal max-w-xl leading-relaxed">
              Turn ordinary traffic camera footage into trustworthy vehicle tracking, Time-to-Collision physics, and actionable road safety insights.
            </p>

            <div className="flex flex-wrap items-center gap-3.5 pt-2">
              <Button
                variant="primary"
                size="lg"
                onClick={onExploreDemo}
                rightIcon={<ArrowRight className="w-4 h-4" />}
              >
                Explore ROADSHADOW
              </Button>
              <Button
                variant="secondary"
                size="lg"
                onClick={onUploadFootage}
                leftIcon={<Upload className="w-4 h-4 text-[#398B78]" />}
                className="border-[#B9D9CC] shadow-xs"
              >
                Upload Corridor Video
              </Button>
            </div>
          </motion.div>
        </div>
      </SceneBackground>
    </section>
  );
}
