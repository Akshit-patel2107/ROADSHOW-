import React, { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import {
  Activity,
  Bell,
  HelpCircle,
  LogOut,
  Menu,
  PlaySquare,
  Settings,
  Upload,
} from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import { DEMO_IMAGES } from '../data/demoDataset';
import { PAGE_TRANSITION_VARIANTS } from '../tokens/motionTokens';
import { BottomTabBar, Button, NotificationPanel, SearchBar, Sidebar } from './ui';

export function AppShell({ children }: { children: React.ReactNode }) {
  const {
    currentUser,
    isDemoMode,
    projects,
    selectedProjectId,
    setSelectedProjectId,
    globalSearch,
    setGlobalSearch,
    notifications,
    logout,
  } = useRoadshadow();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [notifMenuOpen, setNotifMenuOpen] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();

  const unreadCount = notifications.filter((n) => !n.read).length;

  const sidebarBanner = isDemoMode ? (
    <div className="mx-3 mt-3 px-3.5 py-2.5 bg-[#9DBDDD]/30 border border-[#9DBDDD]/60 rounded-[16px]">
      <div className="flex items-center gap-1.5 text-xs font-medium text-[#263B52]">
        <Activity className="w-3.5 h-3.5 shrink-0 text-[#648EBA]" aria-hidden="true" />
        <span>Demonstration Dataset</span>
      </div>
      <p className="text-[11px] text-[#43586D] mt-0.5 leading-snug">
        Precomputed Anand safety pilot records.
      </p>
    </div>
  ) : null;

  const sidebarFooter = (
    <div className="space-y-2">
      <div className="px-3.5 py-2.5 rounded-[16px] bg-[#FFFFFF] border border-[#D6CBB8]">
        <p className="text-xs font-medium text-[#263B52] truncate">
          {currentUser?.displayName || 'User'}
        </p>
        <p className="text-[11px] text-[#43586D] truncate mt-0.5">
          {currentUser?.role || 'VIEWER'} · {isDemoMode ? 'Demo Workspace' : 'Local SQLite (WAL)'}
        </p>
      </div>
      <p className="px-1 text-[10px] tracking-[0.06em] uppercase text-[#43586D] truncate">
        TEAM ADIT · IIT Bombay I-Hack
      </p>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F1E9DC] text-[#263B52] flex">
      {/* Desktop collapsible left sidebar */}
      <aside
        className={`hidden lg:block shrink-0 sticky top-0 h-screen transition-[width] duration-300 ${
          sidebarCollapsed ? 'w-[72px]' : 'w-60 xl:w-64'
        }`}
      >
        <Sidebar
          collapsed={sidebarCollapsed}
          onToggleCollapse={() => setSidebarCollapsed((c) => !c)}
          onBrandClick={() => {
            navigate('/');
            setMobileNavOpen(false);
          }}
          unreadCount={unreadCount}
          banner={sidebarBanner}
          footer={sidebarFooter}
        />
      </aside>

      {/* Mobile slide-over secondary navigation drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#344B45]/25 backdrop-blur-xs"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-72 max-w-[85vw] h-full shadow-2xl">
            <Sidebar
              collapsed={false}
              onBrandClick={() => {
                navigate('/');
                setMobileNavOpen(false);
              }}
              onCloseMobile={() => setMobileNavOpen(false)}
              unreadCount={unreadCount}
              banner={sidebarBanner}
              footer={sidebarFooter}
            />
          </aside>
        </div>
      )}

      {/* Main viewport column */}
      <div className="flex-1 flex flex-col min-w-0 bg-[radial-gradient(circle_at_top_right,rgba(157,189,221,0.28),transparent_55%)]">
        <header className="sticky top-0 z-30 h-16 bg-[#FFFFFF]/90 backdrop-blur-[14px] border-b border-[#D6CBB8] px-3 sm:px-5 lg:px-8 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden w-9 h-9 rounded-full text-[#344B45] border border-[#DCE5DC] bg-[#FFFFFF] flex items-center justify-center shrink-0"
            >
              <Menu className="w-4 h-4" />
            </button>

            <span className="hidden sm:inline md:hidden font-semibold tracking-tight text-sm text-[#263B52] whitespace-nowrap shrink-0">
              ROADSHOW 2.0
            </span>

            {/* Current Project Switcher */}
            <div className="flex items-center gap-2 min-w-0 flex-1 sm:flex-initial">
              <label htmlFor="header-project-select" className="sr-only">
                Active project
              </label>
              <select
                id="header-project-select"
                value={selectedProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
                className="h-9 bg-[#F1E9DC] border border-[#D6CBB8] text-[#263B52] text-xs sm:text-sm font-medium rounded-full px-3.5 w-full min-w-[140px] sm:min-w-[200px] sm:max-w-[280px] xl:max-w-[320px] truncate focus:outline-none focus:border-[#648EBA]"
              >
                <option value="ALL">All Active Projects ({projects.length})</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {p.status === 'archived' ? ' (Archived)' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Search & Header Utility Controls */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <SearchBar
              value={globalSearch}
              onChange={setGlobalSearch}
              placeholder="Search locations, events, videos..."
              ariaLabel="Global workspace search"
              className="hidden xl:block w-60 2xl:w-72"
            />

            <div className="hidden sm:block">
              <Button
                variant="primary"
                size="sm"
                leftIcon={<Upload className="w-3.5 h-3.5" />}
                onClick={() => navigate('/upload')}
              >
                Upload Footage
              </Button>
            </div>

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifMenuOpen((v) => !v);
                  setProfileMenuOpen(false);
                }}
                aria-label={`Notifications (${unreadCount} unread)`}
                className="relative w-9 h-9 text-[#398B78] hover:text-[#344B45] bg-[#FFFFFF] border border-[#DCE5DC] rounded-full flex items-center justify-center transition-colors cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[17px] h-[17px] px-1 text-[10px] font-mono tabular-nums font-semibold bg-[#D97868] text-white rounded-full flex items-center justify-center">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifMenuOpen && (
                <div className="absolute right-0 mt-2 z-50">
                  <NotificationPanel
                    items={notifications.map((n) => ({
                      id: n.id,
                      title: n.title,
                      detail: n.message,
                      timestamp: n.createdAt,
                      read: n.read,
                    }))}
                    onSelectAll={() => {
                      setNotifMenuOpen(false);
                      navigate('/notifications');
                    }}
                    onOpenItem={() => {
                      setNotifMenuOpen(false);
                      navigate('/notifications');
                    }}
                  />
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => navigate('/help')}
              aria-label="Help and documentation"
              className="hidden sm:inline-flex w-9 h-9 text-[#398B78] hover:text-[#344B45] bg-[#FFFFFF] border border-[#DCE5DC] rounded-full items-center justify-center transition-colors cursor-pointer"
            >
              <HelpCircle className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => navigate('/settings')}
              aria-label="Workspace settings"
              className="hidden sm:inline-flex w-9 h-9 text-[#398B78] hover:text-[#344B45] bg-[#FFFFFF] border border-[#DCE5DC] rounded-full items-center justify-center transition-colors cursor-pointer"
            >
              <Settings className="w-4 h-4" />
            </button>

            {/* User profile menu */}
            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileMenuOpen((v) => !v);
                  setNotifMenuOpen(false);
                }}
                aria-expanded={profileMenuOpen}
                aria-label="User account menu"
                className="flex items-center gap-2 pl-1.5 pr-3 py-1 bg-[#FFFFFF] border border-[#DCE5DC] rounded-full hover:border-[#B9D9CC] transition-colors cursor-pointer"
              >
                <img
                  src={currentUser?.photoURL || DEMO_IMAGES.avatar}
                  alt={currentUser?.displayName || 'Account avatar'}
                  referrerPolicy="no-referrer"
                  className="w-7 h-7 rounded-full object-cover bg-[#EDF4EC]"
                />
                <span className="hidden xl:inline text-xs font-medium text-[#344B45] max-w-[140px] truncate">
                  {currentUser?.displayName || 'Account'}
                </span>
              </button>

              {profileMenuOpen && (
                <div className="absolute right-0 mt-2 w-60 bg-[#FFFFFF] border border-[#DCE5DC] rounded-[20px] shadow-xl py-2 z-50">
                  <div className="px-4 py-2.5 border-b border-[#DCE5DC]">
                    <p className="text-sm font-medium text-[#344B45] truncate">
                      {currentUser?.displayName}
                    </p>
                    <p className="text-xs text-[#52645C] truncate">{currentUser?.email}</p>
                    <p className="text-[11px] font-mono text-[#398B78] font-medium mt-1">
                      Role: {currentUser?.role}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      navigate('/settings');
                    }}
                    className="w-full text-left px-4 py-2 text-sm text-[#344B45] hover:bg-[#EDF4EC] flex items-center gap-2"
                  >
                    <Settings className="w-4 h-4 text-[#398B78]" />
                    Profile &amp; Settings
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      navigate('/demo');
                    }}
                    className="w-full text-left px-4 py-2 text-sm text-[#344B45] hover:bg-[#EDF4EC] flex items-center gap-2"
                  >
                    <PlaySquare className="w-4 h-4 text-[#398B78]" />
                    Demonstration Mode
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      void logout();
                    }}
                    className="w-full text-left px-4 py-2 text-sm text-[#D97868] hover:bg-[#FDF0EE] flex items-center gap-2 border-t border-[#DCE5DC] mt-1"
                  >
                    <LogOut className="w-4 h-4" />
                    {isDemoMode ? 'Exit Demonstration Mode' : 'Sign Out'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 w-full min-w-0 px-4 pt-4 pb-32 sm:px-6 sm:pt-6 sm:pb-32 lg:p-8 lg:pb-10">
          <AnimatePresence mode="wait">
            <motion.div
              key={location.pathname}
              variants={PAGE_TRANSITION_VARIANTS}
              initial="initial"
              animate="animate"
              exit="exit"
            >
              {children}
            </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {/* Mobile Bottom Tab Bar */}
      <BottomTabBar onOpenDrawer={() => setMobileNavOpen(true)} />
    </div>
  );
}
