import { useEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import 'geowater';
import type { GeoWaterAttributes, GeoWaterElement, Terrain } from 'geowater';
import type {} from 'geowater/react';

type Props = Omit<GeoWaterAttributes, 'terrain'> & {
  /** Keep functions and grids stable (module scope or useMemo): a new one rebuilds the ground */
  terrain?: Terrain | string | null;
  onReady?: (el: GeoWaterElement) => void;
  onError?: (error: unknown) => void;
  onStill?: (still: boolean) => void;
  style?: CSSProperties;
  className?: string;
  /** Shown while loading and on devices that cannot draw the water */
  children?: ReactNode;
};

export function Shore({ terrain = null, onReady, onError, onStill, children, ...attributes }: Props) {
  const ref = useRef<GeoWaterElement>(null);
  const on = useRef({ onReady, onError, onStill });
  useEffect(() => {
    on.current = { onReady, onError, onStill };
  });

  useEffect(() => {
    const el = ref.current!;
    const ready = () => {
      on.current.onReady?.(el);
      on.current.onStill?.(el.still);
    };
    const error = (e: CustomEvent<unknown>) => on.current.onError?.(e.detail);
    const motion = (e: CustomEvent<{ still: boolean }>) => on.current.onStill?.(e.detail.still);
    if (el.water) ready();
    el.addEventListener('geowater-ready', ready);
    el.addEventListener('geowater-error', error);
    el.addEventListener('geowater-motion', motion);
    return () => {
      el.removeEventListener('geowater-ready', ready);
      el.removeEventListener('geowater-error', error);
      el.removeEventListener('geowater-motion', motion);
    };
  }, []);

  // A property, not an attribute: functions and grids cannot be written as text
  useEffect(() => {
    if (ref.current!.terrain !== terrain) ref.current!.terrain = terrain;
  }, [terrain]);

  return (
    <geo-water ref={ref} {...attributes}>
      {children}
    </geo-water>
  );
}
