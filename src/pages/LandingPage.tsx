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
  X,
} from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import { Button, Navbar } from '../components/ui';
import {
  CinematicHero,
  GlassCard,
  SceneBackground,
  SceneTransition,
} from '../components/scenes';
import { TRANSITION_PRESETS } from '../tokens/motionTokens';
import {
  ensureGsapScrollTrigger,
  prefersReducedMotionMedia,
  SCROLL_TIMELINE_PRESETS,
} from '../tokens/scrollTimelines';
import highwayImg from '../assets/images/india_highway_road.jpg';
import twoWheelersImg from '../assets/images/india_two_wheelers.jpg';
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

  const journeyRef = useRef<HTMLDivElement | null>(null);
  const journeyBackdropRef = useRef<HTMLDivElement | null>(null);
  const explainerRef = useRef<HTMLElement | null>(null);

  const { scrollYProgress: explainerScroll } = useScroll({
    target: explainerRef,
    offset: ['start 0.8', 'end 0.35'],
  });
  const layerSeparation = useTransform(explainerScroll, [0, 1], [0, 18]);

  useEffect(() => {
    if (prefersReducedMotion || prefersReducedMotionMedia()) return;
    if (!journeyRef.current || !journeyBackdropRef.current) return;
    if (window.innerWidth < 768) return;

    const gsap = ensureGsapScrollTrigger();
    const ctx = gsap.context(() => {
      gsap.fromTo(
        journeyBackdropRef.current,
        { scale: 1.07, x: -16 },
        {
          scale: 1.0,
          x: 18,
          ease: 'none',
          scrollTrigger: {
            trigger: journeyRef.current,
            start: SCROLL_TIMELINE_PRESETS.journeySection.start,
            end: SCROLL_TIMELINE_PRESETS.journeySection.end,
            scrub: SCROLL_TIMELINE_PRESETS.journeySection.scrub,
          },
        }
      );
    }, journeyRef);

    return () => ctx.revert();
  }, [prefersReducedMotion]);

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
    <div className="min-h-screen bg-[#F5F8F2] text-[#344B45] flex flex-col">
      {/* A. Bright Translucent Pill-Shaped Navbar */}
      <Navbar
        scrolled={scrolled}
        left={
          <a href="#" className="flex items-center gap-2.5 group rounded-full pr-1">
            <span className="w-8 h-8 rounded-full bg-[#398B78] flex items-center justify-center shadow-xs">
              <Shield className="w-4 h-4 text-[#FFFFFF]" aria-hidden="true" />
            </span>
            <span className="font-semibold tracking-tight text-sm sm:text-base text-[#344B45]">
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
                className="px-3.5 py-1.5 rounded-full text-xs sm:text-[13px] font-medium text-[#52645C] hover:text-[#344B45] hover:bg-[#EDF4EC] transition-colors"
              >
                {item.label}
              </a>
            ))}
          </div>
        }
        right={
          <div className="flex items-center gap-2">
            <div className="hidden sm:flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => navigate('/login')}>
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
              className="lg:hidden w-9 h-9 rounded-full border border-[#DCE5DC] bg-[#FFFFFF] flex items-center justify-center text-[#344B45] shrink-0"
            >
              {mobileMenuOpen ? <X className="w-4 h-4" /> : <Menu className="w-4 h-4" />}
            </button>
          </div>
        }
      />

      {/* Mobile Dropdown Navigation Menu */}
      {mobileMenuOpen && (
        <div className="fixed inset-x-4 top-20 z-50 lg:hidden rounded-[22px] bg-[#FFFFFF] border border-[#DCE5DC] shadow-xl p-4 space-y-2">
          {navItems.map((item) => (
            <a
              key={item.label}
              href={item.href}
              onClick={() => setMobileMenuOpen(false)}
              className="block px-4 py-2.5 rounded-full text-sm font-medium text-[#344B45] hover:bg-[#EDF4EC]"
            >
              {item.label}
            </a>
          ))}
          <div className="pt-2 border-t border-[#DCE5DC] flex gap-2">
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

      {/* B. Sunlit Illustrated Countryside Hero */}
      <CinematicHero
        onExploreDemo={handleExploreRoadshadow}
        onUploadFootage={() => navigate('/login', { state: { from: '/upload' } })}
      />

      {/* B2. Journey Scene — View from Inside the Sunlit Bus Window */}
      <section ref={journeyRef} className="max-w-6xl mx-auto px-5 sm:px-8 pt-10 sm:pt-14 w-full">
        <SceneTransition>
          <SceneBackground
            scene="journey"
            sceneRefs={{ backdrop: journeyBackdropRef }}
            className="rounded-[24px] border border-[#DCE5DC] shadow-[0_14px_34px_-14px_rgba(52,75,69,0.14)] min-h-[360px] sm:min-h-[420px] flex items-center"
          >
            <div className="p-6 sm:p-10 lg:p-12 w-full">
              <GlassCard tone="elevated" padding="lg" className="max-w-xl space-y-4">
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#398B78]">
                  Every Corridor Journey Matters
                </p>
                <h2 className="text-[28px] sm:text-[36px] font-medium tracking-tight text-[#344B45] leading-[1.15]">
                  Peaceful roads begin with early conflict foresight.
                </h2>
                <p className="text-sm sm:text-[15px] text-[#52645C] leading-relaxed">
                  From quiet countryside lanes to busy urban corridors, ROADSHADOW transforms roadside camera streams into measurable Time-to-Collision, Post-Encroachment Time, and engineering actions.
                </p>
                <div className="flex flex-wrap gap-2 pt-1 text-xs">
                  <span className="px-3 py-1 rounded-full bg-[#EDF6F3] border border-[#B9D9CC] text-[#2B6C5D] font-medium">
                    Safe: Smooth Flow
                  </span>
                  <span className="px-3 py-1 rounded-full bg-[#FEF9EC] border border-[#F2DC9F] text-[#7A5810] font-medium">
                    Warning: Early Convergence
                  </span>
                  <span className="px-3 py-1 rounded-full bg-[#FDF0EE] border border-[#ECB8AF] text-[#8D3326] font-medium">
                    High Risk: Tight TTC
                  </span>
                </div>
              </GlassCard>
            </div>
          </SceneBackground>
        </SceneTransition>
      </section>

      {/* C. Five Visual Scroll Storytelling Chapters */}
      <section id="platform" className="max-w-6xl mx-auto px-5 sm:px-8 py-20 sm:py-24 space-y-20 sm:space-y-28">
        <div className="max-w-2xl space-y-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#398B78]">
            Platform Architecture
          </p>
          <h2 className="text-[32px] sm:text-[44px] font-medium tracking-tight text-[#344B45] leading-[1.14]">
            From raw CCTV frames to defensible road-safety interventions.
          </h2>
        </div>

        {STORY_CHAPTERS.map((ch, idx) => {
          const reverse = idx % 2 === 1;
          return (
            <motion.article
              key={ch.headline}
              initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.18 }}
              transition={TRANSITION_PRESETS.reveal}
              className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-14 items-center"
            >
              <div className={`lg:col-span-5 space-y-4 ${reverse ? 'lg:order-2' : ''}`}>
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#398B78]">
                  {ch.eyebrow}
                </p>
                <h3 className="text-[30px] sm:text-[40px] font-medium tracking-tight text-[#344B45] leading-[1.1]">
                  {ch.headline}
                </h3>
                <div className="space-y-1.5 text-[15px] text-[#52645C] leading-relaxed">
                  <p>{ch.line1}</p>
                  <p>{ch.line2}</p>
                </div>
              </div>

              <div className={`lg:col-span-7 ${reverse ? 'lg:order-1' : ''}`}>
                <div className="rounded-[24px] bg-[#FFFFFF] border border-[#DCE5DC] p-3 shadow-[0_10px_28px_-14px_rgba(52,75,69,0.1)]">
                  <div className="relative aspect-[16/10] rounded-[18px] overflow-hidden bg-[#EDF4EC]">
                    <img src={ch.image} alt={ch.alt} loading="lazy" className="w-full h-full object-cover" />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#344B45]/45 via-transparent to-transparent" />
                    <div className="absolute bottom-4 left-4 right-4 flex flex-wrap items-center justify-between gap-2">
                      <span className="px-3 py-1 rounded-full bg-[#FFFFFF]/95 text-[#344B45] border border-[#DCE5DC] text-xs font-medium shadow-xs">
                        {ch.overlayTag}
                      </span>
                      <span className="px-3 py-1 rounded-full bg-[#EDF4EC]/95 border border-[#B9D9CC] text-[#398B78] font-mono text-[11px] font-medium shadow-xs">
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
        className="border-y border-[#DCE5DC] bg-[#EDF4EC] py-20 sm:py-24"
      >
        <div className="max-w-6xl mx-auto px-5 sm:px-8 space-y-12">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
            <div className="max-w-2xl space-y-3">
              <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#398B78]">
                Exploded System Architecture
              </p>
              <h2 className="text-[32px] sm:text-[44px] font-medium tracking-tight text-[#344B45] leading-[1.14]">
                Six synchronized layers turning pixels into insight.
              </h2>
            </div>
            <p className="text-sm text-[#52645C] max-w-sm leading-relaxed">
              Select any layer below to inspect its exact role inside ROADSHADOW&apos;s local YOLOv8, ByteTrack, and TTC/PET pipeline.
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            {/* Light Layered Stack */}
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
                        : { marginBottom: index === activeLayerIdx ? '12px' : undefined, y: layerSeparation }
                    }
                    className={`w-full text-left rounded-[20px] border px-5 py-4 transition-all duration-200 flex items-center justify-between gap-4 cursor-pointer ${
                      isActive
                        ? 'bg-[#FFFFFF] border-[#398B78] ring-2 ring-[#B9D9CC] text-[#344B45] shadow-[0_14px_30px_-12px_rgba(57,139,120,0.2)]'
                        : 'bg-[#FFFFFF]/88 border-[#DCE5DC] text-[#344B45] hover:border-[#B9D9CC] hover:bg-[#FFFFFF]'
                    }`}
                  >
                    <div className="flex items-center gap-4 min-w-0">
                      <span
                        className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${
                          isActive
                            ? 'bg-[#398B78] text-[#FFFFFF]'
                            : 'bg-[#DCEBDD] text-[#344B45]'
                        }`}
                      >
                        <Icon className="w-4 h-4" aria-hidden="true" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-[10px] font-mono font-semibold uppercase tracking-[0.12em] text-[#398B78]">
                          Layer 0{layer.id}
                        </p>
                        <h3 className="text-base font-medium text-[#344B45]">{layer.title}</h3>
                        <p className="text-xs truncate text-[#52645C]">{layer.short}</p>
                      </div>
                    </div>
                    <span
                      className={`hidden sm:inline-block px-3 py-1 rounded-full text-[11px] font-mono shrink-0 ${
                        isActive ? 'bg-[#E9B94D] text-[#263833] font-semibold' : 'bg-[#F5F8F2] text-[#52645C]'
                      }`}
                    >
                      {isActive ? 'Active' : 'Inspect'}
                    </span>
                  </motion.button>
                );
              })}
            </div>

            {/* Active Layer Callout Card */}
            <div className="lg:col-span-5 lg:sticky lg:top-24">
              <div className="rounded-[24px] bg-[#FFFFFF] border border-[#DCE5DC] p-6 sm:p-8 shadow-[0_14px_32px_-12px_rgba(52,75,69,0.1)] space-y-5">
                <div className="flex items-center justify-between">
                  <span className="px-3 py-1 rounded-full bg-[#DCEBDD] text-[#344B45] text-xs font-mono font-medium">
                    Layer 0{activeLayer.id} / 06
                  </span>
                  <span className="w-2.5 h-2.5 rounded-full bg-[#398B78] ring-4 ring-[#B9D9CC]" />
                </div>

                <div className="space-y-2">
                  <h3 className="text-2xl font-medium tracking-tight text-[#344B45]">
                    {activeLayer.title}
                  </h3>
                  <p className="text-sm text-[#52645C] leading-relaxed">{activeLayer.detail}</p>
                </div>

                <div className="p-4 rounded-[16px] bg-[#EDF4EC] border border-[#DCE5DC]">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#398B78]">
                    Verified System Capability
                  </p>
                  <p className="text-xs font-mono text-[#344B45] mt-1">{activeLayer.spec}</p>
                </div>

                <div className="pt-2 border-t border-[#DCE5DC]">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.12em] text-[#52645C] mb-2.5">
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
                            ? 'bg-[#398B78] text-[#FFFFFF] font-semibold'
                            : 'bg-[#F5F8F2] hover:bg-[#DCEBDD] text-[#52645C]'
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

      {/* E. Product Showcase — Two Solution Cards */}
      <section id="solutions" className="max-w-6xl mx-auto px-5 sm:px-8 py-20 sm:py-24 space-y-12">
        <div className="max-w-2xl space-y-3">
          <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#398B78]">
            Platform Modules
          </p>
          <h2 className="text-[32px] sm:text-[44px] font-medium tracking-tight text-[#344B45] leading-[1.14]">
            Two integrated pillars for city traffic teams.
          </h2>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 sm:gap-8">
          <div className="rounded-[24px] bg-[#FFFFFF] border border-[#DCE5DC] p-7 sm:p-8 flex flex-col justify-between space-y-6 shadow-[0_8px_24px_-12px_rgba(52,75,69,0.08)]">
            <div className="space-y-5">
              <div className="aspect-[16/9] rounded-[18px] overflow-hidden border border-[#DCE5DC] relative bg-[#EDF4EC]">
                <img src={highwayImg} alt="Highway traffic computer vision analysis" loading="lazy" className="w-full h-full object-cover" />
                <span className="absolute top-3 left-3 px-3 py-1 rounded-full bg-[#FFFFFF]/95 border border-[#DCE5DC] text-[#398B78] text-[11px] font-mono font-medium">
                  CV ENGINE · YOLOv8 + ByteTrack
                </span>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#398B78]">
                  Module 01
                </p>
                <h3 className="text-2xl font-medium text-[#344B45] mt-1">TRAFFIC INTELLIGENCE</h3>
                <p className="text-sm text-[#52645C] mt-2 leading-relaxed">
                  Local video ingestion, monotonic VFR normalization, multi-class YOLOv8 detection, ByteTrack object persistence, and annotated MP4 rendering.
                </p>
              </div>
              <ul className="space-y-2.5 text-sm text-[#344B45]">
                {[
                  'Supports MP4, MOV, WebM & AVI feeds locally',
                  'Tracks cars, motorcycles, buses, trucks, bicycles & pedestrians',
                  'Annotated video + full timestamped trajectory export',
                ].map((spec) => (
                  <li key={spec} className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-[#398B78] shrink-0 mt-0.5" />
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

          <div className="rounded-[24px] bg-[#FFFFFF] border border-[#DCE5DC] p-7 sm:p-8 flex flex-col justify-between space-y-6 shadow-[0_8px_24px_-12px_rgba(52,75,69,0.08)]">
            <div className="space-y-5">
              <div className="aspect-[16/9] rounded-[18px] overflow-hidden border border-[#DCE5DC] relative bg-[#EDF4EC]">
                <img src={crosswalkImg} alt="Intersection risk mapping and conflict reporting" loading="lazy" className="w-full h-full object-cover" />
                <span className="absolute top-3 left-3 px-3 py-1 rounded-full bg-[#FFFFFF]/95 border border-[#DCE5DC] text-[#398B78] text-[11px] font-mono font-medium">
                  SAFETY ENGINE · TTC / PET / RISK MAP
                </span>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-[0.12em] text-[#398B78]">
                  Module 02
                </p>
                <h3 className="text-2xl font-medium text-[#344B45] mt-1">ROAD SAFETY INSIGHTS</h3>
                <p className="text-sm text-[#52645C] mt-2 leading-relaxed">
                  Conflict interaction detection, 4-point ground homography calibration, spatial geo risk heatmaps, Digital Twin scenario simulations, and PDF reports.
                </p>
              </div>
              <ul className="space-y-2.5 text-sm text-[#344B45]">
                {[
                  'Provisional 0–100 severity scoring separate from crash probability',
                  'Human-in-the-loop analyst validation with evidence screenshots',
                  'SQLite WAL archive + SHA-256 verified backups & PDF safety reports',
                ].map((spec) => (
                  <li key={spec} className="flex items-start gap-2.5">
                    <CheckCircle2 className="w-4 h-4 text-[#398B78] shrink-0 mt-0.5" />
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

      {/* F. Bright Warm Sunset Countryside Closing CTA & Minimal Light Footer */}
      <section id="about" className="relative">
        <SceneBackground scene="footer" className="text-[#344B45]">
          <div className="relative z-10 max-w-5xl mx-auto px-5 sm:px-8 py-20 sm:py-24 text-center space-y-6">
            <span className="inline-flex px-3.5 py-1 rounded-full bg-[#FFFFFF]/90 border border-[#DCE5DC] text-[11px] font-semibold uppercase tracking-[0.14em] text-[#398B78]">
              IIT Bombay I-Hack Final · Local-First Intelligence
            </span>
            <h2 className="text-[36px] sm:text-[52px] font-medium tracking-tight text-[#344B45] leading-[1.08]">
              SEE THE ROAD DIFFERENTLY.
            </h2>
            <p className="text-base sm:text-lg text-[#52645C] font-normal max-w-xl mx-auto leading-relaxed">
              Turn traffic footage into meaningful road safety intelligence.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-3.5 pt-2">
              <Button
                variant="primary"
                size="lg"
                onClick={handleExploreRoadshadow}
                rightIcon={<ArrowRight className="w-4 h-4" />}
              >
                Explore ROADSHADOW
              </Button>
              <Button
                variant="secondary"
                size="lg"
                onClick={() => navigate('/login')}
                className="border-[#B9D9CC]"
              >
                Sign In to Workspace
              </Button>
            </div>
          </div>

          <footer className="relative z-10 border-t border-[#DCE5DC] bg-[#FFFFFF]/90 backdrop-blur-md">
            <div className="max-w-6xl mx-auto px-5 sm:px-8 py-8 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#52645C]">
              <div className="flex items-center gap-2.5">
                <span className="w-7 h-7 rounded-full bg-[#398B78] flex items-center justify-center">
                  <Shield className="w-3.5 h-3.5 text-[#FFFFFF]" aria-hidden="true" />
                </span>
                <span className="font-semibold text-[#344B45]">ROADSHADOW 2.0</span>
                <span>· TEAM ADIT</span>
              </div>
              <div className="flex items-center gap-6">
                <a href="#platform" className="hover:text-[#344B45] transition-colors">Platform</a>
                <a href="#technology" className="hover:text-[#344B45] transition-colors">Technology</a>
                <a href="#solutions" className="hover:text-[#344B45] transition-colors">Solutions</a>
                <button type="button" onClick={() => navigate('/login')} className="hover:text-[#344B45] transition-colors cursor-pointer">
                  Sign In
                </button>
              </div>
              <p className="text-[11px] flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-[#398B78]" />
                <span>Local SQLite WAL · YOLOv8n + ByteTrack</span>
                <Cpu className="w-3.5 h-3.5 text-[#52645C] ml-1" />
              </p>
            </div>
          </footer>
        </SceneBackground>
      </section>
    </div>
  );
}
