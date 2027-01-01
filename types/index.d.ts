import type { Camera, Group, WebGLRenderer } from 'three';

export type SceneName = 'sand' | 'rock';
/** 1 = small, 2 = medium, 3 = rough */
export type Level = 1 | 2 | 3;
export type Quality = 'low' | 'medium' | 'high';
export type BreakerName = 'spilling' | 'plunging' | 'collapsing' | 'surging';
export type Floats = 'none' | 'duck' | 'wood' | 'both';
export type Foam = 'half' | 'bubble' | 'cream';
export type Settle = 'patch' | 'net';
export type MeshMode = 'none' | 'split' | 'lens' | 'all';
export type PlanktonName = 'green' | 'diatom' | 'red' | 'milky';
export type RiverName = 'clay' | 'red' | 'gray' | 'humic';
export type Hex = `#${string}`;
export type ViewName = 'oblique' | 'shore' | 'top' | 'low' | 'close' | 'sea' | 'under' | 'split' | 'section' | 'wall';

/** Heights in metres over the 2 m x 2 m patch. Column 0 is offshore (x = -1), row 0 is z = -1. */
export interface TerrainGrid {
  data: ArrayLike<number>;
  width: number;
  height: number;
  /** height = data * scale + offset. Defaults: 1 and 0 */
  scale?: number;
  offset?: number;
}
/**
 * Height in metres at (x, z), with mean sea level at 0. x runs from -1.25 (offshore, hidden) to 1 (land), z from -1 to 1.
 * Heights are limited to -0.36..0.40 m. Water wraps around in z, so mismatched z edges are blended over 15 cm.
 */
export type TerrainFunction = (x: number, z: number) => number;
export type Terrain = TerrainFunction | TerrainGrid;
export interface TerrainInfo {
  min: number;
  max: number;
  /** Mean beach slope around the waterline; it decides how waves break */
  slope: number;
  /** x of the mean waterline, metres */
  shore: number;
  /** Largest height mismatch between the two z edges before blending, metres */
  seam: number;
  /** True if some heights were outside the allowed range */
  clamped: boolean;
}
export const TERRAIN_LIMITS: { min: number; max: number };
/** Read a greyscale height image: black = min metres, white = max metres, left = offshore. Defaults: -0.25 and 0.15 */
export function loadTerrain(url: string, range?: { min?: number; max?: number }): Promise<TerrainGrid>;

export interface GeoWaterOptions {
  scene?: SceneName;
  level?: Level;
  quality?: Quality;
  /** Breaker type, or a surf-similarity number from 0.3 to 5. null picks the natural type for the level */
  breaker?: BreakerName | number | null;
  terrain?: Terrain | null;
  /** Strength of the natural detail added to your terrain, 0..1. Default 1 */
  terrainDetail?: number;
  seed?: number;
  /** Draw the cut sides of the block. Default true */
  walls?: boolean;
  /** Water clarity, 0..1. Default 0.6 */
  clarity?: number;
  /** How easily sand is stirred up, 0..3. Default 1 */
  sediment?: number;
  /** Viscosity relative to sea water. Default 1 */
  viscosity?: number;
  exposure?: number;
  cloud?: number;
  /** Degrees */
  sunAzimuth?: number;
  sunElevation?: number;
  /** Ducks and driftwood that drift with the water */
  floats?: Floats;
  /** Seaweed on the rocky reef. Default true */
  weed?: boolean;
  foam?: Foam;
  settle?: Settle;
  /** 0..1 */
  plankton?: number;
  planktonColor?: PlanktonName | Hex;
  /** 0..1 */
  river?: number;
  riverColor?: RiverName | Hex;
}

export interface MurkInfo {
  name: string;
  /** mg/m3 for plankton, mg/L for river water */
  amount: number;
  swatch: string;
}

/** The water patch as a three.js object. Needs WebGL2 with EXT_color_buffer_float. */
export class GeoWater extends Group {
  constructor(renderer: WebGLRenderer, options?: GeoWaterOptions);
  /** Compiles shaders in parallel first, so the page does not freeze */
  static create(renderer: WebGLRenderer, options?: GeoWaterOptions): Promise<GeoWater>;
  readonly opts: Readonly<GeoWaterOptions>;
  /** Simulated seconds since the last reset */
  readonly time: number;
  /** Internal render scale, 0..1 */
  resolution: number;
  readonly sceneName: SceneName;
  /** Summary of your terrain, or null for the built-in one */
  readonly terrain: TerrainInfo | null;
  readonly turbidity: { plankton: MurkInfo; river: MurkInfo; visibility: number };
  /** Advance by dt seconds and prepare the textures for this camera. Call once per frame before rendering */
  update(dt: number, camera?: Camera): void;
  setView(camera: Camera): void;
  /** With WebGPU this can freeze the page for seconds unless `prepare({ scene })` has finished. On the tag, set the `scene` attribute instead */
  setScene(name: SceneName): this;
  /** Use your own terrain; null returns to the built-in one. Throws on unusable input and keeps the current terrain */
  setTerrain(source: Terrain | null, options?: { detail?: number }): this;
  setLevel(level: Level): this;
  setBreaker(breaker: BreakerName | number | null): this;
  setSun(azimuth: number, elevation: number): this;
  setClarity(clarity: number): this;
  setViscosity(ratio: number): this;
  setSediment(strength: number): this;
  setPlankton(amount: number | null, color?: PlanktonName | Hex): this;
  setRiver(amount: number | null, color?: RiverName | Hex): this;
  setFloats(kind: Floats): this;
  setWeed(on: boolean): this;
  /** Overall brightness, 0.1..2. Default 0.62 */
  setExposure(value: number): this;
  setFoam(kind: Foam): this;
  setSettle(kind: Settle): this;
  setWalls(on: boolean): this;
  /**
   * Compute and draw only every 2nd (or 3rd) 60 Hz frame, spread that work over the frames, and fill in the frames between
   * from the flow of the water and the camera. Roughly halves the work per frame. `<geo-water>` turns this on by itself when needed
   */
  setTween(every: boolean | 2 | 3): this;
  setMesh(mode: MeshMode): this;
  /** Where the wireframe comparison is centred: (0, 0) bottom left, (1, 1) top right */
  meshAt(x: number, y: number): this;
  /** Ground height in metres at (x, z). Reads back from the GPU after a terrain change */
  groundAt(x: number, z: number): number;
  preload(options?: { under?: boolean }): Promise<void>;
  /** With WebGPU, compiles in the background what the next settings need; null when nothing is missing. The tag does this by itself */
  prepare(next: { scene?: SceneName; floats?: Floats; murk?: boolean; terrain?: boolean; mesh?: MeshMode }): Promise<void> | null;
  reset(): this;
  dispose(): void;
}

export interface GeoWaterStats {
  fps: number;
  ms: number;
  /** Internal resolution in use, 0.55–1 */
  scale?: number;
  /** Frames per second that were really computed. Lower than `fps` while in-between frames are being filled in */
  made?: number;
}
export interface GeoWaterElementEventMap extends HTMLElementEventMap {
  'geowater-ready': CustomEvent<null>;
  /** The water cannot be drawn here, or the terrain image could not be read */
  'geowater-error': CustomEvent<unknown>;
  'geowater-stats': CustomEvent<GeoWaterStats>;
  /** The reduced-motion state changed */
  'geowater-motion': CustomEvent<{ still: boolean }>;
  /** The `scene` attribute took effect. With WebGPU the old scene keeps running until the new one is ready */
  'geowater-scene': CustomEvent<{ scene: SceneName }>;
}
/** The `<geo-water>` tag */
export class GeoWaterElement extends HTMLElement {
  /** Resolves when the first frame can be drawn; rejects if the device is not supported */
  readonly ready: Promise<void>;
  /** The three.js object, once ready */
  readonly water: GeoWater | null;
  readonly canvas: HTMLCanvasElement;
  /** What the water is drawn with, once ready */
  readonly backend: 'webgpu' | 'webgl2' | null;
  readonly stats: GeoWaterStats;
  /** True while shown as a still picture (the `motion` attribute, or the reduced-motion setting of the OS) */
  readonly still: boolean;
  /** Playback speed. Default 1 */
  speed: number;
  /** Your terrain: a function, a grid, an image URL, or null */
  get terrain(): Terrain | string | null;
  set terrain(value: Terrain | string | null | undefined);
  setView(
    view: ViewName | { az: number; pol: number; d: number; t: [number, number, number]; fov?: number },
    snap?: boolean,
  ): void;
  addEventListener<K extends keyof GeoWaterElementEventMap>(
    type: K,
    listener: (this: GeoWaterElement, ev: GeoWaterElementEventMap[K]) => unknown,
    options?: boolean | AddEventListenerOptions,
  ): void;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | AddEventListenerOptions): void;
  removeEventListener<K extends keyof GeoWaterElementEventMap>(
    type: K,
    listener: (this: GeoWaterElement, ev: GeoWaterElementEventMap[K]) => unknown,
    options?: boolean | EventListenerOptions,
  ): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject, options?: boolean | EventListenerOptions): void;
}
/** Register the tag under another name. `geo-water` is registered on import */
export function defineGeoWater(tag?: string): void;

/** Attributes of `<geo-water>` */
export interface GeoWaterAttributes {
  scene?: SceneName;
  level?: Level | `${Level}`;
  view?: ViewName;
  quality?: Quality;
  breaker?: BreakerName | number | `${number}`;
  controls?: boolean | '';
  paused?: boolean | '';
  /** Default: follow the reduced-motion setting of the OS */
  motion?: 'full' | 'still';
  /** Default: WebGPU where it works, otherwise WebGL2. `webgl` always uses WebGL2. Read when the tag is added to the page */
  renderer?: 'webgl';
  /** Filling in frames between the computed ones. `auto` (default) only when the device struggles, `on` always, `off` never */
  tween?: 'auto' | 'on' | 'off';
  /** Picture shown while loading and on devices that cannot draw the water */
  poster?: string;
  terrain?: Terrain | string | null;
  'terrain-min'?: number | `${number}`;
  'terrain-max'?: number | `${number}`;
  'terrain-detail'?: number | `${number}`;
  mesh?: MeshMode;
  floats?: Floats;
  /** `off` removes the seaweed from the rocky reef */
  weed?: 'off';
  foam?: Foam;
  settle?: Settle;
  clarity?: number | `${number}`;
  sediment?: number | `${number}`;
  plankton?: number | `${number}`;
  'plankton-color'?: PlanktonName | Hex;
  river?: number | `${number}`;
  'river-color'?: RiverName | Hex;
  'sun-azimuth'?: number | `${number}`;
  'sun-elevation'?: number | `${number}`;
  seed?: number | `${number}`;
  walls?: 'off';
  /** `off` hides the small author credit in the corner */
  credit?: 'off';
}

export const SCENES: Readonly<Record<SceneName, number>>;
export const LEVELS: Readonly<Record<Level, { H: number; T: number; w: number }>>;
export const BREAKERS: Readonly<Record<BreakerName, { xi: number; label: string }>>;
export const QUALITY: Readonly<Record<Quality, Readonly<Record<string, number>>>>;
export const VIEWS: Readonly<Record<ViewName, { label: string; az: number; pol: number; d: number; t: number[]; fov?: number }>>;
export const PLANKTON: Readonly<Record<PlanktonName, object>>;
export const RIVER: Readonly<Record<RiverName, object>>;
export function amount(kind: 'plankton' | 'river', value: number): number;
export function swatch(optics: object): string;
/** The small orbit control used by the tag */
export class Orbit {
  constructor(camera: Camera, element: HTMLElement);
  set(view: { az: number; pol: number; d: number; t: number[] }, snap?: boolean): void;
  update(dt: number): void;
  dispose(): void;
}

declare global {
  interface HTMLElementTagNameMap {
    'geo-water': GeoWaterElement;
  }
}
