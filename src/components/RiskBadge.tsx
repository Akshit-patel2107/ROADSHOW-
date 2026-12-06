import { AlertOctagon, AlertTriangle, Info, ShieldCheck } from 'lucide-react';
import type { RiskCategory } from '../types/roadshadow';

const RISK_META: Record<
  RiskCategory,
  { colorClass: string; pillClass: string; Icon: typeof AlertOctagon; label: string }
> = {
  Critical: {
    colorClass: 'text-[#DC5555]',
    pillClass: 'bg-[#DC5555]/10 text-[#DC5555] border-[#DC5555]/25',
    Icon: AlertOctagon,
    label: 'Critical risk',
  },
  High: {
    colorClass: 'text-[#F28C38]',
    pillClass: 'bg-[#F28C38]/12 text-[#C86512] border-[#F28C38]/30',
    Icon: AlertTriangle,
    label: 'High risk',
  },
  Medium: {
    colorClass: 'text-[#C67F14]',
    pillClass: 'bg-[#E8A23B]/15 text-[#9B630C] border-[#E8A23B]/35',
    Icon: Info,
    label: 'Medium risk',
  },
  Low: {
    colorClass: 'text-[#279B69]',
    pillClass: 'bg-[#279B69]/10 text-[#1E7C53] border-[#279B69]/30',
    Icon: ShieldCheck,
    label: 'Low risk',
  },
};

export function RiskIndicator({
  category,
  score,
  compact = false,
}: {
  category: RiskCategory;
  score?: number;
  compact?: boolean;
}) {
  const { pillClass, Icon, label } = RISK_META[category];
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-xs font-medium whitespace-nowrap ${pillClass}`}
      aria-label={score !== undefined ? `${label}, provisional score ${score} of 100` : label}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{compact ? category : label}</span>
      {score !== undefined && (
        <span className="font-mono tabular-nums opacity-85">· {score}/100</span>
      )}
    </span>
  );
}

export function getRiskColorHex(category: RiskCategory): string {
  switch (category) {
    case 'Critical':
      return '#DC5555';
    case 'High':
      return '#F28C38';
    case 'Medium':
      return '#E8A23B';
    case 'Low':
      return '#279B69';
  }
}
