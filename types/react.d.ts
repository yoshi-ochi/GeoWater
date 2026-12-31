// JSX types for <geo-water>. Add `import type {} from 'geowater/react'` once in your project.
import type { DetailedHTMLProps, HTMLAttributes } from 'react';
import type { GeoWaterAttributes, GeoWaterElement } from './index.js';

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'geo-water': DetailedHTMLProps<HTMLAttributes<GeoWaterElement>, GeoWaterElement> & GeoWaterAttributes;
    }
  }
}
