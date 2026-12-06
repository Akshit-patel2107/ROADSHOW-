import windChimeImg from '../../assets/scenes/wind-chime.webp';

export interface WindChimeProps {
  className?: string;
  reducedMotion?: boolean;
}

export function WindChime({ className = '', reducedMotion = false }: WindChimeProps) {
  return (
    <div
      aria-hidden="true"
      className={`pointer-events-none select-none ${
        reducedMotion ? '' : 'rs-wind-chime-sway'
      } ${className}`}
    >
      <img
        src={windChimeImg}
        alt=""
        width={160}
        height={320}
        decoding="async"
        className="w-full h-auto drop-shadow-[0_8px_14px_rgba(15,61,46,0.18)]"
      />
    </div>
  );
}
