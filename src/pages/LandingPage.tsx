import { useNavigate } from 'react-router-dom';
import {
  Activity,
  ArrowRight,
  Camera,
  CheckCircle2,
  FileText,
  Fingerprint,
  FlaskConical,
  Layers,
  PlaySquare,
  Shield,
  Sparkles,
  Upload,
  Video,
} from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import highwayImg from '../assets/images/india_highway_road.jpg';
import twoWheelersImg from '../assets/images/india_two_wheelers.jpg';
import intersectionImg from '../assets/images/india_traffic_intersection.jpg';
import cctvImg from '../assets/images/traffic_cctv_monitoring.jpg';
import crosswalkImg from '../assets/images/india_pedestrian_crossing.jpg';

export function LandingPage() {
  const { enterDemoMode } = useRoadshadow();
  const navigate = useNavigate();

  const handleAnalyseVideo = () => {
    navigate('/login', { state: { from: '/upload' } });
  };

  const handleExploreIntelligence = () => {
    enterDemoMode('ADMINISTRATOR');
    navigate('/');
  };

  return (
    <div className="min-h-screen bg-[#F4F7FA] text-[#25364A] flex flex-col">
      {/* Top Enterprise Header */}
      <header className="sticky top-0 z-30 bg-[#FFFFFF]/95 backdrop-blur border-b border-[#D5DEE7]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-lg bg-[#F28C38] flex items-center justify-center shadow-xs">
              <Shield className="w-5 h-5 text-white" aria-hidden="true" />
            </span>
            <div>
              <span className="font-bold tracking-tight text-base text-[#25364A] block leading-none">
                ROADSHADOW 2.0
              </span>
              <span className="text-[10px] font-mono font-semibold text-[#16A6B6] uppercase tracking-wider">
                Predictive Road Safety Intelligence
              </span>
            </div>
          </div>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#5E7185]">
            <a href="#how-it-works" className="hover:text-[#25364A] transition-colors">
              How It Works
            </a>
            <a href="#capabilities" className="hover:text-[#25364A] transition-colors">
              Capabilities
            </a>
            <a href="#indian-roads" className="hover:text-[#25364A] transition-colors">
              Field Context
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={() => navigate('/login')}
              className="px-3.5 py-2 text-xs sm:text-sm font-semibold text-[#25364A] bg-[#E9EEF3] hover:bg-[#DCE4EC] border border-[#D5DEE7] rounded-lg transition-colors"
            >
              Sign In
            </button>
            <button
              type="button"
              onClick={handleExploreIntelligence}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-[#F28C38] hover:bg-[#D97322] rounded-lg shadow-xs transition-colors"
            >
              <PlaySquare className="w-4 h-4" />
              <span>Explore Demo</span>
            </button>
          </div>
        </div>
      </header>

      {/* Hero Section */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-10 pb-14 lg:pt-16 lg:pb-20">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 items-center">
          <div className="lg:col-span-6 space-y-6">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#FFFFFF] border border-[#D5DEE7] text-xs font-semibold text-[#16A6B6] shadow-2xs">
              <Sparkles className="w-3.5 h-3.5 text-[#F28C38]" />
              <span>TEAM ADIT · IIT Bombay I-Hack Ideathon Final</span>
            </div>

            <h1 className="text-4xl sm:text-5xl font-extrabold tracking-tight text-[#25364A] leading-[1.12] text-balance">
              See Risk Before It Becomes an Accident.
            </h1>

            <p className="text-base sm:text-lg text-[#5E7185] leading-relaxed max-w-xl">
              ROADSHADOW turns ordinary roadside CCTV footage into YOLOv8 + ByteTrack trajectories, TTC and PET conflict metrics, spatial danger heatmaps, and scenario-tested junction improvements.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={handleAnalyseVideo}
                className="inline-flex items-center gap-2 px-5 py-3 bg-[#F28C38] hover:bg-[#D97322] text-white text-sm font-semibold rounded-xl shadow-sm transition-colors"
              >
                <Upload className="w-4 h-4" />
                <span>Analyse a Video</span>
                <ArrowRight className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={handleExploreIntelligence}
                className="inline-flex items-center gap-2 px-5 py-3 bg-[#FFFFFF] hover:bg-[#E9EEF3] border border-[#D5DEE7] text-[#25364A] text-sm font-semibold rounded-xl transition-colors"
              >
                <Activity className="w-4 h-4 text-[#16A6B6]" />
                <span>Explore Intelligence</span>
              </button>
            </div>

            <div className="pt-4 grid grid-cols-3 gap-4 border-t border-[#D5DEE7] text-xs">
              <div>
                <p className="font-bold text-[#25364A]">YOLOv8 + ByteTrack</p>
                <p className="text-[#5E7185] mt-0.5">6 road-user classes with persistent IDs</p>
              </div>
              <div>
                <p className="font-bold text-[#25364A]">TTC &amp; PET Physics</p>
                <p className="text-[#5E7185] mt-0.5">Uncalibrated px or calibrated meters</p>
              </div>
              <div>
                <p className="font-bold text-[#25364A]">Digital Twin Lab</p>
                <p className="text-[#5E7185] mt-0.5">8 testable junction engineering changes</p>
              </div>
            </div>
          </div>

          {/* Real Photography Hero Visual */}
          <div className="lg:col-span-6">
            <div className="rounded-2xl overflow-hidden bg-[#FFFFFF] border border-[#D5DEE7] shadow-md p-2.5">
              <div className="relative aspect-[16/10] rounded-xl overflow-hidden bg-[#E9EEF3]">
                <img
                  src={highwayImg}
                  alt="Elevated multi-lane Western Express Highway traffic corridor in Mumbai, India"
                  className="w-full h-full object-cover"
                />
                <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-900/85 via-slate-900/40 to-transparent p-4 flex items-end justify-between gap-4">
                  <div>
                    <p className="text-xs font-mono text-[#16A6B6] uppercase tracking-wider font-semibold">
                      Corridor Surveillance Input
                    </p>
                    <p className="text-sm font-semibold text-white">
                      Western Express Highway Corridor · Multi-Lane Traffic Monitoring
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded-md bg-white/95 text-[#25364A] text-[11px] font-mono font-semibold shrink-0">
                    Mode A / Mode B Ready
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Real-World Indian Road Photography Section */}
      <section id="indian-roads" className="bg-[#FFFFFF] border-y border-[#D5DEE7] py-14">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <p className="text-xs font-mono font-semibold uppercase tracking-wider text-[#16A6B6]">
                Authentic Field Context
              </p>
              <h2 className="text-2xl sm:text-3xl font-bold text-[#25364A] mt-1">
                Built for Complex Mixed Traffic Environments
              </h2>
            </div>
            <p className="text-sm text-[#5E7185] max-w-md">
              Designed around real urban arterial challenges: two-wheelers filtering near heavy vehicles, pedestrian crosswalks, and pole-mounted CCTV.
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {[
              {
                img: twoWheelersImg,
                alt: 'Mixed urban traffic with motorcycles, scooters, cars, and heavy mixer truck on Pune roads, India',
                tag: 'Mixed Fleet',
                title: 'Two-Wheelers & Heavy Vehicles',
                desc: 'Tracks motorcycles, bicycles, buses, and trucks sharing narrow urban lanes.',
              },
              {
                img: intersectionImg,
                alt: 'Wide multi-lane urban road corridor on MG Road Bengaluru, India',
                tag: 'Junction Geometry',
                title: 'Signalized Corridors',
                desc: 'Maps ground-plane homography across wide intersections when reference points are marked.',
              },
              {
                img: crosswalkImg,
                alt: 'Marked pedestrian crosswalk spanning an urban street intersection',
                tag: 'Vulnerable Users',
                title: 'Pedestrian Crossings',
                desc: 'Flags close pedestrian-vehicle convergence and computes Post-Encroachment Time.',
              },
              {
                img: cctvImg,
                alt: 'Pole-mounted road surveillance CCTV cameras overlooking an urban traffic circle',
                tag: 'Existing Infra',
                title: 'Standard CCTV Inputs',
                desc: 'Processes recorded MP4, MOV, WebM, and AVI clips without proprietary LiDAR hardware.',
              },
            ].map((card) => (
              <div
                key={card.title}
                className="group rounded-xl bg-[#F4F7FA] border border-[#D5DEE7] overflow-hidden hover:border-[#F28C38] hover:shadow-sm transition-all"
              >
                <div className="aspect-[16/10] overflow-hidden bg-[#E9EEF3]">
                  <img
                    src={card.img}
                    alt={card.alt}
                    loading="lazy"
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                  />
                </div>
                <div className="p-4 space-y-1.5">
                  <span className="text-[10px] font-mono font-semibold uppercase tracking-wider text-[#16A6B6]">
                    {card.tag}
                  </span>
                  <h3 className="text-sm font-bold text-[#25364A]">{card.title}</h3>
                  <p className="text-xs text-[#5E7185] leading-relaxed">{card.desc}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* How ROADSHADOW Works */}
      <section id="how-it-works" className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-14 space-y-8">
        <div className="max-w-2xl">
          <p className="text-xs font-mono font-semibold uppercase tracking-wider text-[#F28C38]">
            End-to-End Pipeline
          </p>
          <h2 className="text-2xl sm:text-3xl font-bold text-[#25364A] mt-1">
            From Raw Footage to Engineering Evidence
          </h2>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-5">
          {[
            {
              step: '01',
              icon: Upload,
              title: 'Upload & Calibrate',
              desc: 'Ingest MP4/MOV/WebM/AVI clips and optionally place 4+ ground-plane homography points.',
            },
            {
              step: '02',
              icon: Video,
              title: 'Detect & Track',
              desc: 'YOLOv8 + ByteTrack extract persistent track IDs, velocities, and smoothed trajectories.',
            },
            {
              step: '03',
              icon: Fingerprint,
              title: 'Measure Conflicts',
              desc: 'Compute valid TTC, PET, clearance separation, convergence angle, and recurring hotspots.',
            },
            {
              step: '04',
              icon: FlaskConical,
              title: 'Simulate & Prioritize',
              desc: 'Test 8 junction interventions in the Digital Twin and export 15-section audit reports.',
            },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.step}
                className="bg-[#FFFFFF] border border-[#D5DEE7] rounded-xl p-5 shadow-2xs space-y-3"
              >
                <div className="flex items-center justify-between">
                  <span className="w-9 h-9 rounded-lg bg-[#E9EEF3] flex items-center justify-center text-[#F28C38]">
                    <Icon className="w-4 h-4" />
                  </span>
                  <span className="font-mono text-xs font-bold text-[#5E7185]">{item.step}</span>
                </div>
                <h3 className="text-base font-bold text-[#25364A]">{item.title}</h3>
                <p className="text-xs text-[#5E7185] leading-relaxed">{item.desc}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Capabilities Preview Grid */}
      <section id="capabilities" className="bg-[#E9EEF3]/60 border-t border-[#D5DEE7] py-14">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-8">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <p className="text-xs font-mono font-semibold uppercase tracking-wider text-[#16A6B6]">
                Decision Intelligence Workspace
              </p>
              <h2 className="text-2xl sm:text-3xl font-bold text-[#25364A] mt-1">
                Everything Needed to Audit &amp; Redesign a Junction
              </h2>
            </div>
            <button
              type="button"
              onClick={handleExploreIntelligence}
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#F28C38] hover:underline"
            >
              <span>Try Interactive Demonstration Dataset</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
            {[
              {
                icon: Camera,
                title: 'Explainable Risk & Evidence Viewer',
                desc: 'Side-by-side original and annotated frames, track IDs, plain-English risk rationale, and honest calibration limits.',
              },
              {
                icon: Layers,
                title: 'Predictive Conflict Map',
                desc: 'Spatial density heatmaps and clickable observed hotspot clusters across pedestrian, merging, and crossing zones.',
              },
              {
                icon: FlaskConical,
                title: 'Road Digital Twin Simulator',
                desc: 'Interactive baseline vs. proposed scenario comparison across crosswalk setback, speed calming, signal splits, and 2W lanes.',
              },
              {
                icon: CheckCircle2,
                title: 'Road Safety Priority Index',
                desc: '0–100 observed-footage triage score combining conflict rate, severity, pedestrian exposure, and data confidence.',
              },
              {
                icon: Sparkles,
                title: 'Smart Action Engine & Consultant',
                desc: 'Ranked engineering recommendations and evidence-grounded Q&A citing exact incident IDs and video timestamps.',
              },
              {
                icon: FileText,
                title: '15-Section Competition Reports',
                desc: 'Export complete PDF audit briefs alongside structured CSV and JSON datasets directly from analysed footage.',
              },
            ].map((cap) => {
              const Icon = cap.icon;
              return (
                <div
                  key={cap.title}
                  className="bg-[#FFFFFF] border border-[#D5DEE7] rounded-xl p-5 shadow-2xs space-y-2.5"
                >
                  <div className="w-9 h-9 rounded-lg bg-[#16A6B6]/10 border border-[#16A6B6]/25 flex items-center justify-center text-[#16A6B6]">
                    <Icon className="w-4 h-4" />
                  </div>
                  <h3 className="text-sm font-bold text-[#25364A]">{cap.title}</h3>
                  <p className="text-xs text-[#5E7185] leading-relaxed">{cap.desc}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="bg-[#FFFFFF] border-t border-[#D5DEE7] py-8 mt-auto">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-[#5E7185]">
          <div className="space-y-1">
            <p className="font-semibold text-[#25364A]">
              ROADSHADOW 2.0 · TEAM ADIT (Akshit Patel &amp; Shah Darshil) · IIT Bombay I-Hack
            </p>
            <p>
              Scientific transparency: Provisional conflict-risk scores and scenario estimates support engineering triage — never legal fault attribution or crash probability guarantees.
            </p>
          </div>
          <div className="flex items-center gap-4 shrink-0 font-medium">
            <button type="button" onClick={() => navigate('/login')} className="hover:text-[#25364A]">
              Sign In
            </button>
            <button type="button" onClick={() => navigate('/register')} className="hover:text-[#25364A]">
              Register
            </button>
            <button
              type="button"
              onClick={handleExploreIntelligence}
              className="text-[#F28C38] hover:underline"
            >
              Demo Mode
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
