import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { MotionConfig } from 'motion/react';
import { AlertTriangle, Shield } from 'lucide-react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { RoadshadowProvider, useRoadshadow } from './context/RoadshadowContext';
import { AppShell } from './components/AppShell';
import { AuthScreen } from './components/AuthScreen';
import { ToastContainer } from './components/ToastContainer';
import { sendEmailVerification } from './lib/firebase';
import { LandingPage } from './pages/LandingPage';
import { DashboardPage } from './pages/DashboardPage';
import { ProjectsPage } from './pages/ProjectsPage';
import { ProjectDetailPage } from './pages/ProjectDetailPage';
import { UploadVideoPage } from './pages/UploadVideoPage';
import { VideoLibraryPage } from './pages/VideoLibraryPage';
import { VideoAnalysisPage } from './pages/VideoAnalysisPage';
import { LiveAnalysisPage } from './pages/LiveAnalysisPage';
import { ConflictEventsPage } from './pages/ConflictEventsPage';
import { ConflictFingerprintsPage } from './pages/ConflictFingerprintsPage';
import { Conflict3DPage } from './pages/Conflict3DPage';
import { VruIntelligencePage } from './pages/VruIntelligencePage';
import { ValidationLabPage } from './pages/ValidationLabPage';
import { JunctionImprovementLabPage } from './pages/JunctionImprovementLabPage';
import { RiskMapPage } from './pages/RiskMapPage';
import { RoadDamagePage } from './pages/RoadDamagePage';
import { TrafficIntelligencePage } from './pages/TrafficIntelligencePage';
import { RiskIntelligencePage } from './pages/RiskIntelligencePage';
import { CommandCentrePage } from './pages/CommandCentrePage';
import { IncidentsPage } from './pages/IncidentsPage';
import { InspectionsMaintenancePage } from './pages/InspectionsMaintenancePage';
import { OrganisationPage } from './pages/OrganisationPage';
import { LocationsPage } from './pages/LocationsPage';
import { CamerasPage } from './pages/CamerasPage';
import { AnalyticsPage } from './pages/AnalyticsPage';
import { RecommendationsPage } from './pages/RecommendationsPage';
import { ReportsPage } from './pages/ReportsPage';
import { DemoModePage } from './pages/DemoModePage';
import { NotificationsPage } from './pages/NotificationsPage';
import { UserManagementPage } from './pages/UserManagementPage';
import { SettingsPage } from './pages/SettingsPage';
import { SystemHealthPage } from './pages/SystemHealthPage';
import { HelpDocsPage } from './pages/HelpDocsPage';

function RoadshadowAppContent() {
  const {
    authLoading,
    currentUser,
    firebaseUser,
    isDemoMode,
    enterDemoMode,
    refreshVerificationStatus,
    pushToast,
  } = useRoadshadow();
  const location = useLocation();

  if (authLoading) {
    return (
      <div className="min-h-screen bg-[#F5F8F2] text-[#344B45] flex flex-col items-center justify-center p-6">
        <div className="w-11 h-11 rounded-full bg-[#398B78] flex items-center justify-center mb-4 shadow-sm">
          <Shield className="w-5 h-5 text-[#FFFFFF]" aria-hidden="true" />
        </div>
        <p className="text-sm font-medium text-[#344B45]">Initializing ROADSHOW Workspace</p>
        <p className="text-xs text-[#52645C] mt-1">Restoring workspace authentication and SQLite intelligence store...</p>
      </div>
    );
  }

  if (!currentUser && !isDemoMode) {
    const requestedPath = `${location.pathname}${location.search}`;
    return (
      <>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/login" element={<AuthScreen initialMode="login" />} />
          <Route path="/register" element={<AuthScreen initialMode="register" />} />
          <Route path="/forgot-password" element={<AuthScreen initialMode="reset" />} />
          <Route
            path="*"
            element={<Navigate to="/login" replace state={{ from: requestedPath }} />}
          />
        </Routes>
        <ToastContainer />
      </>
    );
  }

  const rawFrom = (location.state as { from?: string } | null)?.from;
  const safeRedirectTarget =
    rawFrom &&
    !rawFrom.startsWith('/login') &&
    !rawFrom.startsWith('/register') &&
    !rawFrom.startsWith('/forgot-password')
      ? rawFrom
      : '/';

  const needsEmailVerification =
    !isDemoMode && Boolean(firebaseUser) && !firebaseUser?.emailVerified;

  const handleResendVerification = async () => {
    if (!firebaseUser) return;
    try {
      await sendEmailVerification(firebaseUser);
      pushToast({
        type: 'success',
        title: 'Verification Email Resent',
        description: `Check ${firebaseUser.email || 'your inbox'} and reload once verified.`,
      });
    } catch (err) {
      pushToast({
        type: 'error',
        title: 'Unable to Resend Verification',
        description: err instanceof Error ? err.message : 'Please try again shortly.',
      });
    }
  };

  return (
    <>
      <AppShell>
        {needsEmailVerification && (
          <div
            role="alert"
            className="mb-6 p-4 rounded-[20px] bg-[#FFFFFF] border border-[#F2DC9F] shadow-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-5 h-5 text-[#E9B94D] shrink-0 mt-0.5" aria-hidden="true" />
              <div className="text-sm">
                <p className="font-medium text-[#344B45]">Email Verification Required for Cloud Workspace Access</p>
                <p className="text-xs text-[#52645C] mt-0.5">
                  Please verify your email address and reload this page to read or write production safety records, or switch to Demonstration Mode to evaluate immediately.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0 flex-wrap">
              <button
                type="button"
                onClick={() => void refreshVerificationStatus()}
                className="px-4 py-1.5 text-xs font-medium bg-[#398B78] hover:bg-[#2F7565] text-white rounded-full cursor-pointer"
              >
                I Verified — Refresh
              </button>
              <button
                type="button"
                onClick={() => void handleResendVerification()}
                className="px-4 py-1.5 text-xs font-medium bg-[#EDF4EC] hover:bg-[#DCEBDD] text-[#344B45] border border-[#DCE5DC] rounded-full cursor-pointer"
              >
                Resend Link
              </button>
              <button
                type="button"
                onClick={() => enterDemoMode('ADMINISTRATOR')}
                className="px-4 py-1.5 text-xs font-semibold bg-[#E9B94D] hover:bg-[#DBA738] text-[#263833] rounded-full cursor-pointer"
              >
                Open Demo Mode
              </button>
            </div>
          </div>
        )}

        <Routes>
          <Route path="/login" element={<Navigate to={safeRedirectTarget} replace />} />
          <Route path="/register" element={<Navigate to={safeRedirectTarget} replace />} />
          <Route path="/forgot-password" element={<Navigate to={safeRedirectTarget} replace />} />
          <Route path="/" element={<DashboardPage />} />
          <Route path="/command-centre" element={<CommandCentrePage />} />
          <Route path="/incidents" element={<IncidentsPage />} />
          <Route path="/inspections" element={<InspectionsMaintenancePage mode="inspections" />} />
          <Route path="/maintenance" element={<InspectionsMaintenancePage mode="maintenance" />} />
          <Route path="/organisation" element={<OrganisationPage />} />
          <Route path="/projects" element={<ProjectsPage />} />
          <Route path="/projects/:projectId" element={<ProjectDetailPage />} />
          <Route path="/upload" element={<UploadVideoPage />} />
          <Route path="/videos" element={<VideoLibraryPage />} />
          <Route path="/history" element={<VideoLibraryPage />} />
          <Route path="/video-analysis" element={<VideoAnalysisPage />} />
          <Route path="/video-analysis/:videoId" element={<VideoAnalysisPage />} />
          <Route path="/live-analysis" element={<LiveAnalysisPage />} />
          <Route path="/events" element={<ConflictEventsPage />} />
          <Route path="/timeline" element={<ConflictEventsPage />} />
          <Route path="/fingerprints" element={<ConflictFingerprintsPage />} />
          <Route path="/3d-conflicts" element={<Conflict3DPage />} />
          <Route path="/vru-intelligence" element={<VruIntelligencePage />} />
          <Route path="/validation-lab" element={<ValidationLabPage />} />
          <Route path="/improvement-lab" element={<JunctionImprovementLabPage />} />
          <Route path="/digital-twin" element={<JunctionImprovementLabPage />} />
          <Route path="/risk-map" element={<RiskMapPage />} />
          <Route path="/road-damage" element={<RoadDamagePage />} />
          <Route path="/traffic-intelligence" element={<TrafficIntelligencePage />} />
          <Route path="/risk-intelligence" element={<RiskIntelligencePage />} />
          <Route path="/locations" element={<LocationsPage />} />
          <Route path="/cameras" element={<CamerasPage />} />
          <Route path="/analytics" element={<AnalyticsPage />} />
          <Route path="/recommendations" element={<RecommendationsPage />} />
          <Route path="/reports" element={<ReportsPage />} />
          <Route path="/demo" element={<DemoModePage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
          <Route path="/users" element={<UserManagementPage />} />
          <Route path="/system-health" element={<SystemHealthPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/help" element={<HelpDocsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AppShell>
      <ToastContainer />
    </>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ErrorBoundary>
        <RoadshadowProvider>
          <BrowserRouter>
            <RoadshadowAppContent />
          </BrowserRouter>
        </RoadshadowProvider>
      </ErrorBoundary>
    </MotionConfig>
  );
}
