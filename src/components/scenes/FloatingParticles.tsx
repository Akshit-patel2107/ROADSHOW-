const DESKTOP_PARTICLES = [
  { left: '12%', top: '26%', size: 5, duration: 7.5, delay: 0.2 },
  { left: '24%', top: '42%', size: 4, duration: 9.2, delay: 1.1 },
  { left: '36%', top: '18%', size: 6, duration: 10.4, delay: 0.6 },
  { left: '49%', top: '34%', size: 4, duration: 8.1, delay: 2.3 },
  { left: '61%', top: '22%', size: 5, duration: 11.2, delay: 0.9 },
  { left: '74%', top: '38%', size: 6, duration: 7.8, delay: 1.8 },
  { left: '84%', top: '24%', size: 4, duration: 9.6, delay: 0.4 },
  { left: '91%', top: '48%', size: 5, duration: 10.8, delay: 2.0 },
];

export interface FloatingParticlesProps {
  count?: number;
  tone?: 'sunlight' | 'golden' | 'sage';
  reducedMotion?: boolean;
  className?: string;
}

const TONE_CLASS: Record<NonNullable<FloatingParticlesProps['tone']>, string> = {
  sunlight: 'bg-[#FFF9D6] shadow-[0_0_10px_rgba(246,201,69,0.55)]',
  golden: 'bg-[#F8D47A] shadow-[0_0_10px_rgba(232,168,91,0.55)]',
  sage: 'bg-[#E4ECE0] shadow-[0_0_8px_rgba(169,189,168,0.45)]',
};

export function FloatingParticles({
  count = 8,
  tone = 'sunlight',
  reducedMotion = false,
  className = '',
}: FloatingParticlesProps) {
  if (reducedMotion || count <= 0) return null;
  const active = DESKTOP_PARTICLES.slice(0, Math.min(count, DESKTOP_PARTICLES.length));

  return (
    <div aria-hidden="true" className={`pointer-events-none absolute inset-0 overflow-hidden ${className}`}>
      {active.map((p, idx) => (
        <span
          key={idx}
          className={`rs-particle-float absolute rounded-full ${TONE_CLASS[tone]}`}
          style={{
            left: p.left,
            top: p.top,
            width: `${p.size}px`,
            height: `${p.size}px`,
            animationDuration: `${p.duration}s`,
            animationDelay: `${p.delay}s`,
          }}
        />
      ))}
    </div>
  );
}
