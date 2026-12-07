import React, { useEffect, useState } from 'react';
import { Menu, X } from 'lucide-react';
import { ILLUSTRATED_FONTS } from '../../tokens/natureIllustratedTokens';

interface IllustratedNavbarProps {
  onStartScanning: () => void;
  onLogin: () => void;
  onHistory: () => void;
  isAuthenticated: boolean;
}

export const IllustratedNavbar: React.FC<IllustratedNavbarProps> = ({
  onStartScanning,
  onLogin,
  onHistory,
  isAuthenticated,
}) => {
  const [scrolled, setScrolled] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 36);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const links = [
    { label: 'Home', href: '#hero' },
    { label: 'Features', href: '#features' },
    { label: 'How It Works', href: '#how-it-works' },
    { label: 'About', href: '#about' },
  ];

  return (
    <header
      className={`fixed top-0 inset-x-0 z-50 transition-all duration-300 ${
        scrolled
          ? 'bg-[#F1E9DC]/94 backdrop-blur-md border-b border-[#D6CBB8] shadow-xs'
          : 'bg-[#F1E9DC]/55 backdrop-blur-sm border-b border-[#263B52]/10'
      }`}
    >
      <div className="max-w-[1640px] w-full mx-auto px-5 sm:px-8 lg:px-12 h-16 sm:h-[74px] flex items-center justify-between gap-4">
        {/* Custom Vector Emblem + Brand */}
        <a
          href="#hero"
          className="inline-flex items-center gap-2.5 text-[#263B52] hover:opacity-85 transition-opacity"
        >
          <svg
            viewBox="0 0 36 36"
            className="w-9 h-9 shrink-0"
            aria-hidden="true"
          >
            <rect width="36" height="36" rx="10" fill="#263B52" />
            <circle cx="24" cy="11" r="4" fill="#E8B978" />
            <path
              d="M6 28 C12 22, 16 17, 30 16"
              fill="none"
              stroke="#9DBDDD"
              strokeWidth="2.5"
              strokeLinecap="round"
            />
            <path
              d="M11 32 C16 25, 20 20, 31 19"
              fill="none"
              stroke="#E5D4B9"
              strokeWidth="3"
              strokeLinecap="round"
            />
          </svg>
          <span
            style={{ fontFamily: ILLUSTRATED_FONTS.heading }}
            className="text-lg font-bold tracking-tight text-[#263B52]"
          >
            ROADSHOW <span className="text-[#648EBA]">2.0</span>
          </span>
        </a>

        {/* Navigation Links */}
        <nav className="hidden lg:flex items-center gap-7" aria-label="Primary navigation">
          {links.map((item) => (
            <a
              key={item.href}
              href={item.href}
              className="text-sm font-medium text-[#263B52]/85 hover:text-[#263B52] transition-colors"
            >
              {item.label}
            </a>
          ))}
          <button
            type="button"
            onClick={onHistory}
            className="text-sm font-medium text-[#263B52]/85 hover:text-[#263B52] transition-colors cursor-pointer"
          >
            History
          </button>
        </nav>

        {/* Actions */}
        <div className="hidden lg:flex items-center gap-3">
          <button
            type="button"
            onClick={onLogin}
            className="px-4 py-2 text-sm font-semibold text-[#263B52] hover:bg-[#E5D4B9]/70 rounded-full border border-[#263B52]/25 transition-colors cursor-pointer"
          >
            {isAuthenticated ? 'Workspace' : 'Login'}
          </button>
          <button
            type="button"
            onClick={onStartScanning}
            className="px-5 py-2.5 text-sm font-semibold bg-[#263B52] hover:bg-[#1C2C3E] text-[#F1E9DC] rounded-full shadow-xs transition-all cursor-pointer"
          >
            Start Scanning
          </button>
        </div>

        {/* Mobile Menu Trigger */}
        <button
          type="button"
          onClick={() => setMobileOpen((prev) => !prev)}
          className="lg:hidden p-2 rounded-xl border border-[#263B52]/25 bg-[#F1E9DC]/90 text-[#263B52]"
          aria-expanded={mobileOpen}
          aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
        >
          {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </button>
      </div>

      {/* Mobile Dropdown */}
      {mobileOpen && (
        <div className="lg:hidden bg-[#F1E9DC] border-b border-[#D6CBB8] px-5 py-5 space-y-4 shadow-md">
          <div className="flex flex-col gap-3">
            {links.map((item) => (
              <a
                key={item.href}
                href={item.href}
                onClick={() => setMobileOpen(false)}
                className="text-sm font-medium text-[#263B52] py-1"
              >
                {item.label}
              </a>
            ))}
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                onHistory();
              }}
              className="text-left text-sm font-medium text-[#263B52] py-1"
            >
              History
            </button>
          </div>

          <div className="pt-3 border-t border-[#D6CBB8] grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                onLogin();
              }}
              className="py-2.5 px-4 text-sm font-semibold text-[#263B52] border border-[#263B52]/25 rounded-full text-center"
            >
              {isAuthenticated ? 'Workspace' : 'Login'}
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileOpen(false);
                onStartScanning();
              }}
              className="py-2.5 px-4 text-sm font-semibold bg-[#263B52] text-[#F1E9DC] rounded-full text-center"
            >
              Start Scanning
            </button>
          </div>
        </div>
      )}
    </header>
  );
};
