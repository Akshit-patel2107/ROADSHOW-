import React, { useState } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  Camera,
  FileText,
  Film,
  Fingerprint,
  FlaskConical,
  FolderKanban,
  HardDrive,
  HelpCircle,
  LayoutDashboard,
  Lightbulb,
  LogOut,
  Map as MapIcon,
  MapPin,
  Menu,
  PlaySquare,
  Radio,
  Search,
  Settings,
  Shield,
  Upload,
  Users,
  Video,
  X,
} from 'lucide-react';
import { useRoadshadow } from '../context/RoadshadowContext';
import { DEMO_IMAGES } from '../data/demoDataset';

interface NavGroup {
  label: string;
  items: Array<{
    to: string;
    label: string;
    icon: typeof LayoutDashboard;
  }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Decision Intelligence',
    items: [
      { to: '/', label: 'Overview', icon: LayoutDashboard },
      { to: '/video-analysis', label: 'Video Analysis', icon: Video },
      { to: '/live-analysis', label: 'Live Intelligence', icon: Radio },
      { to: '/events', label: 'Incident Timeline', icon: AlertTriangle },
      { to: '/fingerprints', label: 'Conflict Fingerprints', icon: Fingerprint },
      { to: '/improvement-lab', label: 'Digital Twin', icon: FlaskConical },
      { to: '/recommendations', label: 'Safety Recommendations', icon: Lightbulb },
      { to: '/reports', label: 'Reports', icon: FileText },
    ],
  },
  {
    label: 'Ingest & Network',
    items: [
      { to: '/upload', label: 'Upload Video', icon: Upload },
      { to: '/videos', label: 'Video Library', icon: Film },
      { to: '/projects', label: 'Projects', icon: FolderKanban },
      { to: '/risk-map', label: 'Geo Risk Map', icon: MapIcon },
      { to: '/analytics', label: 'Analytics & Consultant', icon: BarChart3 },
      { to: '/locations', label: 'Locations', icon: MapPin },
      { to: '/cameras', label: 'Camera Management', icon: Camera },
    ],
  },
  {
    label: 'Workspace & Access',
    items: [
      { to: '/demo', label: 'Demonstration Mode', icon: PlaySquare },
      { to: '/notifications', label: 'Notifications', icon: Bell },
      { to: '/users', label: 'User Management', icon: Users },
      { to: '/system-health', label: 'Storage & Health', icon: HardDrive },
      { to: '/settings', label: 'Settings', icon: Settings },
      { to: '/help', label: 'Help & Docs', icon: HelpCircle },
    ],
  },
];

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
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const navigate = useNavigate();

  const unreadCount = notifications.filter((n) => !n.read).length;

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#FFFFFF] border-r border-[#D5DEE7]">
      <div className="h-16 px-5 flex items-center justify-between border-b border-[#D5DEE7] shrink-0">
        <button
          type="button"
          onClick={() => {
            navigate('/');
            setMobileNavOpen(false);
          }}
          className="flex items-center gap-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F28C38] rounded"
        >
          <span className="w-8 h-8 rounded-lg bg-[#F28C38] flex items-center justify-center shrink-0 shadow-xs">
            <Shield className="w-4 h-4 text-white" aria-hidden="true" />
          </span>
          <span className="leading-tight">
            <span className="block font-bold tracking-tight text-base text-[#25364A] whitespace-nowrap">
              ROADSHADOW 2.0
            </span>
            <span className="block text-[10px] font-mono text-[#16A6B6] font-semibold whitespace-nowrap">
              DECISION INTELLIGENCE
            </span>
          </span>
        </button>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          aria-label="Close navigation drawer"
          className="lg:hidden p-1.5 text-[#5E7185] hover:text-[#25364A] rounded"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {isDemoMode && (
        <div className="mx-3 mt-3 px-3 py-2 bg-[#E9EEF3] border border-[#16A6B6]/35 rounded-lg">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#16A6B6]">
            <Activity className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>Demonstration Dataset</span>
          </div>
          <p className="text-[11px] text-[#5E7185] mt-0.5 leading-snug">
            Sample Indian pilot footage &amp; precomputed records.
          </p>
        </div>
      )}

      <nav aria-label="Main navigation" className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {NAV_GROUPS.map((group) => (
          <div key={group.label}>
            <p className="px-3 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#5E7185]">
              {group.label}
            </p>
            <ul className="space-y-0.5">
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.to === '/'}
                      onClick={() => setMobileNavOpen(false)}
                      className={({ isActive }) =>
                        `flex items-center justify-between gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                          isActive
                            ? 'bg-[#F28C38]/12 text-[#25364A] border border-[#F28C38]/40 shadow-2xs'
                            : 'text-[#5E7185] hover:text-[#25364A] hover:bg-[#F4F7FA] border border-transparent'
                        }`
                      }
                    >
                      {({ isActive }) => (
                        <>
                          <span className="flex items-center gap-2.5 truncate">
                            <Icon
                              className={`w-4 h-4 shrink-0 ${
                                isActive ? 'text-[#F28C38]' : 'text-[#5E7185]'
                              }`}
                              aria-hidden="true"
                            />
                            <span className="truncate">{item.label}</span>
                          </span>
                          {item.to === '/notifications' && unreadCount > 0 && (
                            <span className="text-xs font-mono tabular-nums text-[#DC5555] font-semibold">
                              {unreadCount}
                            </span>
                          )}
                        </>
                      )}
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      <div className="p-3 border-t border-[#D5DEE7] shrink-0 space-y-2 bg-[#F4F7FA]/60">
        <div className="px-3 py-2 rounded-lg bg-[#FFFFFF] border border-[#D5DEE7]">
          <p className="text-xs font-semibold text-[#25364A] truncate">
            {currentUser?.displayName || 'User'}
          </p>
          <p className="text-[11px] text-[#5E7185] truncate mt-0.5">
            {currentUser?.role || 'VIEWER'} · {isDemoMode ? 'Demo Workspace' : 'Local SQLite (WAL)'}
          </p>
        </div>
        <p className="px-1 text-[10px] text-[#5E7185] truncate">
          TEAM ADIT · IIT Bombay I-Hack
        </p>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#F4F7FA] text-[#25364A] flex">
      {/* Desktop persistent left sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile collapsible navigation drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-[#25364A]/45"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-72 max-w-[85vw] h-full">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main viewport column */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="sticky top-0 z-30 h-16 bg-[#FFFFFF]/95 backdrop-blur border-b border-[#D5DEE7] px-3 sm:px-4 lg:px-6 flex items-center justify-between gap-2 sm:gap-4">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 text-[#5E7185] hover:text-[#25364A] rounded-md border border-[#D5DEE7] bg-[#F4F7FA] shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>

            <span className="hidden sm:inline lg:hidden font-bold tracking-tight text-sm text-[#25364A] whitespace-nowrap shrink-0">
              ROADSHADOW 2.0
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
                className="bg-[#F4F7FA] border border-[#D5DEE7] text-[#25364A] text-xs sm:text-sm font-medium rounded-lg px-2.5 sm:px-3 py-1.5 w-full max-w-[190px] sm:max-w-[260px] truncate focus:outline-none focus:ring-2 focus:ring-[#F28C38]"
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
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <div className="relative hidden md:block w-56 lg:w-72">
              <Search
                className="w-4 h-4 text-[#5E7185] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                aria-hidden="true"
              />
              <input
                type="search"
                value={globalSearch}
                onChange={(e) => setGlobalSearch(e.target.value)}
                placeholder="Search locations, events, videos..."
                aria-label="Global workspace search"
                className="w-full bg-[#F4F7FA] border border-[#D5DEE7] rounded-lg pl-9 pr-3 py-1.5 text-sm text-[#25364A] placeholder:text-[#5E7185] focus:outline-none focus:ring-2 focus:ring-[#F28C38]"
              />
            </div>

            <button
              type="button"
              onClick={() => navigate('/notifications')}
              aria-label={`Notifications (${unreadCount} unread)`}
              className="relative p-2 text-[#5E7185] hover:text-[#25364A] bg-[#F4F7FA] border border-[#D5DEE7] rounded-lg transition-colors"
            >
              <Bell className="w-4 h-4" />
              {unreadCount > 0 && (
                <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 text-[10px] font-mono tabular-nums font-semibold bg-[#DC5555] text-white rounded flex items-center justify-center">
                  {unreadCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => navigate('/help')}
              aria-label="Help and documentation"
              className="hidden sm:inline-flex p-2 text-[#5E7185] hover:text-[#25364A] bg-[#F4F7FA] border border-[#D5DEE7] rounded-lg transition-colors"
            >
              <HelpCircle className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={() => navigate('/settings')}
              aria-label="Workspace settings"
              className="hidden sm:inline-flex p-2 text-[#5E7185] hover:text-[#25364A] bg-[#F4F7FA] border border-[#D5DEE7] rounded-lg transition-colors"
            >
              <Settings className="w-4 h-4" />
            </button>

            {/* User profile menu */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setProfileMenuOpen((v) => !v)}
                aria-expanded={profileMenuOpen}
                aria-label="User account menu"
                className="flex items-center gap-2 pl-1.5 pr-2.5 py-1 bg-[#F4F7FA] border border-[#D5DEE7] rounded-lg hover:border-[#F28C38]/60 transition-colors"
              >
                <img
                  src={currentUser?.photoURL || DEMO_IMAGES.avatar}
                  alt={currentUser?.displayName || 'Account avatar'}
                  referrerPolicy="no-referrer"
                  className="w-7 h-7 rounded object-cover bg-[#E9EEF3]"
                />
                <span className="hidden xl:inline text-xs font-semibold text-[#25364A] max-w-[120px] truncate">
                  {currentUser?.displayName || 'Account'}
                </span>
              </button>

              {profileMenuOpen && (
                <div className="absolute right-0 mt-2 w-60 bg-[#FFFFFF] border border-[#D5DEE7] rounded-xl shadow-xl py-1.5 z-50">
                  <div className="px-3.5 py-2 border-b border-[#D5DEE7]">
                    <p className="text-sm font-semibold text-[#25364A] truncate">
                      {currentUser?.displayName}
                    </p>
                    <p className="text-xs text-[#5E7185] truncate">{currentUser?.email}</p>
                    <p className="text-[11px] font-mono text-[#16A6B6] font-semibold mt-1">
                      Role: {currentUser?.role}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      navigate('/settings');
                    }}
                    className="w-full text-left px-3.5 py-2 text-sm text-[#25364A] hover:bg-[#F4F7FA] flex items-center gap-2"
                  >
                    <Settings className="w-4 h-4 text-[#5E7185]" />
                    Profile &amp; Settings
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      navigate('/demo');
                    }}
                    className="w-full text-left px-3.5 py-2 text-sm text-[#25364A] hover:bg-[#F4F7FA] flex items-center gap-2"
                  >
                    <PlaySquare className="w-4 h-4 text-[#5E7185]" />
                    Demonstration Mode
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileMenuOpen(false);
                      void logout();
                    }}
                    className="w-full text-left px-3.5 py-2 text-sm text-[#DC5555] hover:bg-[#F4F7FA] flex items-center gap-2 border-t border-[#D5DEE7] mt-1"
                  >
                    <LogOut className="w-4 h-4" />
                    {isDemoMode ? 'Exit Demonstration Mode' : 'Sign Out'}
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-[1600px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
