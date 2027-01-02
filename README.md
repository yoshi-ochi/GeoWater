# GeoWater review log

[日本語](README.ja.md)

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

## What still differs

- The water has one height at each point. The inside of a barrel cannot be seen from below, and water cannot flow under overhanging rock.
- Vertical turbulence under the waves is an approximation, not a 3D solution of the flow equations.
- Foam and sand amounts are not strictly conserved.
- On the beach with rough waves, a small step sometimes remains at the ends of a wave that is starting to break.

## Speed

| Scene | WebGPU | WebGL 2 |
|---|---|---|
| Sand, medium waves, from above | 55 to 56 fps | 54 to 56 fps |
| Sand, rough waves, shore view | 52 to 56 fps | 53 to 56 fps |
| Rock, rough waves, close up | 50 to 54 fps | 52 to 56 fps |

Current main branch on a laptop with integrated graphics (Intel Iris Xe), 1440 x 900 at pixel density 2, `medium` quality. Filled-in frames are included; 14 to 29 frames a second were really computed.

[MIT](LICENSE), © 2026 miiol
