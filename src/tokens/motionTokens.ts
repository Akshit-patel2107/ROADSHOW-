import type { Transition, Variants } from 'motion/react';

/**
 * ROADSHADOW 2.0 Central Motion Token System
 * Uses compositor-only properties (transform, opacity) & respects prefers-reduced-motion.
 */

export const MOTION_DURATIONS = {
  micro: 0.18, // 180ms small UI feedback
  page: 0.3, // 300ms route transition
  standard: 0.42, // cards & panels
  reveal: 0.56, // scroll storytelling reveals
  hero: 0.9, // cinematic entrance / parallax settle
} as const;

export const MOTION_EASINGS = {
  outCubic: [0.22, 1, 0.36, 1] as const,
  inOutCubic: [0.65, 0, 0.35, 1] as const,
  springGentle: { type: 'spring', stiffness: 260, damping: 28, mass: 0.9 } as const,
};

export const MOTION_STAGGER = {
  cards: 0.06, // ~60ms stagger between dashboard stat cards
  list: 0.04,
  chapters: 0.1,
} as const;

export const TRANSITION_PRESETS: Record<'micro' | 'page' | 'reveal' | 'hero', Transition> = {
  micro: {
    duration: MOTION_DURATIONS.micro,
    ease: MOTION_EASINGS.outCubic,
  },
  page: {
    duration: MOTION_DURATIONS.page,
    ease: MOTION_EASINGS.outCubic,
  },
  reveal: {
    duration: MOTION_DURATIONS.reveal,
    ease: MOTION_EASINGS.outCubic,
  },
  hero: {
    duration: MOTION_DURATIONS.hero,
    ease: MOTION_EASINGS.outCubic,
  },
};

export const PAGE_TRANSITION_VARIANTS: Variants = {
  initial: { opacity: 0, y: 12 },
  animate: {
    opacity: 1,
    y: 0,
    transition: TRANSITION_PRESETS.page,
  },
  exit: {
    opacity: 0,
    y: -6,
    transition: { duration: 0.16, ease: MOTION_EASINGS.outCubic },
  },
};

export const STAGGER_CONTAINER_VARIANTS: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: MOTION_STAGGER.cards,
    },
  },
};

export const STAGGER_ITEM_VARIANTS: Variants = {
  hidden: { opacity: 0, y: 12 },
  visible: {
    opacity: 1,
    y: 0,
    transition: {
      duration: MOTION_DURATIONS.standard,
      ease: MOTION_EASINGS.outCubic,
    },
  },
};

export const REDUCED_MOTION_CONFIG = {
  reducedMotion: 'user' as const,
};
