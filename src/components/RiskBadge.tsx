import { AlertOctagon, AlertTriangle, Info, ShieldCheck } from 'lucide-react';
import type { RiskCategory } from '../types/roadshadow';

const RISK_META: Record<
  RiskCategory,
  { colorClass: string; pillClass: string; Icon: typeof AlertOctagon; label: string }
> = {
  Critical: {
    colorClass: 'text-[#D97868]',
    pillClass: 'bg-[#FDF0EE] text-[#8D3326] border-[#ECB8AF]',
    Icon: AlertOctagon,
    label: 'Critical risk',
  },
  High: {
    colorClass: 'text-[#D97868]',
    pillClass: 'bg-[#FDF4F1] text-[#9B4132] border-[#F2CFC7]',
    Icon: AlertTriangle,
    label: 'High risk',
  },
  Medium: {
    colorClass: 'text-[#7A5810]',
    pillClass: 'bg-[#FEF9EC] text-[#7A5810] border-[#F2DC9F]',
    Icon: Info,
    label: 'Warning risk',
  },
  Low: {
    colorClass: 'text-[#398B78]',
    pillClass: 'bg-[#EDF6F3] text-[#2B6C5D] border-[#B9D9CC]',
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
