export { GeoWater, LEVELS, BREAKERS, QUALITY, SCENES } from './GeoWater.js';
export { GeoWaterElement, defineGeoWater } from './element.js';
export { Orbit, VIEWS } from './orbit.js';
import { defineGeoWater } from './element.js';
if (typeof customElements !== 'undefined') defineGeoWater();
