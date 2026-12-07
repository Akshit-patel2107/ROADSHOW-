import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

let registered = false;

export function getIllustratedGsap(): typeof gsap {
  if (typeof window !== 'undefined' && !registered) {
    gsap.registerPlugin(ScrollTrigger);
    registered = true;
  }
  return gsap;
}

export const MULTI_NATURE_PALETTE = {
  skyBlue: '#9DBDDD',
  deepBlue: '#648EBA',
  forestSage: '#789B83',
  leafGreen: '#A6BE91',
  sunshineGold: '#E8B978',
  warmAmber: '#D99A55',
  terracotta: '#C68E72',
  oceanTeal: '#7FAEAA',
  sandBeige: '#E5D4B9',
  warmCream: '#F1E9DC',
  slateNavy: '#263B52',
} as const;

export const ILLUSTRATED_FONTS = {
  heading: "'Plus Jakarta Sans', 'Manrope', 'Inter', system-ui, sans-serif",
  body: "'Inter', 'Manrope', system-ui, -apple-system, sans-serif",
  mono: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
} as const;

export const ROAD_CAPABILITIES = [
  {
    id: 'video-intelligence',
    number: '01',
    title: 'Video Intelligence',
    description:
      'Analyse recorded traffic footage frame by frame across cars, buses, motorcycles, trucks, bicycles, and pedestrians.',
    badgeColor: '#9DBDDD',
    accent: '#648EBA',
  },
  {
    id: 'incident-detection',
    number: '02',
    title: 'Incident Detection',
    description:
      'Spot potential collisions, crossing conflicts, sudden braking, pedestrian near-misses, and wrong-direction movement.',
    badgeColor: '#E5D4B9',
    accent: '#C68E72',
  },
  {
    id: 'smart-monitoring',
    number: '03',
    title: 'Smart Monitoring',
    description:
      'Organize cameras, calibrated corridors, spatial risk hotspots, and live workstation health checks from one hub.',
    badgeColor: '#7FAEAA',
    accent: '#263B52',
  },
  {
    id: 'actionable-insights',
    number: '04',
    title: 'Actionable Insights',
    description:
      'Transform lengthy recordings into structured timelines, AI event narratives, and exportable safety briefings.',
    badgeColor: '#E8B978',
    accent: '#D99A55',
  },
] as const;

export const VECTOR_WORKFLOW_STEPS = [
  {
    id: 'upload',
    step: '01',
    title: 'UPLOAD',
    subtitle: 'Ingest footage',
    detail: 'Select or drag MP4, MOV, AVI, or WebM corridor video into local storage.',
    bg: '#9DBDDD',
    stroke: '#263B52',
  },
  {
    id: 'analyse',
    step: '02',
    title: 'ANALYSE',
    subtitle: 'Track paths',
    detail: 'YOLOv8 + ByteTrack follow road users continuously across sampled frames.',
    bg: '#7FAEAA',
    stroke: '#263B52',
  },
  {
    id: 'detect',
    step: '03',
    title: 'DETECT',
    subtitle: 'Measure risk',
    detail: 'Compute TTC/PET conflict kinematics and classify near-miss intervals.',
    bg: '#E8B978',
    stroke: '#263B52',
  },
  {
    id: 'understand',
    step: '04',
    title: 'UNDERSTAND',
    subtitle: 'Read summaries',
    detail: 'Review chronological timelines and AI-generated corridor observations.',
    bg: '#C68E72',
    stroke: '#FFFFFF',
  },
  {
    id: 'review',
    step: '05',
    title: 'REVIEW',
    subtitle: 'Archive & act',
    detail: 'Revisit annotated replays and export safety briefs via Video History.',
    bg: '#789B83',
    stroke: '#FFFFFF',
  },
] as const;
