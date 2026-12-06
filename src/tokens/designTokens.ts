/**
 * ROADSHADOW 2.0 Central Design Token System
 * Light, Sunlit Nature-Inspired Automotive AI Identity
 */

export const COLORS = {
  background: '#F5F8F2', // Primary background
  secondaryBg: '#EDF4EC', // Secondary background
  softSage: '#DCEBDD', // Soft sage
  mint: '#B9D9CC', // Mint
  primaryTeal: '#398B78', // Primary teal
  heading: '#344B45', // Heading text
  body: '#52645C', // Body text
  accentYellow: '#E9B94D', // Primary accent (yellow/amber CTA)
  accentYellowHover: '#DBA738',
  accentYellowBorder: '#CFA032',
  surfaceWhite: '#FFFFFF', // White cards
  border: '#DCE5DC', // Borders
  dangerCoral: '#D97868', // Danger / high-risk

  // Compatibility aliases mapped cleanly onto the light palette
  forest: '#398B78',
  midGreen: '#398B78',
  lightSage: '#DCEBDD',
  lime: '#E9B94D',
  roadYellow: '#E9B94D',
  roadYellowHover: '#DBA738',
  roadYellowBorder: '#CFA032',
  skyCream: '#F5F8F2',
  skyMist: '#EDF4EC',
  sunsetAmber: '#E9B94D',
  textPrimary: '#344B45',
  textSecondary: '#52645C',
  surfaceMuted: '#EDF4EC',
  darkVideoSurface: '#263833',

  status: {
    critical: '#D97868',
    criticalBg: '#FDF2F0',
    criticalBorder: '#F2CBC4',
    high: '#D97868',
    highBg: '#FDF4F1',
    highBorder: '#F2CFC7',
    medium: '#E9B94D',
    mediumBg: '#FEF9EC',
    mediumBorder: '#F2DC9F',
    low: '#398B78',
    lowBg: '#EDF6F3',
    lowBorder: '#B9D9CC',
    info: '#398B78',
    infoBg: '#EDF4EC',
    infoBorder: '#DCE5DC',
  },
} as const;

export const GLASS = {
  surface: 'rgba(255, 255, 255, 0.86)',
  surfaceElevated: 'rgba(255, 255, 255, 0.94)',
  surfaceMuted: 'rgba(237, 244, 236, 0.85)',
  surfaceForest: 'rgba(255, 255, 255, 0.92)',
  border: 'rgba(220, 229, 220, 0.95)',
  borderDark: 'rgba(185, 217, 204, 0.7)',
  blurPx: 14,
} as const;

export const RISK_SEMANTIC_META = {
  low: {
    label: 'Safe · Low Risk',
    color: '#398B78',
    bg: '#EDF6F3',
    border: '#B9D9CC',
    text: '#2B6C5D',
  },
  moderate: {
    label: 'Warning · Moderate Risk',
    color: '#E9B94D',
    bg: '#FEF9EC',
    border: '#F2DC9F',
    text: '#7A5810',
  },
  high: {
    label: 'High Risk',
    color: '#D97868',
    bg: '#FDF4F1',
    border: '#F2CFC7',
    text: '#9B4132',
  },
  critical: {
    label: 'Critical High Risk',
    color: '#D97868',
    bg: '#FDF0EE',
    border: '#ECB8AF',
    text: '#8D3326',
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
  md: '14px',
  lg: '18px',
  xl: '22px',
  '2xl': '24px',
  pill: '9999px',
} as const;

export const TYPOGRAPHY = {
  fontSans: "'Inter', 'Manrope', system-ui, -apple-system, sans-serif",
  fontDisplay: "'Inter', 'Manrope', system-ui, -apple-system, sans-serif",
  fontMono: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
  sizes: {
    hero: 'clamp(2.75rem, 5.2vw, 4.35rem)',
    section: 'clamp(2.05rem, 3.8vw, 3.1rem)',
    pageHeading: 'clamp(1.625rem, 2.5vw, 2.05rem)',
    cardHeading: 'clamp(1rem, 1.3vw, 1.2rem)',
    body: '0.9375rem',
    bodySm: '0.875rem',
    eyebrow: '0.6875rem',
  },
  weights: {
    light: 300,
    regular: 400,
    medium: 500,
    semibold: 600,
  },
  lineHeights: {
    tight: 1.08,
    snug: 1.22,
    normal: 1.58,
    relaxed: 1.72,
  },
  letterSpacing: {
    hero: '-0.028em',
    heading: '-0.02em',
    eyebrow: '0.12em',
  },
} as const;

export const SHADOWS = {
  subtle: '0 4px 16px -6px rgba(52, 75, 69, 0.08), 0 1px 3px rgba(52, 75, 69, 0.04)',
  glass: '0 10px 28px -10px rgba(52, 75, 69, 0.1), inset 0 1px 0 rgba(255, 255, 255, 0.9)',
  cardHover: '0 14px 30px -10px rgba(57, 139, 120, 0.14), 0 2px 6px rgba(52, 75, 69, 0.05)',
  floatingNav: '0 12px 32px -12px rgba(52, 75, 69, 0.14), 0 2px 8px rgba(52, 75, 69, 0.05)',
  heroCard: '0 16px 36px -14px rgba(52, 75, 69, 0.14)',
} as const;
