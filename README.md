# GeoWater review log

[日本語](README.ja.md)

**Try it in your browser: https://yoshi-ochi.github.io/GeoWater/**

GeoWater simulates and draws a 2 m x 2 m patch of shoreline in the browser. This is a summary of how it was compared with reference videos and photos and with its own earlier versions, and what was fixed. The [full log](docs/review-log.md) and the [references](docs/references.md) are in Japanese. To use GeoWater, see [docs/usage.md](docs/usage.md).

## What was fixed

| Where | What looked wrong | Fix |
|---|---|---|
| Foam on rock | Stretched like cloth, with vertical streaks | Foam gathers by simulation instead of being a dragged pattern |
| Wave tips | White, but flat | The thickness of the foam layer is computed and drawn in 3D |
| Backwash meeting the next wave | Foam pulled out vertically | The step is eased into a slope, and foam on it uses a solid 3D pattern |
| Whitewater up close | Repeating pattern, like wallpaper | A new pattern at every refresh, renewed faster where the water is rougher |
| Waves and foam | Foam layer, pattern and bubbles moved at different speeds | One shared speed for all surface foam |
| Wave shape | Seemed to snap at certain moments | The wave front never moves faster than the water depth allows |
| Surface foam | All replaced at once, like a scene cut | Foam patches drift with the flow one by one |
| Under water | Only the surface turned white when a wave broke | Trapped air is carried by the flow and accumulated through the depth |
| Settled foam | A net-like skeleton remained | The amount left varies by place, so foam breaks into islands |
| Stranded foam | Faded as if sinking into the sand | Each bubble keeps its density and pops at its own time |
| Rock slopes | A thin film of water climbed the rock and flickered | Water a few millimetres deep is shown as the sheen of wet rock |

## Speed

### Laptop with integrated graphics (Intel Iris Xe)

| Scene | WebGPU | WebGL 2 |
|---|---|---|
| Sand, medium waves, from above | 55 to 56 fps | 54 to 56 fps |
| Sand, rough waves, shore view | 52 to 56 fps | 53 to 56 fps |
| Rock, rough waves, close up | 50 to 54 fps | 52 to 56 fps |

Current main branch, 1440 x 900 at pixel density 2, `medium` quality. Filled-in frames are included; 14 to 29 frames a second were really computed.

### iPhone (Safari)

| Scene | WebGPU | WebGL 2 |
|---|---|---|
| Sand, medium waves, from above | 60 fps | 46 fps |
| Sand, rough waves, shore view | 60 fps | 47 fps* |
| Rock, rough waves, close up | 57 fps | 35 fps |

Same version, one run per scene, 402 x 660 at pixel density 3, `low` quality (the default on phones), so not directly comparable with the laptop. WebGPU computed nearly every frame. WebGL 2 includes filled-in frames; 14 to 25 a second were really computed. *For reference only: the page was briefly hidden before this run.

[MIT](LICENSE), © 2026 miiol
