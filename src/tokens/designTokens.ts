/**
 * ROADSHOW 2.0 Central Multi-Colour Nature Design Token System
 * Harmonized Slate Navy, Sky Blue, Forest Sage, Warm Sand, Ocean Teal & Sunshine Gold
 */

export const COLORS = {
  background: '#F1E9DC', // Warm Cream primary canvas
  secondaryBg: '#E5D4B9', // Sand Beige secondary surface
  softSage: '#C7D7C1',
  mint: '#A6BE91', // Leaf Green
  primaryTeal: '#7FAEAA', // Ocean Teal
  forestSage: '#789B83', // Forest Sage
  skyBlue: '#9DBDDD', // Sky Blue
  deepBlue: '#648EBA', // Deep Blue
  sunshineGold: '#E8B978', // Sunshine Gold
  warmAmber: '#D99A55', // Warm Amber
  terracotta: '#C68E72', // Terracotta
  slateNavy: '#263B52', // Slate Navy headings & key anchors
  heading: '#263B52',
  body: '#43586D',
  accentYellow: '#E8B978',
  accentYellowHover: '#D99A55',
  accentYellowBorder: '#C88943',
  surfaceWhite: '#FFFFFF',
  border: '#D6CBB8',
  dangerCoral: '#C66A58',

  // Compatibility aliases preserving existing component imports
  forest: '#789B83',
  midGreen: '#648EBA',
  lightSage: '#E5D4B9',
  lime: '#E8B978',
  roadYellow: '#E8B978',
  roadYellowHover: '#D99A55',
  roadYellowBorder: '#C88943',
  skyCream: '#F1E9DC',
  skyMist: '#9DBDDD',
  sunsetAmber: '#D99A55',
  textPrimary: '#263B52',
  textSecondary: '#43586D',
  surfaceMuted: '#E5D4B9',
  darkVideoSurface: '#263B52',

  status: {
    critical: '#C66A58',
    criticalBg: '#FCEEEA',
    criticalBorder: '#E5B7AB',
    high: '#C68E72',
    highBg: '#FAF0EB',
    highBorder: '#E3C0AF',
    medium: '#D99A55',
    mediumBg: '#FCF4E6',
    mediumBorder: '#EAD0A6',
    low: '#789B83',
    lowBg: '#EDF4EE',
    lowBorder: '#BDD2C2',
    info: '#648EBA',
    infoBg: '#EBF2F8',
    infoBorder: '#B9CEE3',
  },
} as const;

export const GLASS = {
  surface: 'rgba(255, 255, 255, 0.88)',
  surfaceElevated: 'rgba(255, 255, 255, 0.95)',
  surfaceMuted: 'rgba(241, 233, 220, 0.88)',
  surfaceForest: 'rgba(229, 212, 185, 0.9)',
  border: 'rgba(214, 203, 184, 0.95)',
  borderDark: 'rgba(157, 189, 221, 0.65)',
  blurPx: 14,
} as const;

export const RISK_SEMANTIC_META = {
  low: {
    label: 'Safe · Low Risk',
    color: '#789B83',
    bg: '#EDF4EE',
    border: '#BDD2C2',
    text: '#2F553C',
  },
  moderate: {
    label: 'Warning · Moderate Risk',
    color: '#D99A55',
    bg: '#FCF4E6',
    border: '#EAD0A6',
    text: '#82521D',
  },
  high: {
    label: 'High Risk',
    color: '#C68E72',
    bg: '#FAF0EB',
    border: '#E3C0AF',
    text: '#82462D',
  },
  critical: {
    label: 'Critical High Risk',
    color: '#C66A58',
    bg: '#FCEEEA',
    border: '#E5B7AB',
    text: '#853123',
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
  fontDisplay: "'Plus Jakarta Sans', 'Manrope', 'Inter', system-ui, sans-serif",
  fontMono: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
} as const;

export const CHART_THEME = {
  gridStroke: '#D6CBB8',
  axisTick: '#43586D',
  tooltipBg: '#FFFFFF',
  tooltipBorder: '#B9CEE3',
  tooltipText: '#263B52',
  seriesPrimary: '#648EBA', // Deep Blue
  seriesSecondary: '#7FAEAA', // Ocean Teal
  seriesAmber: '#D99A55', // Warm Amber
  seriesSage: '#789B83', // Forest Sage
  seriesTerracotta: '#C68E72', // Terracotta
} as const;
