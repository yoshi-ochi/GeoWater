# GeoWater

[日本語](README.ja.md)

**Two metres of shoreline you can get close to.** Waves break, foam piles up and pops, and the sand actually moves, live in the browser with a single HTML tag.

![Breaker types, a sandy beach and a rocky reef, seen from above, close up and underwater](docs/overview.jpg)

- **Made for close-ups.** A 2 m x 2 m patch, simulated finely enough to look at individual bubbles, pebbles and grains of sand.
- **The beach changes.** Waves stir sand up, carry it, drop it, and leave ripples and channels behind.
- **Every kind of breaker.** Spilling, plunging (with a hollow barrel), collapsing and surging waves, blended continuously.
- **Above and below.** Put the camera under water, or right at the surface to see both.
- **No textures, videos or 3D models.** Terrain, sand, foam and sky are all computed. The only runtime dependency is three.js.
- **One file, about 340 KB gzipped.** Draws with WebGPU, and falls back to WebGL 2 where WebGPU is not available.

## Quick start

Download `geowater-1.1.0.tgz` from the [releases page](https://github.com/yoshi-ochi/GeoWater/releases) and unpack it, then copy `geowater.standalone.js` and the `posters` folder from its `package/dist` to your site:

```html
<geo-water scene="sand" level="2" view="shore" controls style="display:block;height:420px"></geo-water>
<script type="module" src="./geowater.standalone.js"></script>
```

With a bundler, install the same file. GeoWater is not on the npm registry yet.

```
npm install three https://github.com/yoshi-ochi/GeoWater/releases/download/v1.1.0/geowater-1.1.0.tgz
```

To build it yourself, clone this repository and run `npm install` and `npm run build`. The files appear in `dist`.

To play with every setting, run `npm run dev` and open http://localhost:5188. The viewer's controls are pictograms; hover one to see its name. Left-drag to rotate, right-drag to move, scroll to zoom. On a phone, one finger rotates and two fingers move and zoom. The arrow keys rotate, Shift + arrow keys move, and + / - zoom. Settings also work in the URL: `?scene=rock&level=3&view=close`.

## Attributes

| Attribute | Values |
|---|---|
| `scene` | `sand` (default) / `rock` |
| `level` | `1` small / `2` medium (default) / `3` rough |
| `breaker` | `spilling` / `plunging` / `collapsing` / `surging`, or a number from 0.3 to 5. Default: whatever suits the level |
| `view` | `oblique` (default) `shore` `top` `low` `close` `sea` `section` `wall` (close-up of the cut side) `under` (under water) `split` (at the waterline) |
| `controls` | Lets visitors move the camera |
| `quality` | `low` / `medium` / `high`. Default: low on touch devices, medium elsewhere. `high` has not been benchmarked |
| `terrain` | URL of your own greyscale height image. Left is offshore, right is land |
| `terrain-min` `terrain-max` | Heights of black and white in metres. Default -0.25 and 0.15; mean sea level is 0 |
| `terrain-detail` | Strength of the natural detail added to your terrain, 0 to 1. Default 1 |
| `motion` | `full` always moves, `still` never does. Default: follow the visitor's reduced-motion setting |
| `poster` | Picture shown while loading and on devices that cannot draw the water |
| `sun-azimuth` `sun-elevation` | Sun direction and height in degrees |
| `clarity` | Water clarity, 0 to 1. Default 0.6 |
| `plankton` `plankton-color` | Plankton bloom. Amount 0 to 1, and `green` (default) / `diatom` / `red` / `milky`, or `#rrggbb` |
| `river` `river-color` | Muddy river water. Amount 0 to 1, and `clay` (default) / `red` / `gray` / `humic`, or `#rrggbb` |
| `sediment` | How easily sand is stirred up, 0 to 3. Default 1 |
| `foam` | Surface foam: `half` (default) / `bubble` / `cream` |
| `settle` | Foam left behind: `patch` (default) / `net` |
| `floats` | `none` (default) / `duck` / `wood` / `both`. Ducks and driftwood that drift with the water and get stranded on the beach |
| `weed` | `off` removes the seaweed from the rocky reef |
| `mesh` | `none` (default) / `split` / `lens` / `all`. Shows the wireframe, by cursor position for `split` and `lens` |
| `renderer` | `webgl` always uses WebGL 2. Default: WebGPU where it works, otherwise WebGL 2. Browsers offer WebGPU only on HTTPS pages and `localhost` |
| `tween` | `auto` (default) fills in frames between the computed ones when the device struggles / `on` always / `off` never. See [Speed](#speed) |
| `seed` | Random seed for the terrain |
| `walls` | `off` hides the cut sides of the block |
| `paused` | Stops time |
| `credit` | `off` hides the small author credit in the corner. Its class is `geowater-credit` if you want to restyle it |

The tag stops by itself when it is off screen or in a hidden tab, and lightens its work when the device struggles (see [Speed](#speed)). With WebGPU, a change of `scene`, `floats`, `plankton`, `river`, `terrain` or `mesh` may need new shaders; the current picture keeps moving until they are ready, and `geowater-scene` fires when a new scene is in place. So change these through the attributes: calling `el.water.setScene()` directly does not wait, and can freeze the page for several seconds.

### Reduced motion and unsupported devices

- Visitors who ask their system for reduced motion get a single still frame of a broken wave. They can still move the camera. For a play button, set `motion="full"`; read `el.still` and listen for `geowater-motion` to follow the state.
- Where the water cannot be drawn, the tag shows the first of these that works: the content you put inside it, the `poster` picture, the bundled still from `dist/posters`, a line of text.

```html
<geo-water scene="rock"><img src="my-photo.jpg" alt="Waves on a rocky shore"></geo-water>
```

## Your own terrain

```js
const el = document.querySelector('geo-water');
el.terrain = (x, z) => 0.16 * (x - 0.55 + 0.75 * z * z); // a function returning metres
el.terrain = { data, width, height };                    // a grid of metres: column 0 is offshore, row 0 is z = -1
el.terrain = 'height.png';                               // an image, same as terrain="height.png"
el.terrain = null;                                       // back to the built-in terrain
```

- The patch stays 2 m x 2 m. x runs from -1 (offshore) to 1 (land), with a hidden wave-making strip out to -1.25. z runs from -1 to 1.
- Heights are limited to -0.36 to 0.40 m, and cliffs that are too steep are relaxed. The offshore edge is kept at least 12 cm deep so waves can form.
- Water wraps around in z. If the two z edges differ in height, they are blended over 15 cm.
- `scene` picks the material. Ripples, pebbles, cracks and barnacles are placed to fit your heights.
- Images have only 8 bits of height, so use a grid for fine terrain.

## In a three.js scene

`three` (0.188 or later) is a peer dependency, so your own copy is used.

```js
import { GeoWater, loadTerrain } from './geowater.js';

const water = await GeoWater.create(renderer, { scene: 'rock', level: 2 });
scene.add(water);
water.setTerrain(await loadTerrain('height.png', { min: -0.25, max: 0.15 }), { detail: 0.5 }); // optional

// every frame
water.update(dt, camera);
renderer.render(scene, camera);
```

Here GeoWater draws with your `WebGLRenderer`, so WebGL 2. WebGPU is used by the `<geo-water>` tag only; three's `WebGPURenderer` is not supported. Call `water.setTween(2)` to compute every second frame and fill in the rest.

GeoWater writes depth, so your objects sort correctly with the water. Everything can be changed while running with `setScene`, `setLevel`, `setBreaker`, `setSun`, `setExposure`, `setClarity`, `setViscosity`, `setSediment`, `setPlankton`, `setRiver`, `setFloats`, `setWeed`, `setFoam`, `setSettle`, `setWalls`, `setMesh`, `setTerrain` and `reset`. Call `dispose` when you are done. All of them are described in [types/index.d.ts](types/index.d.ts), and working pages are in [examples](examples) (run `npm run build` first).

## React and TypeScript

Types are included. Write `import type {} from 'geowater/react'` once to use the tag in JSX. See [examples/react/Shore.tsx](examples/react/Shore.tsx), or run it with `npx vite --config examples/react/vite.config.js`. Importing on a server is safe; drawing happens only in the browser.

## Speed

Measured on 2 January 2027, three runs per scene, on a laptop with integrated graphics (Intel Iris Xe, i5-1235U), 1440 x 900 at pixel density 2, `medium` quality, plugged in, 25 seconds after the scene was ready. An empty page ran at 56 fps, so that is the ceiling here.

| Scene | Shown per second | Really computed per second | Internal resolution |
|---|---|---|---|
| Sand, medium waves, from above | 55 to 56 | 19 to 29 | 0.64 to 1 |
| Sand, rough waves, shore view | 52 to 56 | 14 to 19 | 0.64 to 0.74 |
| Rock, rough waves, close up | 50 to 54 | 18 to 19 | 0.55 to 0.74 |

**The rest of the frames are filled in between the computed ones.** The version before this one, which computed every frame, ran at 27 to 31, 23 to 25 and 16 to 23 fps in turn on the same day. So motion is smoother, but the water itself is not computed more often.

When the device cannot keep up with the display, the tag lightens its work in this order:

1. **Fill in frames.** The water is computed and drawn 30 (then 20) times a second, and that work is spread evenly over the screen updates. Each screen update shows a blend of the two finished pictures before and after it, shifted along the flow of the water and the current camera. So at "55 fps", one frame in two (or two in three) is filled in, not computed. `el.stats.made` tells how many frames a second were really computed. Set `tween="off"` if you want computed frames only.
2. **Lower the internal resolution**, down to 0.55.

The first seconds after loading are slower (about 40 fps for 6 seconds on that laptop, up to 20 seconds when other programs are busy), because the graphics driver is still optimising the shaders. The tag therefore starts with the lighter settings, and raises the quality within a few seconds where there is room.

On the author's phone, where `quality` defaults to `low`, v1.1.0 ran at 60 fps; later versions have not been measured on a phone. It is slower on battery or when other programs are busy.

WebGPU and WebGL 2 (52 to 56 fps) run at about the same speed on that laptop. Other GPUs have not been measured. The shaders are written once in GLSL and translated to WGSL in the browser, so both draw the same water.

The first visit is slower because the browser has to compile the shaders. On that laptop it took from about 10 seconds to over 30, so consider a `poster`.

## How it works

- **Water**: shallow-water equations on a 256 x 288 grid, 11 to 13 steps per 1/60 s, with wetting and drying, friction and viscosity.
- **Breakers**: the wave front is tracked along the shore and its profile is folded forward. The shapes come from 2D fluid simulations (APIC/FLIP particles) of five breaker types, solved in advance and compressed from 527 MB to 106 KB. In between, they are interpolated.
- **Foam**: about 100,000 particles carried by the flow, plus a foam layer with real thickness that is ray-marched per pixel. Bubbles under water are carried and rise separately.
- **Sand**: three grain sizes are picked up, carried and dropped. The bed moves by up to 15 mm and feeds back into the flow.
- **Wetness**: soaking, saturation and the thin film on the surface are tracked separately, so dark wet sand and shiny wet sand dry at different speeds.
- **Life on the reef**: beds of Mediterranean mussels grow on the flatter rock around the waterline and are part of the terrain, so water runs around them. Seaweed bends with the flow, streams along the surface and lies on the rock when the water leaves.
- **Light**: refraction, absorption by colour, caustics and sky reflection. Murky water gets its colour from absorption and scattering, not from paint.

![Muddy uprush, backwash, the marks left in the sand, and a map of suspended sand (orange), deposition (green) and erosion (purple)](docs/sediment.jpg)

### What it does not do

- It is a small patch, not an ocean. The 2 m size is fixed.
- The surface has one height at each point, apart from the folded wave front, so water cannot flow under overhanging rocks.
- Eddies under the waves are an approximation, not a 3D solution of the flow equations. Foam and sand amounts are not strictly conserved.
- It is tuned to look right. Do not use it for engineering or safety decisions.

The [Japanese README](README.ja.md) goes into more detail, and the [sources](docs/references.md) and [review log](docs/review-log.md) are in Japanese too.

## Development

```
npm run lint                # formatting; fix with npm run format
npm run typecheck           # types and the React example
npm run build && npm test   # checks the built files in Chrome, no GPU needed (npm run test:gpu uses one)
```

## License

[MIT](LICENSE), © 2026 miiol. Commercial use is fine. Keep the notice at the top of the built files, or include `LICENSE` and `THIRD_PARTY_NOTICES.md` with your copy.

The credit in the corner is optional: `credit="off"` hides it. If you use GeoWater in your own three.js scene and would like to credit it, "Water: GeoWater by miiol" is enough.

GeoWater includes [three.js](https://github.com/mrdoob/three.js) (standalone build only) and the [PCG3D](https://github.com/markjarzynski/PCG3D) hash by Mark Jarzynski and Marc Olano. Both are MIT licensed; see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Reference videos and photos were only looked at, and none of them are included.
