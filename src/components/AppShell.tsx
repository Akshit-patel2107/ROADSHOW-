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
    <div className="mx-3 mt-3 px-3.5 py-2.5 bg-[#E4ECE0]/85 border border-[#C6D6C0] rounded-[18px]">
      <div className="flex items-center gap-1.5 text-xs font-medium text-[#0F3D2E]">
        <Activity className="w-3.5 h-3.5 shrink-0 text-[#527B61]" aria-hidden="true" />
        <span>Demonstration Dataset</span>
      </div>
      <p className="text-[11px] text-[#727D73] mt-0.5 leading-snug">
        Precomputed Anand safety pilot records.
      </p>
    </div>
  ) : null;

  const sidebarFooter = (
    <div className="space-y-2">
      <div className="px-3.5 py-2.5 rounded-[18px] bg-[#FFFFFF] border border-[#DCE5D9]">
        <p className="text-xs font-medium text-[#202822] truncate">
          {currentUser?.displayName || 'User'}
        </p>
        <p className="text-[11px] text-[#727D73] truncate mt-0.5">
          {currentUser?.role || 'VIEWER'} · {isDemoMode ? 'Demo Workspace' : 'Local SQLite (WAL)'}
        </p>
      </div>
      <p className="px-1 text-[10px] tracking-[0.06em] uppercase text-[#727D73] truncate">
        TEAM ADIT · IIT Bombay I-Hack
      </p>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F4F7F1] text-[#202822] flex">
      {/* Desktop collapsible left sidebar */}
      <aside
        className={`hidden lg:block shrink-0 sticky top-0 h-screen transition-[width] duration-300 ${
          sidebarCollapsed ? 'w-[76px]' : 'w-64'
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
            className="fixed inset-0 bg-[#0F3D2E]/35 backdrop-blur-xs"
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
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 h-16 bg-[#F4F7F1]/90 backdrop-blur-md border-b border-[#DCE5D9] px-3 sm:px-5 lg:px-8 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden w-9 h-9 rounded-full text-[#202822] border border-[#DCE5D9] bg-[#FFFFFF] flex items-center justify-center shrink-0"
            >
              <Menu className="w-4 h-4" />
            </button>

            <span className="hidden sm:inline lg:hidden font-medium tracking-tight text-sm text-[#202822] whitespace-nowrap shrink-0">
              ROADSHADOW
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
                className="h-9 bg-[#FFFFFF] border border-[#DCE5D9] text-[#202822] text-xs sm:text-sm font-medium rounded-full px-3.5 w-full max-w-[195px] sm:max-w-[260px] truncate focus:outline-none focus:border-[#0F3D2E]"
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
              className="hidden md:block w-56 lg:w-72"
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
                className="relative w-9 h-9 text-[#527B61] hover:text-[#0F3D2E] bg-[#FFFFFF] border border-[#DCE5D9] rounded-full flex items-center justify-center transition-colors cursor-pointer"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-0.5 -right-0.5 min-w-[17px] h-[17px] px-1 text-[10px] font-mono tabular-nums font-semibold bg-[#D64545] text-white rounded-full flex items-center justify-center">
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
              className="hidden sm:inline-flex w-9 h-9 text-[#527B61] hover:text-[#0F3D2E] bg-[#FFFFFF] border border-[#DCE5D9] rounded-full items-center justify-center transition-colors cursor-pointer"
            >
              <HelpCircle className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => navigate('/settings')}
              aria-label="Workspace settings"
              className="hidden sm:inline-flex w-9 h-9 text-[#527B61] hover:text-[#0F3D2E] bg-[#FFFFFF] border border-[#DCE5D9] rounded-full items-center justify-center transition-colors cursor-pointer"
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
                className="flex items-center gap-2 pl-1.5 pr-3 py-1 bg-[#FFFFFF] border border-[#DCE5D9] rounded-full hover:border-[#A9BDA8] transition-colors cursor-pointer"
              >
                <img
                  src={currentUser?.photoURL || DEMO_IMAGES.avatar}
                  alt={currentUser?.displayName || 'Account avatar'}
                  referrerPolicy="no-referrer"
                  className="w-7 h-7 rounded-full object-cover bg-[#E4ECE0]"
                />
                <span className="hidden xl:inline text-xs font-medium text-[#202822] max-w-[140px] truncate">
                  {currentUser?.displayName || 'Account'}
                </span>
              </button>

              {profileMenuOpen && (
                <div className="absolute right-0 mt-2 w-60 bg-[#FFFFFF] border border-[#DCE5D9] rounded-[22px] shadow-xl py-2 z-50">
                  <div className="px-4 py-2.5 border-b border-[#DCE5D9]">
                    <p className="text-sm font-medium text-[#202822] truncate">
                      {currentUser?.displayName}
                    </p>
                    <p className="text-xs text-[#727D73] truncate">{currentUser?.email}</p>
                    <p className="text-[11px] font-mono text-[#527B61] font-medium mt-1">
                      Role: {currentUser?.role}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      navigate('/settings');
                    }}
                    className="w-full text-left px-4 py-2 text-sm text-[#202822] hover:bg-[#F4F7F1] flex items-center gap-2"
                  >
                    <Settings className="w-4 h-4 text-[#527B61]" />
                    Profile &amp; Settings
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      navigate('/demo');
                    }}
                    className="w-full text-left px-4 py-2 text-sm text-[#202822] hover:bg-[#F4F7F1] flex items-center gap-2"
                  >
                    <PlaySquare className="w-4 h-4 text-[#527B61]" />
                    Demonstration Mode
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      void logout();
                    }}
                    className="w-full text-left px-4 py-2 text-sm text-[#D64545] hover:bg-[#FDF0F0] flex items-center gap-2 border-t border-[#DCE5D9] mt-1"
                  >
                    <LogOut className="w-4 h-4" />
                    {isDemoMode ? 'Exit Demonstration Mode' : 'Sign Out'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 pb-24 lg:pb-10 max-w-[1600px] w-full mx-auto">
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
