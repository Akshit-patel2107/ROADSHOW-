import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion, useReducedMotion, useScroll, useTransform } from 'motion/react';
import {
  Activity,
  ArrowRight,
  Camera,
  CheckCircle2,
  Cpu,
  Eye,
  Film,
  GitBranch,
  Layers,
  MapPin,
  Menu,
  Shield,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import { Button, Navbar } from '../components/ui';
import { TRANSITION_PRESETS } from '../tokens/motionTokens';
import highwayImg from '../assets/images/india_highway_road.jpg';
import twoWheelersImg from '../assets/images/india_two_wheelers.jpg';
import intersectionImg from '../assets/images/india_traffic_intersection.jpg';
import cctvImg from '../assets/images/traffic_cctv_monitoring.jpg';
import crosswalkImg from '../assets/images/india_pedestrian_crossing.jpg';
import intersectionFrameImg from '../assets/images/indian_intersection_frame_1795600447709.jpg';
import highwayMergeImg from '../assets/images/highway_merge_frame_1795600449462.jpg';

const STORY_CHAPTERS = [
  {
    eyebrow: 'Chapter 01 · Trajectory Perception',
    headline: 'EVERY MOVEMENT TELLS A STORY.',
    line1: 'Track vehicles, two-wheelers, buses, and pedestrians smoothly across congested junctions.',
    line2: 'ByteTrack assigns persistent track IDs frame by frame without dropping occlusions.',
    image: intersectionFrameImg,
    alt: 'Urban traffic intersection with multi-class trajectories',
    overlayBadge: 'TRK-001..025 · Monotonic Timeline',
    overlayTag: 'Traffic Movement & Tracking',
  },
  {
    eyebrow: 'Chapter 02 · Object Recognition',
    headline: 'SEE WHAT THE CAMERA SEES.',
    line1: 'Local YOLOv8 inference classifies six urban road-user categories in real pixel coordinates.',
    line2: 'Vulnerable road users receive dedicated detection visibility from standard CCTV feeds.',
    image: twoWheelersImg,
    alt: 'Mixed urban road corridor with two-wheelers and cars',
    overlayBadge: '6 Classes · Person, Moto, Car, Bus, Truck, Bicycle',
    overlayTag: 'Road-User Identification',
  },
  {
    eyebrow: 'Chapter 03 · Interaction Physics',
    headline: 'UNDERSTAND THE INTERACTION.',
    line1: 'Measure closing trajectories, Time-to-Collision, and Post-Encroachment Time continuously.',
    line2: 'Surface near-miss evasive maneuvers and sudden braking before a crash ever occurs.',
    image: highwayMergeImg,
    alt: 'Multi-lane highway merge trajectories showing closing conflict kinematics',
    overlayBadge: 'TTC <= 1.5s · PET <= 1.8s · Crossing Vectors',
    overlayTag: 'Conflict Physics Engine',
  },
  {
    eyebrow: 'Chapter 04 · Spatial Hotspots',
    headline: 'DISCOVER WHERE RISK LIVES.',
    line1: 'Aggregate recurring trajectory conflicts into street-level geographic risk corridors.',
    line2: 'Pinpoint crosswalks, blind merges, and curb bottlenecks across every monitored site.',
    image: crosswalkImg,
    alt: 'Pedestrian crossing spatial risk hotspot monitoring',
    overlayBadge: 'Spatial Cluster Grid · Geo Coordinates',
    overlayTag: 'Corridor Risk Mapping',
  },
  {
    eyebrow: 'Chapter 05 · Engineering Decisions',
    headline: 'TURN INSIGHT INTO ACTION.',
    line1: 'Simulate junction redesigns inside the Digital Twin and prioritize interventions by evidence.',
    line2: 'Export complete AI incident summaries, timelines, and audit-ready PDF reports offline.',
    image: cctvImg,
    alt: 'Road safety engineer reviewing traffic intelligence analytics',
    overlayBadge: 'Digital Twin Lab · 8 Interventions · PDF Export',
    overlayTag: 'Intelligence & Recommendations',
  },
];

const PIPELINE_LAYERS = [
  {
    id: 1,
    title: 'Traffic Camera Input',
    short: 'Standard CCTV, dashcam, or RTSP upload (.mp4, .mov, .webm, .avi)',
    detail: 'Accepts ordinary roadside CCTV and dashcam footage directly into a permanent, integrity-hashed local archive.',
    icon: Camera,
    spec: 'MP4 · MOV · WebM · AVI · 352p–4K',
  },
  {
    id: 2,
    title: 'Video Processing',
    short: 'Monotonic timestamp normalization, FFmpeg decode & evidence frame extraction',
    detail: 'Normalizes variable-framerate streams and builds frame-accurate segments with zero double counting.',
    icon: Film,
    spec: 'OpenCV + FFmpeg · Monotonic VFR Clock',
  },
  {
    id: 3,
    title: 'Object Detection',
    short: 'YOLOv8 local neural detector identifying cars, buses, trucks, bikes & pedestrians',
    detail: 'Runs 100% locally on Python CV worker hardware without paid cloud video storage dependencies.',
    icon: Eye,
    spec: 'YOLOv8n Local Inference · 6 Core Classes',
  },
  {
    id: 4,
    title: 'Vehicle Tracking',
    short: 'ByteTrack multi-object association with smoothed bottom-center ground paths',
    detail: 'Tracks ground-contact trajectories, heading shifts, and pixel or meter-calibrated velocities cleanly.',
    icon: GitBranch,
    spec: 'ByteTrack · Speed Outlier Filter (<= 45 m/s)',
  },
  {
    id: 5,
    title: 'Conflict Analysis',
    short: 'Closing rate, TTC, PET, sharp braking & crossing-angle conflict scoring',
    detail: 'Distinguishes benign parallel flow from genuine closing conflicts and pedestrian-vehicle hazards.',
    icon: Activity,
    spec: 'TTC · PET · Non-Ped-Only Guard · Scale Gate',
  },
  {
    id: 6,
    title: 'Risk Intelligence',
    short: 'Provisional 0–100 severity bands, fingerprints, Digital Twin & PDF audit briefs',
    detail: 'Organizes evidence screenshots, AI video summaries, geo risk maps, and actionable junction engineering.',
    icon: Layers,
    spec: 'SQLite WAL · Evidence Frames · Audit PDF',
  },
];

export function LandingPage() {
  const { enterDemoMode } = useRoadshadow();
  const navigate = useNavigate();
  const prefersReducedMotion = useReducedMotion();

  const [scrolled, setScrolled] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeLayerIdx, setActiveLayerIdx] = useState(2);

  const heroRef = useRef<HTMLElement | null>(null);
  const explainerRef = useRef<HTMLElement | null>(null);

  const { scrollYProgress: heroScroll } = useScroll({
    target: heroRef,
    offset: ['start start', 'end start'],
  });
  const heroScale = useTransform(heroScroll, [0, 1], [1.06, 1.0]);
  const heroY = useTransform(heroScroll, [0, 1], [0, 56]);

  const { scrollYProgress: explainerScroll } = useScroll({
    target: explainerRef,
    offset: ['start 0.8', 'end 0.35'],
  });
  const layerSeparation = useTransform(explainerScroll, [0, 1], [0, 18]);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 36);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const handleExploreRoadshadow = () => {
    enterDemoMode('ADMINISTRATOR');
    navigate('/');
  };

  const navItems = [
    { label: 'Platform', href: '#platform' },
    { label: 'Technology', href: '#technology' },
    { label: 'Features', href: '#solutions' },
    { label: 'Solutions', href: '#solutions' },
    { label: 'About', href: '#about' },
  ];

  const activeLayer = PIPELINE_LAYERS[activeLayerIdx] || PIPELINE_LAYERS[0];

  return (
    <div className="min-h-screen bg-[#F4F7F1] text-[#202822] flex flex-col">
      {/* A. Floating Pill-Shaped Navbar */}
      <Navbar
        scrolled={scrolled}
        left={
          <a href="#" className="flex items-center gap-2.5 group rounded-full pr-1">
            <span className="w-8 h-8 rounded-full bg-[#0F3D2E] flex items-center justify-center shadow-xs">
              <Shield className="w-4 h-4 text-[#B6F03C]" aria-hidden="true" />
            </span>
            <span className="font-medium tracking-tight text-sm sm:text-base text-[#202822]">
              ROADSHADOW
            </span>
          </a>
        }
        center={
          <div className="flex items-center gap-1">
            {navItems.map((item) => (
              <a
                key={item.label}
                href={item.href}
                className="px-3.5 py-1.5 rounded-full text-xs sm:text-[13px] font-medium text-[#727D73] hover:text-[#0F3D2E] hover:bg-[#E4ECE0]/70 transition-colors"
              >
                {item.label}
              </a>
            ))}
          </div>
        }
        right={
          <div className="flex items-center gap-2">
            <div className="hidden sm:flex items-center gap-2">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => navigate('/login')}
              >
                Sign In
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => navigate('/login', { state: { from: '/upload' } })}
              >
                Get Started
              </Button>
            </div>
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              className="lg:hidden w-9 h-9 rounded-full border border-[#DCE5D9] bg-[#FFFFFF] flex items-center justify-center text-[#202822] shrink-0"
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        }
      />

      {/* Mobile Dropdown Navigation Menu */}
      {mobileMenuOpen && (
        <div className="fixed inset-x-4 top-20 z-50 lg:hidden rounded-[24px] bg-[#FFFFFF] border border-[#DCE5D9] shadow-xl p-4 space-y-2">
          {navItems.map((item) => (
            <a
              key={item.label}
              href={item.href}
              onClick={() => setMobileMenuOpen(false)}
              className="block px-4 py-2.5 rounded-full text-sm font-medium text-[#202822] hover:bg-[#E4ECE0]/70"
            >
              {item.label}
            </a>
          ))}
          <div className="pt-2 border-t border-[#DCE5D9] flex gap-2">
            <Button
              variant="secondary"
              size="sm"
              className="flex-1"
              onClick={() => {
                setMobileMenuOpen(false);
                navigate('/login');
              }}
            >
              Sign In
            </Button>
            <Button
              variant="primary"
              size="sm"
              className="flex-1"
              onClick={() => {
                setMobileMenuOpen(false);
                handleExploreRoadshadow();
              }}
            >
              Explore Demo
            </Button>
          </div>
        </div>
      )}

      {/* B. Full-Bleed Urban Indian Road Intersection Hero */}
      <section ref={heroRef} className="relative min-h-[92vh] w-full overflow-hidden bg-[#0F3D2E] flex items-end">
        <motion.div
          style={prefersReducedMotion ? undefined : { scale: heroScale, y: heroY }}
          className="absolute inset-0"
        >
          <img
            src={intersectionImg}
            alt="Elevated urban Indian road intersection under traffic intelligence monitoring"
            className="w-full h-full object-cover"
          />
          {/* Calibrated Deep Forest-Green Contrast Scrim */}
          <div className="absolute inset-0 bg-gradient-to-t from-[#0F3D2E] via-[#0F3D2E]/72 to-[#0F3D2E]/35" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#0F3D2E]/90 via-[#0F3D2E]/50 to-transparent" />
        </motion.div>

        {/* Subtle Telemetry Vector Overlay: Detection Boxes, Paths & Risk Zone */}
        <svg
          aria-hidden="true"
          viewBox="0 0 1200 700"
          className="hidden md:block absolute inset-0 w-full h-full pointer-events-none opacity-80"
        >
          {/* Surveillance grid & FOV */}
          <path d="M 880 70 L 660 390 M 880 70 L 1090 360" stroke="#B6F03C" strokeOpacity="0.24" strokeDasharray="6 6" />
          <circle cx="880" cy="70" r="8" fill="#B6F03C" fillOpacity="0.8" />
          <text x="898" y="74" fill="#E4ECE0" fontSize="11" fontFamily="JetBrains Mono, monospace">
            OPTICAL SENSOR · INTERSECTION CORRIDOR
          </text>

          {/* Subtle curved tracking paths */}
          <path d="M 520 560 Q 700 410 885 365" stroke="#B6F03C" strokeWidth="2" fill="none" className="rs-svg-flow" />
          <path d="M 1030 490 Q 860 440 720 420" stroke="#A9BDA8" strokeWidth="1.75" fill="none" strokeDasharray="6 6" />

          {/* Subtle risk zone contour */}
          <ellipse cx="780" cy="405" rx="92" ry="44" fill="#B6F03C" fillOpacity="0.08" stroke="#B6F03C" strokeOpacity="0.4" strokeDasharray="4 4" />

          {/* Subtle detection boundary overlays */}
          <g transform="translate(650, 392)">
            <rect x="0" y="0" width="96" height="54" rx="8" fill="none" stroke="#B6F03C" strokeWidth="1.5" />
            <text x="0" y="-8" fill="#B6F03C" fontSize="11" fontFamily="JetBrains Mono, monospace">
              TRK-014 car · 91%
            </text>
          </g>
          <g transform="translate(815, 345)">
            <rect x="0" y="0" width="70" height="44" rx="8" fill="none" stroke="#E4ECE0" strokeWidth="1.5" />
            <text x="0" y="-8" fill="#E4ECE0" fontSize="11" fontFamily="JetBrains Mono, monospace">
              TRK-022 moto
            </text>
          </g>
        </svg>

        <div className="relative z-10 w-full max-w-6xl mx-auto px-5 sm:px-8 pt-32 pb-16 sm:pb-24">
          <motion.div
            initial={prefersReducedMotion ? false : { opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={TRANSITION_PRESETS.hero}
            className="max-w-3xl space-y-6"
          >
            <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-[#FFFFFF]/12 border border-[#A9BDA8]/35 text-[11px] font-medium uppercase tracking-[0.12em] text-[#E4ECE0]">
              <Sparkles className="w-3.5 h-3.5 text-[#B6F03C]" />
              <span>ROADSHADOW 2.0 · Team ADIT</span>
            </div>

            <h1 className="text-[46px] sm:text-[64px] lg:text-[72px] font-light tracking-[-0.03em] text-[#FFFFFF] leading-[1.03]">
              SEE THE RISK.
              <br />
              BEFORE THE CRASH.
            </h1>

            <p className="text-base sm:text-xl text-[#E4ECE0]/90 font-light max-w-xl leading-relaxed">
              Turn ordinary traffic camera footage into intelligent road safety insights.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Button
                variant="primary"
                size="lg"
                onClick={handleExploreRoadshadow}
                rightIcon={<ArrowRight className="w-4 h-4" />}
              >
                EXPLORE ROADSHADOW
              </Button>
              <Button
                variant="secondary"
                size="lg"
                onClick={() => navigate('/login', { state: { from: '/upload' } })}
                leftIcon={<Upload className="w-4 h-4 text-[#0F3D2E]" />}
                className="bg-[#FFFFFF]/95"
              >
                Upload Corridor Video
              </Button>
            </div>
          </motion.div>
        </div>
      </section>

      {/* C. Five Visual Scroll Storytelling Chapters */}
      <section id="platform" className="max-w-6xl mx-auto px-5 sm:px-8 py-20 sm:py-28 space-y-24 sm:space-y-32">
        <div className="max-w-2xl space-y-3">
          <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#527B61]">
            Platform Architecture
          </p>
          <h2 className="text-[34px] sm:text-[46px] font-light tracking-tight text-[#202822] leading-[1.12]">
            From raw CCTV frames to defensible road-safety interventions.
          </h2>
        </div>

        {STORY_CHAPTERS.map((ch, idx) => {
          const reverse = idx % 2 === 1;
          return (
            <motion.article
              key={ch.headline}
              initial={prefersReducedMotion ? false : { opacity: 0, y: 24 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.25 }}
              transition={TRANSITION_PRESETS.reveal}
              className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-14 items-center"
            >
              <div className={`lg:col-span-5 space-y-4 ${reverse ? 'lg:order-2' : ''}`}>
                <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#527B61]">
                  {ch.eyebrow}
                </p>
                <h3 className="text-[32px] sm:text-[42px] font-light tracking-tight text-[#202822] leading-[1.08]">
                  {ch.headline}
                </h3>
                <div className="space-y-1.5 text-[15px] text-[#727D73] leading-relaxed">
                  <p>{ch.line1}</p>
                  <p>{ch.line2}</p>
                </div>
              </div>

              <div className={`lg:col-span-7 ${reverse ? 'lg:order-1' : ''}`}>
                <div className="rounded-[28px] bg-[#FFFFFF] border border-[#DCE5D9] p-3 shadow-[0_10px_30px_-14px_rgba(15,61,46,0.1)]">
                  <div className="relative aspect-[16/10] rounded-[22px] overflow-hidden bg-[#E4ECE0]">
                    <img src={ch.image} alt={ch.alt} className="w-full h-full object-cover" />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#0F3D2E]/80 via-transparent to-transparent" />
                    <div className="absolute bottom-4 left-4 right-4 flex flex-wrap items-center justify-between gap-2">
                      <span className="px-3 py-1 rounded-full bg-[#FFFFFF]/92 text-[#0F3D2E] text-xs font-medium">
                        {ch.overlayTag}
                      </span>
                      <span className="px-3 py-1 rounded-full bg-[#0F3D2E]/90 text-[#B6F03C] font-mono text-[11px]">
                        {ch.overlayBadge}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            </motion.article>
          );
        })}
      </section>

      {/* D. Interactive Exploded-View 6-Layer Product Explainer */}
      <section
        id="technology"
        ref={explainerRef}
        className="border-y border-[#DCE5D9] bg-[#E4ECE0]/55 py-20 sm:py-28"
      >
        <div className="max-w-6xl mx-auto px-5 sm:px-8 space-y-12">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div className="max-w-2xl space-y-3">
              <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#527B61]">
                Exploded System Architecture
              </p>
              <h2 className="text-[34px] sm:text-[46px] font-light tracking-tight text-[#202822] leading-[1.12]">
                Six synchronized layers turning pixels into insight.
              </h2>
            </div>
            <p className="text-sm text-[#727D73] max-w-sm leading-relaxed">
              Select any layer below to inspect its exact role inside ROADSHADOW&apos;s local YOLOv8, ByteTrack, and TTC/PET pipeline.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Layered Exploded Stack */}
            <div className="lg:col-span-7 space-y-2.5">
              {PIPELINE_LAYERS.map((layer, index) => {
                const Icon = layer.icon;
                const isActive = index === activeLayerIdx;
                return (
                  <motion.button
                    key={layer.id}
                    type="button"
                    onClick={() => setActiveLayerIdx(index)}
                    style={
                      prefersReducedMotion
                        ? undefined
                        : { marginBottom: index === activeLayerIdx ? '14px' : undefined, y: layerSeparation }
                    }
                    className={`w-full text-left rounded-[22px] border px-5 py-4 transition-all duration-200 flex items-center justify-between gap-4 cursor-pointer ${
                      isActive
                        ? 'bg-[#0F3D2E] border-[#0F3D2E] text-[#FFFFFF] shadow-[0_16px_32px_-12px_rgba(15,61,46,0.3)] scale-[1.01]'
                        : 'bg-[#FFFFFF] border-[#DCE5D9] text-[#202822] hover:border-[#A9BDA8]'
                    }`}
                  >
                    <div className="flex items-center gap-4 min-w-0">
                      <span
                        className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                          isActive
                            ? 'bg-[#B6F03C] text-[#0F3D2E]'
                            : 'bg-[#E4ECE0] text-[#0F3D2E]'
                        }`}
                      >
                        <Icon className="w-4 h-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className={`text-[10px] font-mono uppercase tracking-[0.12em] ${isActive ? 'text-[#B6F03C]' : 'text-[#527B61]'}`}>
                          Layer 0{layer.id}
                        </p>
                        <h3 className={`text-base font-medium ${isActive ? 'text-[#FFFFFF]' : 'text-[#202822]'}`}>
                          {layer.title}
                        </h3>
                        <p className={`text-xs truncate ${isActive ? 'text-[#E4ECE0]/85' : 'text-[#727D73]'}`}>
                          {layer.short}
                        </p>
                      </div>
                    </div>
                    <span className={`hidden sm:inline-block px-3 py-1 rounded-full text-[11px] font-mono shrink-0 ${isActive ? 'bg-[#FFFFFF]/12 text-[#E4ECE0]' : 'bg-[#F4F7F1] text-[#727D73]'}`}>
                      Inspect
                    </span>
                  </motion.button>
                );
              })}
            </div>

            {/* Active Layer Callout & Connected Preview */}
            <div className="lg:col-span-5 lg:sticky lg:top-24">
              <div className="rounded-[28px] bg-[#FFFFFF] border border-[#DCE5D9] p-6 sm:p-8 shadow-[0_14px_32px_-12px_rgba(15,61,46,0.1)] space-y-5">
                <div className="flex items-center justify-between">
                  <span className="px-3 py-1 rounded-full bg-[#E4ECE0] text-[#0F3D2E] text-xs font-mono">
                    Layer 0{activeLayer.id} / 06
                  </span>
                  <span className="w-2.5 h-2.5 rounded-full bg-[#B6F03C] ring-4 ring-[#B6F03C]/25" />
                </div>

                <div className="space-y-2">
                  <h3 className="text-2xl font-normal tracking-tight text-[#202822]">
                    {activeLayer.title}
                  </h3>
                  <p className="text-sm text-[#727D73] leading-relaxed">{activeLayer.detail}</p>
                </div>

                <div className="p-4 rounded-[18px] bg-[#F4F7F1] border border-[#DCE5D9]">
                  <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-[#527B61]">
                    Verified System Capability
                  </p>
                  <p className="text-xs font-mono text-[#202822] mt-1">{activeLayer.spec}</p>
                </div>

                {/* Synchronized Layer Navigation Tabs */}
                <div className="pt-2 border-t border-[#DCE5D9]">
                  <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-[#727D73] mb-2.5">
                    Pipeline Layer Selector
                  </p>
                  <div className="grid grid-cols-6 gap-1.5">
                    {PIPELINE_LAYERS.map((l, idx) => (
                      <button
                        key={l.id}
                        type="button"
                        onClick={() => setActiveLayerIdx(idx)}
                        className={`h-8 rounded-full text-xs font-mono transition-colors cursor-pointer ${
                          idx === activeLayerIdx
                            ? 'bg-[#0F3D2E] text-[#B6F03C]'
                            : 'bg-[#F4F7F1] hover:bg-[#E4ECE0] text-[#727D73]'
                        }`}
                      >
                        0{l.id}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* E. Product Showcase — Two Solution Cards (No Fake Pricing) */}
      <section id="solutions" className="max-w-6xl mx-auto px-5 sm:px-8 py-20 sm:py-28 space-y-12">
        <div className="max-w-2xl space-y-3">
          <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#527B61]">
            Platform Modules
          </p>
          <h2 className="text-[34px] sm:text-[46px] font-light tracking-tight text-[#202822] leading-[1.12]">
            Two integrated pillars for city traffic teams.
          </h2>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 sm:gap-8">
          {/* Card 1: TRAFFIC INTELLIGENCE */}
          <div className="rounded-[28px] bg-[#FFFFFF] border border-[#DCE5D9] p-7 sm:p-8 flex flex-col justify-between space-y-6 shadow-[0_6px_24px_-12px_rgba(15,61,46,0.08)]">
            <div className="space-y-5">
              <div className="aspect-[16/9] rounded-[20px] overflow-hidden border border-[#DCE5D9] relative bg-[#E4ECE0]">
                <img src={highwayImg} alt="Highway traffic computer vision analysis" className="w-full h-full object-cover" />
                <span className="absolute top-3 left-3 px-3 py-1 rounded-full bg-[#0F3D2E]/90 text-[#B6F03C] text-[11px] font-mono">
                  CV ENGINE · YOLOv8 + ByteTrack
                </span>
              </div>
              <div>
                <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#527B61]">
                  Module 01
                </p>
                <h3 className="text-2xl font-normal text-[#202822] mt-1">TRAFFIC INTELLIGENCE</h3>
                <p className="text-sm text-[#727D73] mt-2 leading-relaxed">
                  Local video ingestion, monotonic VFR normalization, multi-class YOLOv8 detection, ByteTrack object persistence, and annotated MP4 rendering.
                </p>
              </div>
              <ul className="space-y-2.5 text-sm text-[#202822]">
                {[
                  'Supports MP4, MOV, WebM & AVI feeds locally',
                  'Tracks cars, motorcycles, buses, trucks, bicycles & pedestrians',
                  'Annotated video + full timestamped trajectory export',
                ].map((spec) => (
                  <li key={spec} className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-[#527B61] shrink-0 mt-0.5" />
                    <span>{spec}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="pt-2">
              <Button variant="forest" onClick={() => navigate('/login', { state: { from: '/upload' } })} rightIcon={<ArrowRight className="w-4 h-4" />}>
                Open Video Analysis
              </Button>
            </div>
          </div>

          {/* Card 2: ROAD SAFETY INSIGHTS */}
          <div className="rounded-[28px] bg-[#FFFFFF] border border-[#DCE5D9] p-7 sm:p-8 flex flex-col justify-between space-y-6 shadow-[0_6px_24px_-12px_rgba(15,61,46,0.08)]">
            <div className="space-y-5">
              <div className="aspect-[16/9] rounded-[20px] overflow-hidden border border-[#DCE5D9] relative bg-[#E4ECE0]">
                <img src={crosswalkImg} alt="Intersection risk mapping and conflict reporting" className="w-full h-full object-cover" />
                <span className="absolute top-3 left-3 px-3 py-1 rounded-full bg-[#0F3D2E]/90 text-[#E4ECE0] text-[11px] font-mono">
                  SAFETY ENGINE · TTC / PET / RISK MAP
                </span>
              </div>
              <div>
                <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#527B61]">
                  Module 02
                </p>
                <h3 className="text-2xl font-normal text-[#202822] mt-1">ROAD SAFETY INSIGHTS</h3>
                <p className="text-sm text-[#727D73] mt-2 leading-relaxed">
                  Conflict interaction detection, 4-point ground homography calibration, spatial geo risk heatmaps, Digital Twin scenario simulations, and PDF reports.
                </p>
              </div>
              <ul className="space-y-2.5 text-sm text-[#202822]">
                {[
                  'Provisional 0–100 severity scoring separate from crash probability',
                  'Human-in-the-loop analyst validation with evidence screenshots',
                  'SQLite WAL archive + SHA-256 verified backups & PDF safety reports',
                ].map((spec) => (
                  <li key={spec} className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-[#527B61] shrink-0 mt-0.5" />
                    <span>{spec}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="pt-2">
              <Button variant="forest" onClick={handleExploreRoadshadow} rightIcon={<ArrowRight className="w-4 h-4" />}>
                Launch Safety Workspace
              </Button>
            </div>
          </div>
        </div>
      </section>

      {/* F. Full-Width Deep Forest-Green Closing CTA Band */}
      <section id="about" className="relative overflow-hidden bg-[#0F3D2E] text-[#FFFFFF]">
        {/* Subtle Intersection Line-Art SVG Background */}
        <svg
          aria-hidden="true"
          viewBox="0 0 1440 420"
          className="absolute inset-0 w-full h-full opacity-15 pointer-events-none"
        >
          <path d="M 0 210 L 1440 210 M 720 0 L 720 420" stroke="#A9BDA8" strokeWidth="2" />
          <path d="M 520 0 C 520 140, 620 180, 720 210 C 820 240, 920 280, 920 420" stroke="#B6F03C" strokeWidth="1.5" fill="none" strokeDasharray="8 8" />
          <circle cx="720" cy="210" r="110" stroke="#A9BDA8" strokeWidth="1.2" fill="none" />
          <circle cx="720" cy="210" r="190" stroke="#527B61" strokeWidth="1" fill="none" />
        </svg>

        <div className="relative z-10 max-w-5xl mx-auto px-5 sm:px-8 py-20 sm:py-28 text-center space-y-6">
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-[#B6F03C]">
            IIT Bombay I-Hack Final · Local-First Intelligence
          </p>
          <h2 className="text-[36px] sm:text-[54px] font-light tracking-tight text-[#FFFFFF] leading-[1.08]">
            SEE THE ROAD DIFFERENTLY.
          </h2>
          <p className="text-base sm:text-lg text-[#E4ECE0]/90 font-light max-w-xl mx-auto leading-relaxed">
            Turn traffic footage into meaningful road safety intelligence.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            <Button
              variant="primary"
              size="lg"
              onClick={handleExploreRoadshadow}
              rightIcon={<ArrowRight className="w-4 h-4" />}
            >
              EXPLORE ROADSHADOW
            </Button>
            <Button
              variant="secondary"
              size="lg"
              onClick={() => navigate('/login')}
              className="bg-transparent text-[#FFFFFF] border-[#A9BDA8]/50 hover:bg-[#FFFFFF]/10"
            >
              Sign In to Workspace
            </Button>
          </div>
        </div>

        {/* Premium Minimal Editorial Footer */}
        <footer className="relative z-10 border-t border-[#527B61]/35">
          <div className="max-w-6xl mx-auto px-5 sm:px-8 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#A9BDA8]">
            <div className="flex items-center gap-2.5">
              <span className="w-7 h-7 rounded-full bg-[#B6F03C] flex items-center justify-center">
                <Shield className="w-3.5 h-3.5 text-[#0F3D2E]" aria-hidden="true" />
              </span>
              <span className="font-medium text-[#FFFFFF]">ROADSHADOW 2.0</span>
              <span>· TEAM ADIT</span>
            </div>
            <div className="flex items-center gap-6">
              <a href="#platform" className="hover:text-[#FFFFFF] transition-colors">Platform</a>
              <a href="#technology" className="hover:text-[#FFFFFF] transition-colors">Technology</a>
              <a href="#solutions" className="hover:text-[#FFFFFF] transition-colors">Solutions</a>
              <button type="button" onClick={() => navigate('/login')} className="hover:text-[#FFFFFF] transition-colors cursor-pointer">
                Sign In
              </button>
            </div>
            <p className="text-[11px] flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-[#B6F03C]" />
              <span>Local SQLite WAL · YOLOv8n + ByteTrack</span>
              <Cpu className="w-3.5 h-3.5 text-[#A9BDA8] ml-1" />
            </p>
          </div>
        </footer>
      </section>
    </div>
  );
}
