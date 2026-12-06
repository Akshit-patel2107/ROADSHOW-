/**
 * ROADSHADOW 2.0 Central Design Token System
 * Editorial Sage & Deep Forest Green SaaS Visual Identity
 */

export const COLORS = {
  background: '#F4F7F1',
  forest: '#0F3D2E',
  midGreen: '#527B61',
  softSage: '#A9BDA8',
  lightSage: '#E4ECE0',
  lime: '#B6F03C', // Reserved strictly for primary CTAs & primary actions
  textPrimary: '#202822',
  textSecondary: '#727D73',
  border: '#DCE5D9',
  surfaceWhite: '#FFFFFF',
  surfaceMuted: '#EDF2EA',
  darkVideoSurface: '#0B1712',
  status: {
    critical: '#D64545',
    criticalBg: '#FDF0F0',
    criticalBorder: '#F3C4C4',
    high: '#D96B27',
    highBg: '#FDF3EC',
    highBorder: '#F3D2BA',
    medium: '#C68A12',
    mediumBg: '#FCF7E8',
    mediumBorder: '#EDD89E',
    low: '#237A4B',
    lowBg: '#ECF6EF',
    lowBorder: '#BEDCC8',
    info: '#527B61',
    infoBg: '#E4ECE0',
    infoBorder: '#C6D6C0',
  },
} as const;

export const SPACING = {
  1: '4px',
  2: '8px',
  3: '12px',
  4: '16px',
  6: '24px',
  8: '32px',
  12: '48px',
  16: '64px',
  24: '96px',
} as const;

export const RADIUS = {
  sm: '10px',
  md: '16px',
  lg: '20px',
  xl: '24px',
  '2xl': '28px',
  pill: '9999px',
} as const;

export const TYPOGRAPHY = {
  fontSans: "'Inter', 'Geist', system-ui, -apple-system, sans-serif",
  fontDisplay: "'Inter', 'Geist', system-ui, -apple-system, sans-serif",
  fontMono: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
  sizes: {
    hero: 'clamp(2.75rem, 5.5vw, 4.5rem)', // 44–72px responsive
    section: 'clamp(2.125rem, 4vw, 3.25rem)', // 34–52px
    pageHeading: 'clamp(1.625rem, 2.5vw, 2.125rem)', // 26–34px
    cardHeading: 'clamp(1rem, 1.3vw, 1.25rem)', // 16–20px
    body: '0.9375rem', // 15px
    bodySm: '0.875rem', // 14px
    eyebrow: '0.6875rem', // 11px
  },
  weights: {
    light: 300,
    regular: 400,
    medium: 500,
    semibold: 600,
  },
  lineHeights: {
    tight: 1.06,
    snug: 1.2,
    normal: 1.55,
    relaxed: 1.7,
  },
  letterSpacing: {
    hero: '-0.03em',
    heading: '-0.02em',
    eyebrow: '0.12em',
  },
} as const;

export const SHADOWS = {
  subtle: '0 2px 10px -2px rgba(15, 61, 46, 0.04), 0 1px 3px rgba(32, 40, 34, 0.03)',
  cardHover: '0 12px 28px -8px rgba(15, 61, 46, 0.09), 0 2px 6px rgba(32, 40, 34, 0.04)',
  floatingNav: '0 14px 36px -12px rgba(15, 61, 46, 0.16), 0 2px 8px rgba(32, 40, 34, 0.06)',
  heroCard: '0 20px 44px -16px rgba(15, 61, 46, 0.28)',
} as const;
