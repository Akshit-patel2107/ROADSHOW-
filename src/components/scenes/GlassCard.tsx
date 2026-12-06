import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { TRANSITION_PRESETS } from '../../tokens/motionTokens';

export interface GlassCardProps extends React.HTMLAttributes<HTMLDivElement> {
  tone?: 'glass' | 'elevated' | 'sage' | 'forest';
  padding?: 'none' | 'sm' | 'md' | 'lg';
  interactive?: boolean;
}

const TONE_CLASSES: Record<NonNullable<GlassCardProps['tone']>, string> = {
  glass:
    'bg-[#FFFFFF]/88 backdrop-blur-[14px] border-[#DCE5DC] text-[#344B45] shadow-[0_10px_28px_-10px_rgba(52,75,69,0.1)]',
  elevated:
    'bg-[#FFFFFF]/95 backdrop-blur-[14px] border-[#DCE5DC] text-[#344B45] shadow-[0_14px_32px_-12px_rgba(52,75,69,0.12)]',
  sage:
    'bg-[#EDF4EC]/92 backdrop-blur-[14px] border-[#DCEBDD] text-[#344B45] shadow-[0_8px_22px_-10px_rgba(52,75,69,0.08)]',
  forest:
    'bg-[#DCEBDD]/92 backdrop-blur-[14px] border-[#B9D9CC] text-[#344B45] shadow-[0_12px_28px_-12px_rgba(57,139,120,0.16)]',
};

const PAD_CLASSES: Record<NonNullable<GlassCardProps['padding']>, string> = {
  none: 'p-0',
  sm: 'p-4 sm:p-5',
  md: 'p-5 sm:p-6',
  lg: 'p-6 sm:p-8',
};

export function GlassCard({
  tone = 'glass',
  padding = 'md',
  interactive = false,
  className = '',
  children,
  ...rest
}: GlassCardProps) {
  return (
    <div
      className={`rounded-[20px] sm:rounded-[22px] border ${TONE_CLASSES[tone]} ${PAD_CLASSES[padding]} ${
        interactive
          ? 'transition-all duration-[250ms] hover:-translate-y-0.5 hover:border-[#B9D9CC] hover:shadow-[0_14px_32px_-10px_rgba(57,139,120,0.16)]'
          : ''
      } ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
}

export function SceneTransition({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const prefersReducedMotion = useReducedMotion();
  return (
    <motion.div
      initial={prefersReducedMotion ? false : { opacity: 0.78, y: 10 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.04 }}
      transition={TRANSITION_PRESETS.scene}
      className={className}
    >
      {children}
    </motion.div>
  );
}
