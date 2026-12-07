import React from 'react';
import { ILLUSTRATED_FONTS } from '../../tokens/natureIllustratedTokens';

interface IllustratedFooterProps {
  onStartScanning: () => void;
  onLogin: () => void;
  onHistory: () => void;
}

export const IllustratedFooter: React.FC<IllustratedFooterProps> = ({
  onStartScanning,
  onLogin,
  onHistory,
}) => {
  return (
    <footer className="bg-[#263B52] text-[#F1E9DC] border-t border-[#9DBDDD]/20 pt-14 pb-10 px-5 sm:px-8 lg:px-12">
      <div className="max-w-[1640px] w-full mx-auto grid grid-cols-1 md:grid-cols-12 gap-10 pb-10 border-b border-[#9DBDDD]/20">
        <div className="md:col-span-5 space-y-4">
          <div className="inline-flex items-center gap-2.5">
            <svg viewBox="0 0 36 36" className="w-8 h-8" aria-hidden="true">
              <rect width="36" height="36" rx="9" fill="#648EBA" />
              <circle cx="24" cy="11" r="4" fill="#E8B978" />
              <path d="M7 29 C14 22, 19 18, 30 17" fill="none" stroke="#F1E9DC" strokeWidth="3" strokeLinecap="round" />
            </svg>
            <span
              style={{ fontFamily: ILLUSTRATED_FONTS.heading }}
              className="text-lg font-bold tracking-tight text-[#F1E9DC]"
            >
              ROADSHOW <span className="text-[#9DBDDD]">2.0</span>
            </span>
          </div>
          <p className="text-sm leading-relaxed text-[#9DBDDD] max-w-sm">
            Every road has a story. Every journey deserves safety. Built for transparent surveillance analysis and civic road intelligence.
          </p>
        </div>

        <div className="md:col-span-4">
          <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#E8B978] mb-4">
            Navigation
          </h3>
          <div className="grid grid-cols-2 gap-y-2.5 gap-x-4 text-sm text-[#9DBDDD]">
            <a href="#hero" className="hover:text-[#F1E9DC] transition-colors">
              Home
            </a>
            <a href="#features" className="hover:text-[#F1E9DC] transition-colors">
              Features
            </a>
            <a href="#how-it-works" className="hover:text-[#F1E9DC] transition-colors">
              How It Works
            </a>
            <a href="#about" className="hover:text-[#F1E9DC] transition-colors">
              About
            </a>
            <button
              type="button"
              onClick={onHistory}
              className="text-left hover:text-[#F1E9DC] transition-colors cursor-pointer"
            >
              History
            </button>
            <button
              type="button"
              onClick={onStartScanning}
              className="text-left hover:text-[#F1E9DC] transition-colors cursor-pointer"
            >
              Start Scanning
            </button>
          </div>
        </div>

        <div className="md:col-span-3 space-y-3">
          <h3 className="text-xs font-semibold uppercase tracking-[0.14em] text-[#E8B978]">
            Workspace
          </h3>
          <button
            type="button"
            onClick={onLogin}
            className="inline-flex items-center px-5 py-2.5 rounded-full bg-[#648EBA] hover:bg-[#9DBDDD] hover:text-[#263B52] text-xs font-semibold text-[#FFFFFF] transition-colors cursor-pointer"
          >
            Login / Open Workspace
          </button>
          <p className="text-xs text-[#9DBDDD]/85 leading-relaxed">
            Smarter Roads. Safer Tomorrow.
          </p>
        </div>
      </div>

      <div className="max-w-[1640px] w-full mx-auto pt-6 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-[#9DBDDD]/85">
        <span>&copy; {new Date().getFullYear()} ROADSHOW 2.0 · IIT Bombay I-Hack Ideathon</span>
        <span className="font-medium text-[#E8B978]">
          Every road has a story. Every journey deserves safety.
        </span>
      </div>
    </footer>
  );
};
