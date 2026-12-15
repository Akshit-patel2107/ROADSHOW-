import React from 'react';
import { NavLink } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Bell,
  Building2,
  Box,
  Camera,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  FileText,
  Film,
  Fingerprint,
  FlaskConical,
  FolderKanban,
  Footprints,
  Hammer,
  HardDrive,
  HelpCircle,
  LayoutDashboard,
  Lightbulb,
  Map as MapIcon,
  MapPin,
  Menu,
  Radio,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Video,
  Wrench,
  X,
} from 'lucide-react';

export interface SidebarNavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
}

export interface SidebarNavGroup {
  label: string;
  items: SidebarNavItem[];
}

export const SIDEBAR_NAV_GROUPS: SidebarNavGroup[] = [
  {
    label: 'COMMAND',
    items: [
      { to: '/command-centre', label: 'Command Centre', icon: ShieldCheck },
      { to: '/', label: 'Dashboard', icon: LayoutDashboard },
      { to: '/projects', label: 'Projects', icon: FolderKanban },
    ],
  },
  {
    label: 'OPERATIONS',
    items: [
      { to: '/incidents', label: 'Incidents', icon: AlertTriangle },
      { to: '/inspections', label: 'Inspections', icon: ClipboardCheck },
      { to: '/maintenance', label: 'Maintenance', icon: Hammer },
      { to: '/cameras', label: 'Video Sources', icon: Camera },
      { to: '/live-analysis', label: 'Live Monitoring', icon: Radio },
      { to: '/locations', label: 'Locations', icon: MapPin },
    ],
  },
  {
    label: 'INTELLIGENCE',
    items: [
      { to: '/videos', label: 'Video Library', icon: Film },
      { to: '/video-analysis', label: 'Video Analysis', icon: Video },
      { to: '/events', label: 'Accident Intelligence', icon: AlertTriangle },
      { to: '/road-damage', label: 'Road Damage', icon: Wrench },
      { to: '/traffic-intelligence', label: 'Traffic Intelligence', icon: Activity },
      { to: '/vru-intelligence', label: 'Vulnerable Road Users', icon: Footprints },
      { to: '/risk-intelligence', label: 'Risk Intelligence', icon: ShieldAlert },
      { to: '/fingerprints', label: 'Conflict Fingerprints', icon: Fingerprint },
      { to: '/3d-conflicts', label: '3D Road Visualisation', icon: Box },
      { to: '/risk-map', label: 'Risk Map', icon: MapIcon },
    ],
  },
  {
    label: 'INSIGHTS',
    items: [
      { to: '/validation-lab', label: 'Validation Lab', icon: FlaskConical },
      { to: '/improvement-lab', label: 'Safety Simulator', icon: Sliders },
      { to: '/analytics', label: 'Analytics', icon: BarChart3 },
      { to: '/recommendations', label: 'Recommendations', icon: Lightbulb },
      { to: '/reports', label: 'Reports', icon: FileText },
    ],
  },
  {
    label: 'GOVERNANCE & SYSTEM',
    items: [
      { to: '/notifications', label: 'Notifications', icon: Bell },
      { to: '/organisation', label: 'Organisation & Roles', icon: Building2 },
      { to: '/system-health', label: 'System Health', icon: HardDrive },
      { to: '/settings', label: 'Settings', icon: Settings },
      { to: '/help', label: 'Help', icon: HelpCircle },
    ],
  },
];

/* ---------------- Floating / Pill Navbar ---------------- */
export function Navbar({
  scrolled = false,
  left,
  center,
  right,
  className = '',
}: {
  scrolled?: boolean;
  left: React.ReactNode;
  center?: React.ReactNode;
  right: React.ReactNode;
  className?: string;
}) {
  return (
    <header
      className={`fixed top-0 inset-x-0 z-40 transition-all duration-300 ${
        scrolled ? 'pt-2.5 px-3 sm:px-6' : 'pt-4 px-3 sm:px-6'
      } ${className}`}
    >
      <div
        className={`mx-auto transition-all duration-300 rounded-full border flex items-center justify-between gap-4 ${
          scrolled
            ? 'max-w-5xl px-4 sm:px-5 h-13 bg-[#FFFFFF]/88 backdrop-blur-[14px] border-[#DCE5DC] shadow-[0_12px_32px_-12px_rgba(52,75,69,0.14)]'
            : 'max-w-6xl px-5 sm:px-6 h-15 bg-[#FFFFFF]/90 backdrop-blur-[14px] border-[#DCE5DC] shadow-[0_10px_28px_-10px_rgba(52,75,69,0.1)]'
        }`}
      >
        <div className="shrink-0 flex items-center">{left}</div>
        {center && <nav className="hidden lg:flex items-center gap-1">{center}</nav>}
        <div className="shrink-0 flex items-center gap-2">{right}</div>
      </div>
    </header>
  );
}

/* ---------------- Collapsible Sidebar ---------------- */
export function Sidebar({
  collapsed = false,
  onToggleCollapse,
  onBrandClick,
  onCloseMobile,
  unreadCount = 0,
  footer,
  banner,
}: {
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onBrandClick: () => void;
  onCloseMobile?: () => void;
  unreadCount?: number;
  footer?: React.ReactNode;
  banner?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col h-full bg-[#FFFFFF] border-r border-[#DCE5DC] select-none">
      <div
        className={`h-16 px-4 flex items-center border-b border-[#D6CBB8] shrink-0 ${
          collapsed ? 'justify-center' : 'justify-between'
        }`}
      >
        <button
          type="button"
          onClick={onBrandClick}
          className="flex items-center gap-2.5 text-left rounded-full focus-visible:outline-none cursor-pointer"
          title="ROADSHOW Overview"
        >
          <span className="w-9 h-9 rounded-full bg-[#263B52] flex items-center justify-center shrink-0 shadow-xs">
            <Shield className="w-4 h-4 text-[#E8B978]" aria-hidden="true" />
          </span>
          {!collapsed && (
            <span className="leading-tight">
              <span className="block font-semibold tracking-tight text-sm text-[#263B52] whitespace-nowrap">
                ROADSHOW
              </span>
              <span className="block text-[10px] uppercase tracking-[0.12em] text-[#648EBA]">
                Road Intelligence
              </span>
            </span>
          )}
        </button>

        {onCloseMobile && (
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation drawer"
            className="lg:hidden p-1.5 rounded-full text-[#43586D] hover:text-[#263B52] hover:bg-[#E5D4B9]/60"
          >
            <X className="w-5 h-5" />
          </button>
        )}

        {onToggleCollapse && !onCloseMobile && (
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            className="hidden lg:inline-flex w-7 h-7 rounded-full border border-[#D6CBB8] bg-[#F1E9DC] hover:bg-[#9DBDDD]/40 text-[#263B52] items-center justify-center shrink-0 transition-colors cursor-pointer"
          >
            {collapsed ? <ChevronRight className="w-3.5 h-3.5" /> : <ChevronLeft className="w-3.5 h-3.5" />}
          </button>
        )}
      </div>

      {!collapsed && banner}

      <nav aria-label="Main navigation" className="flex-1 overflow-y-auto px-3 py-4 space-y-5">
        {SIDEBAR_NAV_GROUPS.map((group) => (
          <div key={group.label}>
            {!collapsed && (
              <p className="px-3.5 mb-1.5 text-[10px] font-semibold uppercase tracking-[0.12em] text-[#43586D]">
                {group.label}
              </p>
            )}
            <ul className="space-y-1">
              {group.items.map((item) => {
                const Icon = item.icon;
                return (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.to === '/'}
                      onClick={() => onCloseMobile?.()}
                      title={collapsed ? item.label : undefined}
                      className={({ isActive }) =>
                        `flex items-center ${
                          collapsed ? 'justify-center px-2 py-2.5' : 'justify-between px-3.5 py-2'
                        } rounded-full text-[13px] font-medium transition-colors whitespace-nowrap ${
                          isActive
                            ? 'bg-[#9DBDDD]/45 text-[#263B52] font-semibold'
                            : 'text-[#43586D] hover:text-[#263B52] hover:bg-[#E5D4B9]/55'
                        }`
                      }
                    >
                      {({ isActive }) => (
                        <>
                          <span className="flex items-center gap-2.5 min-w-0">
                            <Icon
                              className={`w-4 h-4 shrink-0 ${
                                isActive ? 'text-[#263B52]' : 'text-[#648EBA]'
                              }`}
                              aria-hidden="true"
                            />
                            {!collapsed && <span className="truncate">{item.label}</span>}
                          </span>
                          {!collapsed && item.to === '/notifications' && unreadCount > 0 && (
                            <span className="px-1.5 py-0.5 text-[10px] font-mono tabular-nums bg-[#C68E72] text-white rounded-full">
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

      {!collapsed && footer && (
        <div className="p-3 border-t border-[#D6CBB8] shrink-0 bg-[#E5D4B9]/40">{footer}</div>
      )}
    </div>
  );
}

/* ---------------- Mobile BottomTabBar ---------------- */
export function BottomTabBar({ onOpenDrawer }: { onOpenDrawer: () => void }) {
  const tabs = [
    { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
    { to: '/videos', label: 'Videos', icon: Film, end: false },
    { to: '/video-analysis', label: 'Analysis', icon: Video, end: false },
    { to: '/risk-map', label: 'Map', icon: MapIcon, end: false },
  ];

  return (
    <nav
      aria-label="Mobile primary navigation"
      className="lg:hidden fixed bottom-0 inset-x-0 z-40 bg-[#FFFFFF]/95 backdrop-blur-md border-t border-[#DCE5DC] px-2 py-1.5 grid grid-cols-5 gap-1"
    >
      {tabs.map((tab) => {
        const Icon = tab.icon;
        return (
          <NavLink
            key={tab.to}
            to={tab.to}
            end={tab.end}
            className={({ isActive }) =>
              `flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-2xl text-[10px] font-medium transition-colors ${
                isActive ? 'bg-[#DCEBDD] text-[#344B45]' : 'text-[#52645C] hover:text-[#344B45]'
              }`
            }
          >
            <Icon className="w-4 h-4" aria-hidden="true" />
            <span>{tab.label}</span>
          </NavLink>
        );
      })}
      <button
        type="button"
        onClick={onOpenDrawer}
        aria-label="More navigation routes"
        className="flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-2xl text-[10px] font-medium text-[#52645C] hover:text-[#344B45] hover:bg-[#EDF4EC] cursor-pointer"
      >
        <Menu className="w-4 h-4" aria-hidden="true" />
        <span>More</span>
      </button>
    </nav>
  );
}
