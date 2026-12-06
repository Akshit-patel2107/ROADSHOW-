import React, { useEffect, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Info,
  Loader2,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';

/* ---------------- Button ---------------- */
export type ButtonVariant = 'primary' | 'forest' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  loadingLabel?: string;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'bg-[#B6F03C] hover:bg-[#A7E22E] text-[#0F3D2E] font-medium border border-[#9FD72C] shadow-[0_2px_10px_-2px_rgba(15,61,46,0.16)]',
  forest:
    'bg-[#0F3D2E] hover:bg-[#16523F] text-[#FFFFFF] font-medium border border-[#0F3D2E] shadow-xs',
  secondary:
    'bg-[#FFFFFF] hover:bg-[#E4ECE0]/70 text-[#202822] font-medium border border-[#DCE5D9]',
  ghost:
    'bg-transparent hover:bg-[#E4ECE0]/60 text-[#202822] font-medium border border-transparent',
  danger:
    'bg-[#FDF0F0] hover:bg-[#F9DADA] text-[#B92D2D] font-medium border border-[#F3C4C4]',
};

const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: 'h-8 px-3.5 text-xs gap-1.5',
  md: 'h-10 px-5 text-sm gap-2',
  lg: 'h-12 px-6 text-sm gap-2.5',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  loading = false,
  loadingLabel,
  leftIcon,
  rightIcon,
  disabled,
  className = '',
  children,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center rounded-full transition-all duration-200 whitespace-nowrap select-none cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed active:scale-[0.98] ${BUTTON_VARIANTS[variant]} ${BUTTON_SIZES[size]} ${className}`}
      {...rest}
    >
      {loading ? (
        <>
          <Loader2 className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
          <span>{loadingLabel || children}</span>
        </>
      ) : (
        <>
          {leftIcon && <span className="shrink-0 flex items-center">{leftIcon}</span>}
          <span>{children}</span>
          {rightIcon && <span className="shrink-0 flex items-center">{rightIcon}</span>}
        </>
      )}
    </button>
  );
}

/* ---------------- Card ---------------- */
export interface CardProps extends React.HTMLAttributes<HTMLDivElement> {
  tone?: 'white' | 'sage' | 'forest' | 'dark';
  padding?: 'none' | 'sm' | 'md' | 'lg';
  interactive?: boolean;
}

const CARD_TONES: Record<NonNullable<CardProps['tone']>, string> = {
  white: 'bg-[#FFFFFF] border-[#DCE5D9] text-[#202822]',
  sage: 'bg-[#E4ECE0]/70 border-[#DCE5D9] text-[#202822]',
  forest: 'bg-[#0F3D2E] border-[#1A4E3C] text-[#FFFFFF]',
  dark: 'bg-[#0B1712] border-[#1B3328] text-[#F4F7F1]',
};

const CARD_PADDINGS: Record<NonNullable<CardProps['padding']>, string> = {
  none: 'p-0',
  sm: 'p-4',
  md: 'p-6',
  lg: 'p-7 sm:p-8',
};

export function Card({
  tone = 'white',
  padding = 'md',
  interactive = false,
  className = '',
  children,
  ...rest
}: CardProps) {
  return (
    <div
      className={`rounded-[24px] border shadow-[0_2px_10px_-2px_rgba(15,61,46,0.04)] ${CARD_TONES[tone]} ${CARD_PADDINGS[padding]} ${
        interactive
          ? 'transition-all duration-200 hover:border-[#A9BDA8] hover:shadow-[0_12px_28px_-8px_rgba(15,61,46,0.09)]'
          : ''
      } ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}

/* ---------------- StatCard ---------------- */
export type SemanticTone = 'critical' | 'high' | 'medium' | 'low' | 'forest' | 'neutral';

export interface StatCardProps {
  label: string;
  value: number | string;
  helper?: string;
  tone?: SemanticTone;
  icon?: React.ReactNode;
  animateCount?: boolean;
  onClick?: () => void;
}

const STAT_TONE_BAR: Record<SemanticTone, string> = {
  critical: 'bg-[#D64545]',
  high: 'bg-[#D96B27]',
  medium: 'bg-[#C68A12]',
  low: 'bg-[#237A4B]',
  forest: 'bg-[#0F3D2E]',
  neutral: 'bg-[#527B61]',
};

export function StatCard({
  label,
  value,
  helper,
  tone = 'forest',
  icon,
  animateCount = true,
  onClick,
}: StatCardProps) {
  const numericVal = typeof value === 'number' && Number.isFinite(value) ? value : null;
  const [displayNum, setDisplayNum] = useState<number>(numericVal ?? 0);

  useEffect(() => {
    if (numericVal === null) return;
    if (
      !animateCount ||
      (typeof window !== 'undefined' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches)
    ) {
      setDisplayNum(numericVal);
      return;
    }
    const start = 0;
    const duration = 520;
    const t0 = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      const p = Math.min(1, (now - t0) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setDisplayNum(Math.round(start + (numericVal - start) * eased));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [numericVal, animateCount]);

  const content = (
    <div className="rounded-[22px] bg-[#FFFFFF] border border-[#DCE5D9] p-5 shadow-[0_2px_10px_-2px_rgba(15,61,46,0.04)] transition-all duration-200 hover:border-[#A9BDA8] flex flex-col justify-between h-full">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium uppercase tracking-[0.1em] text-[#727D73]">
          {label}
        </span>
        {icon ? (
          <span className="w-8 h-8 rounded-full bg-[#E4ECE0]/80 text-[#0F3D2E] flex items-center justify-center shrink-0">
            {icon}
          </span>
        ) : (
          <span className={`w-2 h-2 rounded-full shrink-0 ${STAT_TONE_BAR[tone]}`} aria-hidden="true" />
        )}
      </div>
      <div className="mt-4">
        <p className="text-3xl sm:text-[34px] font-normal tracking-tight text-[#202822] tabular-nums leading-none">
          {numericVal !== null ? displayNum.toLocaleString() : value}
        </p>
        {helper && (
          <p className="text-xs text-[#727D73] mt-2 leading-snug">{helper}</p>
        )}
      </div>
    </div>
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className="text-left w-full h-full cursor-pointer">
        {content}
      </button>
    );
  }
  return content;
}

/* ---------------- Chip ---------------- */
export interface ChipProps {
  children: React.ReactNode;
  tone?: SemanticTone;
  icon?: React.ReactNode;
  className?: string;
}

const CHIP_TONES: Record<SemanticTone, string> = {
  critical: 'bg-[#FDF0F0] text-[#A82727] border-[#F3C4C4]',
  high: 'bg-[#FDF3EC] text-[#A74B12] border-[#F3D2BA]',
  medium: 'bg-[#FCF7E8] text-[#8E6108] border-[#EDD89E]',
  low: 'bg-[#ECF6EF] text-[#1D643D] border-[#BEDCC8]',
  forest: 'bg-[#0F3D2E] text-[#FFFFFF] border-[#0F3D2E]',
  neutral: 'bg-[#E4ECE0] text-[#202822] border-[#DCE5D9]',
};

export function Chip({ children, tone = 'neutral', icon, className = '' }: ChipProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full border text-xs font-medium whitespace-nowrap ${CHIP_TONES[tone]} ${className}`}
    >
      {icon && <span className="shrink-0 flex items-center">{icon}</span>}
      <span>{children}</span>
    </span>
  );
}

/* ---------------- StatusIndicator (Non-color-only accessible badge) ---------------- */
export function StatusIndicator({
  tone,
  label,
}: {
  tone: SemanticTone;
  label: string;
}) {
  const Icon =
    tone === 'critical'
      ? AlertOctagon
      : tone === 'high'
        ? AlertTriangle
        : tone === 'medium'
          ? Info
          : tone === 'low'
            ? ShieldCheck
            : CheckCircle2;

  return (
    <Chip tone={tone} icon={<Icon className="w-3.5 h-3.5" aria-hidden="true" />}>
      {label}
    </Chip>
  );
}

/* ---------------- PageHeader ---------------- */
export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-1">
      <div className="space-y-1.5 min-w-0">
        {eyebrow && (
          <p className="text-[11px] font-medium uppercase tracking-[0.12em] text-[#527B61]">
            {eyebrow}
          </p>
        )}
        <h1 className="text-[26px] sm:text-[32px] font-normal tracking-tight text-[#202822] leading-[1.15]">
          {title}
        </h1>
        {description && (
          <p className="text-sm text-[#727D73] max-w-2xl leading-relaxed">{description}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2.5 shrink-0">{actions}</div>}
    </div>
  );
}

/* ---------------- SearchBar ---------------- */
export function SearchBar({
  value,
  onChange,
  placeholder = 'Search...',
  ariaLabel = 'Search',
  className = '',
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  className?: string;
}) {
  return (
    <div className={`relative ${className}`}>
      <Search
        className="w-4 h-4 text-[#727D73] absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none"
        aria-hidden="true"
      />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className="w-full h-10 bg-[#FFFFFF] border border-[#DCE5D9] rounded-full pl-10 pr-4 text-sm text-[#202822] placeholder:text-[#727D73] focus:outline-none focus:border-[#0F3D2E] focus:ring-2 focus:ring-[#0F3D2E]/15 transition-colors"
      />
    </div>
  );
}

/* ---------------- EmptyState ---------------- */
export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon?: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <Card tone="white" padding="lg" className="text-center max-w-xl mx-auto">
      {icon && (
        <div className="w-12 h-12 rounded-full bg-[#E4ECE0] text-[#0F3D2E] flex items-center justify-center mx-auto mb-4">
          {icon}
        </div>
      )}
      <h3 className="text-lg font-medium text-[#202822]">{title}</h3>
      <p className="text-sm text-[#727D73] mt-2 leading-relaxed">{description}</p>
      {action && <div className="mt-5 flex justify-center gap-3 flex-wrap">{action}</div>}
    </Card>
  );
}

/* ---------------- LoadingSkeleton ---------------- */
export function LoadingSkeleton({
  rows = 3,
  className = '',
}: {
  rows?: number;
  className?: string;
}) {
  return (
    <div className={`space-y-3 ${className}`} aria-busy="true" aria-label="Loading content">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="rs-skeleton h-14 w-full rounded-[16px]" />
      ))}
    </div>
  );
}

/* ---------------- Modal ---------------- */
export function Modal({
  open,
  onClose,
  title,
  subtitle,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true">
      <div className="fixed inset-0 bg-[#0F3D2E]/35 backdrop-blur-xs" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 w-full max-w-lg rounded-[26px] bg-[#FFFFFF] border border-[#DCE5D9] shadow-xl p-6 space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-medium text-[#202822]">{title}</h2>
            {subtitle && <p className="text-xs text-[#727D73] mt-0.5">{subtitle}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="w-8 h-8 rounded-full bg-[#E4ECE0]/70 hover:bg-[#E4ECE0] text-[#202822] flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div>{children}</div>
        {footer && <div className="pt-2 flex justify-end gap-2.5 flex-wrap">{footer}</div>}
      </div>
    </div>
  );
}
