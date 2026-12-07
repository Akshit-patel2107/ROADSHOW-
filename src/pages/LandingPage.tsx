import { useCallback, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import { useRoadshadow } from '../context/RoadshadowContext';
import {
  getIllustratedGsap,
  ILLUSTRATED_FONTS,
} from '../tokens/natureIllustratedTokens';
import {
  IllustratedFooter,
  IllustratedHero,
  IllustratedNavbar,
  RoadJourneyScenes1To3,
  RoadJourneyScenes4To7,
} from '../components/homepage';

export function LandingPage() {
  const navigate = useNavigate();
  const { currentUser, isDemoMode, enterDemoMode } = useRoadshadow();
  const isAuthenticated = Boolean(currentUser || isDemoMode);

  useEffect(() => {
    getIllustratedGsap();
    const timer = window.setTimeout(() => {
      ScrollTrigger.refresh();
    }, 250);
    const onLoad = () => ScrollTrigger.refresh();
    window.addEventListener('load', onLoad, { passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('load', onLoad);
    };
  }, []);

  const handleStartScanning = useCallback(() => {
    if (isAuthenticated) {
      navigate('/upload');
    } else {
      navigate('/login', { state: { from: '/upload' } });
    }
  }, [isAuthenticated, navigate]);

  const handleLogin = useCallback(() => {
    navigate('/login');
  }, [navigate]);

  const handleHistory = useCallback(() => {
    navigate('/history');
  }, [navigate]);

  const handleExploreHero = useCallback(() => {
    const el = document.getElementById('scene-beginning');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const handleExperienceApp = useCallback(() => {
    if (isAuthenticated) {
      navigate('/');
      return;
    }
    enterDemoMode('ADMINISTRATOR');
    navigate('/');
  }, [enterDemoMode, isAuthenticated, navigate]);

  return (
    <div
      style={{ fontFamily: ILLUSTRATED_FONTS.body }}
      className="min-h-screen bg-[#F1E9DC] text-[#263B52] overflow-x-clip antialiased selection:bg-[#9DBDDD]/45 selection:text-[#263B52]"
    >
      <IllustratedNavbar
        onStartScanning={handleStartScanning}
        onLogin={handleLogin}
        onHistory={handleHistory}
        isAuthenticated={isAuthenticated}
      />

      <main>
        {/* Original Animated Vector Sunrise & Mountain Highway Hero */}
        <IllustratedHero
          onStartScanning={handleStartScanning}
          onExplore={handleExploreHero}
        />

        {/* Scroll-Driven Road Journey Scenes 1-3: Mountain -> Countryside -> Intelligent Monitoring */}
        <RoadJourneyScenes1To3 />

        {/* Scroll-Driven Road Journey Scenes 4-7: Capabilities -> Workflow -> City -> Sunrise Destination */}
        <RoadJourneyScenes4To7
          onStartScanning={handleStartScanning}
          onHistory={handleHistory}
          onExperience={handleExperienceApp}
        />
      </main>

      <IllustratedFooter
        onStartScanning={handleStartScanning}
        onLogin={handleLogin}
        onHistory={handleHistory}
      />
    </div>
  );
}
