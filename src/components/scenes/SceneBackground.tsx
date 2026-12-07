import React, { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import heroCountrysideImg from '../../assets/scenes/hero-countryside.webp';
import heroCountrysidePosterImg from '../../assets/scenes/hero-countryside-poster.webp';
import distantMountainsImg from '../../assets/scenes/distant-mountains.webp';
import villageBackgroundImg from '../../assets/scenes/village-background.webp';
import roadForegroundImg from '../../assets/scenes/road-foreground.webp';
import journeyWindowImg from '../../assets/scenes/journey-window.webp';
import loginGardenImg from '../../assets/scenes/login-garden.webp';
import dashboardHeaderImg from '../../assets/scenes/dashboard-header.webp';
import sunsetRoadImg from '../../assets/scenes/sunset-road.webp';
import { AnimatedClouds } from './AnimatedClouds';
import { FloatingParticles } from './FloatingParticles';
import { MovingBus } from './MovingBus';
import { ParallaxLayer } from './ParallaxLayer';
import { WindChime } from './WindChime';

export type SceneKind = 'hero' | 'journey' | 'login' | 'dashboard' | 'footer';

export interface SceneRefs {
  backdrop?: React.Ref<HTMLDivElement>;
  mountains?: React.Ref<HTMLDivElement>;
  village?: React.Ref<HTMLDivElement>;
  clouds?: React.Ref<HTMLDivElement>;
  bus?: React.Ref<HTMLDivElement>;
  foreground?: React.Ref<HTMLDivElement>;
}

export interface SceneBackgroundProps {
  scene: SceneKind;
  className?: string;
  children?: React.ReactNode;
  sceneRefs?: SceneRefs;
}

/**
 * Reusable bright, sunlit nature-inspired countryside background orchestrator.
 * Automatically pauses ambient motion offscreen or when tab is hidden, and respects reduced motion.
 */
export function SceneBackground({
  scene,
  className = '',
  children,
  sceneRefs,
}: SceneBackgroundProps) {
  const prefersReducedMotion = Boolean(useReducedMotion());
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [inViewport, setInViewport] = useState(true);
  const [tabVisible, setTabVisible] = useState(
    typeof document === 'undefined' ? true : document.visibilityState === 'visible'
  );
  const [isMobile, setIsMobile] = useState(
    typeof window === 'undefined' ? false : window.innerWidth < 768
  );

  useEffect(() => {
    const onVis = () => setTabVisible(document.visibilityState === 'visible');
    const onResize = () => setIsMobile(window.innerWidth < 768);
    document.addEventListener('visibilitychange', onVis);
    window.addEventListener('resize', onResize, { passive: true });
    return () => {
      document.removeEventListener('visibilitychange', onVis);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries[0]) setInViewport(entries[0].isIntersecting);
      },
      { threshold: 0.05 }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const paused = prefersReducedMotion || !inViewport || !tabVisible;

  return (
    <div
      ref={containerRef}
      data-scene={scene}
      data-scene-paused={paused ? 'true' : 'false'}
      className={`relative overflow-hidden ${className}`}
    >
      {scene === 'hero' && (
        <div aria-hidden="true" className="absolute inset-0 pointer-events-none select-none bg-[#EDF4EC]">
          <ParallaxLayer layerRef={sceneRefs?.backdrop} zIndex={1} className="absolute inset-0">
            <img
              src={isMobile || prefersReducedMotion ? heroCountrysidePosterImg : heroCountrysideImg}
              alt=""
              fetchPriority="high"
              decoding="async"
              className="w-full h-full object-cover object-center brightness-[1.06] saturate-[0.95]"
            />
          </ParallaxLayer>

          {!isMobile && (
            <>
              <ParallaxLayer
                layerRef={sceneRefs?.mountains}
                zIndex={2}
                className="absolute inset-x-0 bottom-[26%] opacity-25"
              >
                <img src={distantMountainsImg} alt="" decoding="async" className="w-full h-auto" />
              </ParallaxLayer>

              <AnimatedClouds
                layerRef={sceneRefs?.clouds}
                opacity={0.52}
                durationSec={34}
                reducedMotion={prefersReducedMotion}
                className="absolute inset-x-0 top-0 z-[3]"
              />

              <ParallaxLayer
                layerRef={sceneRefs?.village}
                zIndex={4}
                className="hidden lg:block absolute inset-x-0 bottom-[18%] opacity-20"
              >
                <img src={villageBackgroundImg} alt="" decoding="async" className="w-full h-auto" />
              </ParallaxLayer>
            </>
          )}

          {/* Sunlit yellow rural bus riding cleanly on the right countryside road */}
          <div className="absolute inset-x-0 bottom-[13%] sm:bottom-[15%] z-[6] flex justify-end pr-[6%] sm:pr-[10%]">
            <MovingBus
              busRef={sceneRefs?.bus}
              reducedMotion={prefersReducedMotion}
              className="w-36 sm:w-52 lg:w-64 opacity-95"
            />
          </div>

          {!isMobile && (
            <ParallaxLayer
              layerRef={sceneRefs?.foreground}
              zIndex={7}
              className="absolute inset-x-0 -bottom-2 opacity-40"
            >
              <img
                src={roadForegroundImg}
                alt=""
                decoding="async"
                className={`w-full h-20 sm:h-24 object-cover ${prefersReducedMotion ? '' : 'rs-grass-sway'}`}
              />
            </ParallaxLayer>
          )}

          <FloatingParticles
            count={isMobile ? 4 : 7}
            tone="sunlight"
            reducedMotion={prefersReducedMotion}
            className="z-[8]"
          />

          {/* Bright Ivory & Pastel Sage Daylight Scrim for high contrast dark-muted-green headings */}
          <div className="absolute inset-0 z-[9] bg-gradient-to-r from-[#F5F8F2]/94 via-[#F5F8F2]/76 to-[#F5F8F2]/12" />
          <div className="absolute inset-0 z-[9] bg-gradient-to-t from-[#F5F8F2] via-transparent to-[#F5F8F2]/35" />
        </div>
      )}

      {scene === 'journey' && (
        <div aria-hidden="true" className="absolute inset-0 pointer-events-none select-none bg-[#EDF4EC]">
          <ParallaxLayer layerRef={sceneRefs?.backdrop} zIndex={1} className="absolute inset-0">
            <img
              src={journeyWindowImg}
              alt=""
              loading="lazy"
              decoding="async"
              className="w-full h-full object-cover object-center brightness-[1.04]"
            />
          </ParallaxLayer>
          {!isMobile && (
            <AnimatedClouds
              opacity={0.3}
              durationSec={26}
              reducedMotion={prefersReducedMotion}
              className="absolute inset-x-0 top-2 z-[2]"
            />
          )}
          <FloatingParticles
            count={isMobile ? 0 : 4}
            tone="sunlight"
            reducedMotion={prefersReducedMotion}
            className="z-[3]"
          />
          <div className="absolute inset-0 z-[4] bg-gradient-to-r from-[#F5F8F2]/92 via-[#F5F8F2]/65 to-transparent" />
        </div>
      )}

      {scene === 'login' && (
        <div aria-hidden="true" className="absolute inset-0 pointer-events-none select-none bg-[#EDF4EC]">
          <img
            src={loginGardenImg}
            alt=""
            decoding="async"
            className="w-full h-full object-cover object-right-bottom opacity-95 brightness-[1.05]"
          />
          {!isMobile && (
            <WindChime
              reducedMotion={prefersReducedMotion}
              className="hidden sm:block absolute top-0 right-12 lg:right-20 w-16 lg:w-20 z-[3]"
            />
          )}
          <FloatingParticles
            count={isMobile ? 4 : 7}
            tone="sunlight"
            reducedMotion={prefersReducedMotion}
            className="z-[4]"
          />
          <div className="absolute inset-0 z-[5] bg-gradient-to-b from-[#F5F8F2]/90 via-[#F5F8F2]/42 to-transparent" />
        </div>
      )}

      {scene === 'dashboard' && (
        <div aria-hidden="true" className="absolute inset-0 pointer-events-none select-none bg-[#F1E9DC]">
          <svg viewBox="0 0 1200 260" preserveAspectRatio="xMidYMid slice" className="w-full h-full opacity-90">
            <defs>
              <linearGradient id="dashBgGrad" x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor="#F1E9DC" />
                <stop offset="55%" stopColor="#E5D4B9" />
                <stop offset="100%" stopColor="#9DBDDD" stopOpacity="0.65" />
              </linearGradient>
            </defs>
            <rect width="1200" height="260" fill="url(#dashBgGrad)" />
            <circle cx="1050" cy="65" r="44" fill="#E8B978" opacity="0.65" />
            <path d="M520 260 L740 155 L930 215 L1120 130 L1200 175 L1200 260 Z" fill="#648EBA" opacity="0.22" />
            <path d="M440 260 Q720 195 1200 225 L1200 260 Z" fill="#789B83" opacity="0.24" />
            <path d="M760 260 C840 215, 960 195, 1080 175" fill="none" stroke="#263B52" strokeWidth="14" strokeLinecap="round" opacity="0.25" />
          </svg>
        </div>
      )}

      {scene === 'footer' && (
        <div aria-hidden="true" className="absolute inset-0 pointer-events-none select-none bg-[#EDF4EC]">
          <ParallaxLayer layerRef={sceneRefs?.backdrop} zIndex={1} className="absolute inset-0">
            <img
              src={sunsetRoadImg}
              alt=""
              loading="lazy"
              decoding="async"
              className="w-full h-full object-cover object-center brightness-[1.08] saturate-[0.88]"
            />
          </ParallaxLayer>
          <FloatingParticles
            count={isMobile ? 3 : 5}
            tone="golden"
            reducedMotion={prefersReducedMotion}
            className="z-[2]"
          />
          {/* Light ivory-sage luminous overlay keeping sunset warmth bright & readable */}
          <div className="absolute inset-0 z-[3] bg-gradient-to-t from-[#F5F8F2] via-[#EDF4EC]/80 to-[#F5F8F2]/45" />
        </div>
      )}

      <div className="relative z-10">{children}</div>
    </div>
  );
}
