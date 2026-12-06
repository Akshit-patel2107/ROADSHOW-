import { AlertOctagon, AlertTriangle, Info, ShieldCheck } from 'lucide-react';
import type { RiskCategory } from '../types/roadshadow';

const RISK_META: Record<
  RiskCategory,
  { colorClass: string; pillClass: string; Icon: typeof AlertOctagon; label: string }
> = {
  Critical: {
    colorClass: 'text-[#D64545]',
    pillClass: 'bg-[#FDF0F0] text-[#A82727] border-[#F3C4C4]',
    Icon: AlertOctagon,
    label: 'Critical risk',
  },
  High: {
    colorClass: 'text-[#D96B27]',
    pillClass: 'bg-[#FDF3EC] text-[#A74B12] border-[#F3D2BA]',
    Icon: AlertTriangle,
    label: 'High risk',
  },
  Medium: {
    colorClass: 'text-[#C68A12]',
    pillClass: 'bg-[#FCF7E8] text-[#8E6108] border-[#EDD89E]',
    Icon: Info,
    label: 'Medium risk',
  },
  Low: {
    colorClass: 'text-[#237A4B]',
    pillClass: 'bg-[#ECF6EF] text-[#1D643D] border-[#BEDCC8]',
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
      return '#D64545';
    case 'High':
      return '#D96B27';
    case 'Medium':
      return '#C68A12';
    case 'Low':
      return '#237A4B';
  }
}
