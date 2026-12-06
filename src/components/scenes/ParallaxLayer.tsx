import React from 'react';

export interface ParallaxLayerProps {
  children: React.ReactNode;
  className?: string;
  zIndex?: number;
  layerRef?: React.Ref<HTMLDivElement>;
  style?: React.CSSProperties;
}

/**
 * GPU-composited container for scroll-driven GSAP or CSS transforms.
 * Avoids layout-triggering CSS properties by restricting changes to transform/opacity.
 */
export function ParallaxLayer({
  children,
  className = '',
  zIndex = 0,
  layerRef,
  style,
}: ParallaxLayerProps) {
  return (
    <div
      ref={layerRef}
      style={{ zIndex, ...style }}
      className={`pointer-events-none will-change-transform ${className}`}
    >
      {children}
    </div>
  );
}
