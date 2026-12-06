import type { Transition, Variants } from 'motion/react';

/**
 * ROADSHADOW 2.0 Central Motion Token System
 * Uses compositor-only properties (transform, opacity) & respects prefers-reduced-motion.
 */

export const MOTION_DURATIONS = {
  micro: 0.18,
  buttonHover: 0.2, // 200ms button hover
  cardHover: 0.25, // 250ms card hover
  page: 0.3,
  standard: 0.42,
  reveal: 0.56,
  sceneCrossfade: 0.8, // 800ms smooth scene crossfade
  hero: 0.9,
} as const;

export const AMBIENT_CYCLE_SECONDS = {
  grassMin: 3.2,
  grassMax: 4.8,
  windChime: 6.4,
  particleMin: 6.5,
  particleMax: 11.5,
  cloudDriftSlow: 36,
  cloudDriftMid: 24,
} as const;

export const MOTION_EASINGS = {
  gentleInOut: [0.45, 0, 0.55, 1] as const,
  outCubic: [0.22, 1, 0.36, 1] as const,
  inOutCubic: [0.65, 0, 0.35, 1] as const,
  springGentle: { type: 'spring', stiffness: 260, damping: 28, mass: 0.9 } as const,
};

export const MOTION_STAGGER = {
  cards: 0.06,
  list: 0.04,
  chapters: 0.1,
} as const;

export const TRANSITION_PRESETS: Record<
  'micro' | 'button' | 'card' | 'page' | 'reveal' | 'scene' | 'hero',
  Transition
> = {
  micro: {
    duration: MOTION_DURATIONS.micro,
    ease: MOTION_EASINGS.outCubic,
  },
  button: {
    duration: MOTION_DURATIONS.buttonHover,
    ease: MOTION_EASINGS.gentleInOut,
  },
  card: {
    duration: MOTION_DURATIONS.cardHover,
    ease: MOTION_EASINGS.gentleInOut,
  },
  page: {
    duration: MOTION_DURATIONS.page,
    ease: MOTION_EASINGS.outCubic,
  },
  reveal: {
    duration: MOTION_DURATIONS.reveal,
    ease: MOTION_EASINGS.outCubic,
  },
  scene: {
    duration: MOTION_DURATIONS.sceneCrossfade,
    ease: MOTION_EASINGS.gentleInOut,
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
