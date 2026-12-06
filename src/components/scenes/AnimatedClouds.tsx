import movingCloudsImg from '../../assets/scenes/moving-clouds.webp';

export interface AnimatedCloudsProps {
  className?: string;
  opacity?: number;
  durationSec?: number;
  reducedMotion?: boolean;
  layerRef?: React.Ref<HTMLDivElement>;
}

export function AnimatedClouds({
  className = '',
  opacity = 0.72,
  durationSec = 32,
  reducedMotion = false,
  layerRef,
}: AnimatedCloudsProps) {
  return (
    <div
      ref={layerRef}
      aria-hidden="true"
      className={`pointer-events-none select-none overflow-hidden ${className}`}
      style={{ opacity }}
    >
      <img
        src={movingCloudsImg}
        alt=""
        decoding="async"
        className={`w-[114%] max-w-none -ml-[7%] h-auto object-contain ${
          reducedMotion ? '' : 'rs-cloud-drift'
        }`}
        style={reducedMotion ? undefined : { animationDuration: `${durationSec}s` }}
      />
    </div>
  );
}
