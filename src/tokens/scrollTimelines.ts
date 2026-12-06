import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

let pluginRegistered = false;

export function ensureGsapScrollTrigger(): typeof gsap {
  if (typeof window !== 'undefined' && !pluginRegistered) {
    gsap.registerPlugin(ScrollTrigger);
    pluginRegistered = true;
  }
  return gsap;
}

/**
 * Reversible, non-hijacking GSAP ScrollTrigger choreography tokens.
 * Controls multi-layer parallax depths, bus travel across the winding road, and smooth section fades.
 */
export const SCROLL_DEPTHS = {
  sky: 0.08,
  mountains: 0.16,
  village: 0.28,
  heroCameraZoom: 1.05,
  roadSurface: 0.36,
  foregroundGrass: 0.58,
  journeyWindowBackdrop: 0.22,
} as const;

export const SCROLL_SCRUB = {
  gentle: 0.85,
  tight: 0.5,
} as const;

export const SCROLL_TIMELINE_PRESETS = {
  heroSection: {
    start: 'top top',
    end: 'bottom top',
    scrub: SCROLL_SCRUB.gentle,
  },
  journeySection: {
    start: 'top bottom',
    end: 'bottom top',
    scrub: SCROLL_SCRUB.gentle,
  },
  chapterReveal: {
    duration: 0.75,
    yOffset: 24,
    ease: 'power2.out',
  },
  footerSunset: {
    start: 'top 85%',
    end: 'bottom bottom',
    scrub: SCROLL_SCRUB.gentle,
  },
} as const;

export function prefersReducedMotionMedia(): boolean {
  if (typeof window === 'undefined') return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}
