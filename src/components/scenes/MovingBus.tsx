import movingBusImg from '../../assets/scenes/moving-bus.webp';

export interface MovingBusProps {
  className?: string;
  busRef?: React.Ref<HTMLDivElement>;
  reducedMotion?: boolean;
}

/**
 * Hand-painted yellow countryside transit bus riding the scenic road horizon.
 * Responds to GSAP ScrollTrigger horizontal travel via `busRef`.
 */
export function MovingBus({ className = '', busRef, reducedMotion = false }: MovingBusProps) {
  return (
    <div
      ref={busRef}
      aria-hidden="true"
      className={`pointer-events-none select-none will-change-transform ${className}`}
    >
      <div className={reducedMotion ? '' : 'rs-bus-suspension'}>
        <img
          src={movingBusImg}
          alt=""
          width={520}
          height={240}
          decoding="async"
          className="w-full h-auto drop-shadow-[0_10px_18px_rgba(15,61,46,0.28)]"
        />
      </div>
    </div>
  );
}
