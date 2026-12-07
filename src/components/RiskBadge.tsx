import { AlertOctagon, AlertTriangle, Info, ShieldCheck } from 'lucide-react';
import type { RiskCategory } from '../types/roadshadow';

const RISK_META: Record<
  RiskCategory,
  { colorClass: string; pillClass: string; Icon: typeof AlertOctagon; label: string }
> = {
  Critical: {
    colorClass: 'text-[#C66A58]',
    pillClass: 'bg-[#FCEEEA] text-[#853123] border-[#E5B7AB]',
    Icon: AlertOctagon,
    label: 'Critical risk',
  },
  High: {
    colorClass: 'text-[#C68E72]',
    pillClass: 'bg-[#FAF0EB] text-[#82462D] border-[#E3C0AF]',
    Icon: AlertTriangle,
    label: 'High risk',
  },
  Medium: {
    colorClass: 'text-[#D99A55]',
    pillClass: 'bg-[#FCF4E6] text-[#82521D] border-[#EAD0A6]',
    Icon: Info,
    label: 'Warning risk',
  },
  Low: {
    colorClass: 'text-[#789B83]',
    pillClass: 'bg-[#EDF4EE] text-[#2F553C] border-[#BDD2C2]',
    Icon: ShieldCheck,
    label: 'Safe · Low risk',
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
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-xs font-medium whitespace-nowrap ${pillClass}`}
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
      return '#D97868';
    case 'High':
      return '#D97868';
    case 'Medium':
      return '#E9B94D';
    case 'Low':
      return '#398B78';
  }
}
