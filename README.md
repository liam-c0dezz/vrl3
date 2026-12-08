# Two Lanes

An endless open-world driving game for the browser. The road, terrain, plants and whole cities are generated as you drive, so the road never ends and every seed is different.

## Regions

Four cities. Each has hand-modelled landmarks along the drive: recognisable approximations at roughly real size, built from code. The district name in the corner switches to the landmark's name as you pass it.

- **Los Angeles and the Pacific coast:** the drive starts in LA, in Downtown LA, the beach cities or palm-lined neighbourhoods. It then runs out onto a coast road with the Pacific on your left: beaches and cliffs, and golden hills with chaparral, oaks, sycamores, eucalyptus and wind-bent cypress. More LA stretches come back along the way. The radio plays lo-fi on *101.9 Coastline FM*.
  - **Landmarks:** U.S. Bank Tower, Walt Disney Concert Hall (stainless sails), Capitol Records Building, Griffith Observatory and the Hollywood Sign on their own hills, the LAX Theme Building, and Santa Monica Pier with its ferris wheel.
- **Miami (South Florida):** an endless city with five districts:
  - **Downtown:** glass towers with podiums, setbacks, lit crowns and red beacons.
  - **Art deco beach strip:** pastel hotels with eyebrow ledges, neon fins and signs, opposite a beachfront promenade.
  - **Residential:** houses with hip roofs and pools.
  - **Shop strips:** awnings and neon signs.
  - **Causeways:** long crossings over the bay on piers.

  The radio plays *104.3 Neon Coast*: synth pads, a tumbao bass line, clave and congas.
  - **Landmarks:** the Freedom Tower, the Atlantis (with its sky-court hole, palm and red spiral stair), Panorama Tower, Miami Tower's glowing half-moon crown, the Colony Hotel's blue neon on Ocean Drive, and rainbow lifeguard towers on South Beach.
- **Chicago:** the Loop, three-flat neighbourhoods with bay windows, and Grant Park, with Lake Michigan on your right. Street trees change with the seasons. The elevated *L* crosses the boulevard on rusty steel trestles.
  - **Landmarks:** Willis Tower (nine bundled black tubes and two antennas), Cloud Gate in a granite plaza, Buckingham Fountain, the X-braced 875 North Michigan, the twin corn-cob Marina City towers, the Wrigley Building's clock tower, and Navy Pier with its wheel.
- **New York:** Midtown towers and pre-war masonry with water tanks, brownstone blocks with stoops and fire escapes, Central Park behind its stone wall, and the Hudson on your left. Yellow cabs fill the traffic. Sometimes the road leaves the island on a suspension bridge with Gothic stone towers and cables.
  - **Landmarks:** the Empire State Building, the Flatiron Building, Times Square's screens, the Chrysler Building's stainless sunburst crown, One World Trade Center, and the Statue of Liberty on her island in the harbour.

## Open world

- **A real city in every region:** about 62–70 km² of drivable land (24–27 square miles) in a 10.2 km × 6.7 km box around the start, laid out in two dimensions: downtown cores, midtown, neighbourhoods, industrial districts, beaches, hills and parks. Each city has its own layout (see [docs/CITY_PLAN.md](docs/CITY_PLAN.md)): the LA River channel, Hollywood, Griffith Park and Santa Monica in Los Angeles; Biscayne Bay, the Miami and Little rivers, Wynwood and Aventura in Miami; the Chicago River and its branches, Lakeview and Wrigley Field in Chicago; Manhattan's long blocks up to Harlem, the Harlem River and Brooklyn to Queens in New York. City blocks are about 128 m × 64 m (Manhattan 256 m × 64 m), with 3.6 m sidewalks, 2.6 m parking lanes and parked cars at 1.15× scale.
- **Streets:** arterial avenues with planted medians, four-lane and two-lane local streets with parking, and bridges over all the water. Every street has a name, and the signs at each corner match the map. Junctions get zebras, stop lines and either signals or stop signs.
- **Lots:** buildings with a skyline that rises toward each core, plazas with fountains, striped parking lots, gas stations, warehouses and parks. Parked cars, pumps, bridge rails and piers are solid.
- **City map (B):** a full-screen map that zooms from single buildings out to the whole region, about 21 km across: districts by colour and name, street names, parks, water, bridges, every landmark, traffic and police. It's drawn from cached tiles at eight zoom levels, so it stays fast. Drag or use the arrow keys to pan, scroll or pinch to zoom toward the cursor, 0 fits the whole city, L shows the legend; a compass and a metric/imperial scale bar sit in the corners. Click anywhere to set a destination, or click a landmark to drive to it; **Next landmark** picks the next one up the road.
- **Destinations:** a tall orange beacon marks the spot over the rooftops, the minimap pins it (on the rim when it's off the map), and the HUD shows its name, distance and a direction arrow. Reach it and the destination clears.
- **GPS route:** with a destination set, the route along the streets shows as a magenta line on the minimap and the city map, and as glowing chevrons on the road ahead. Leave the route and it re-plans within a couple of seconds.
- **District cards:** entering a new district slides in a card with its name, the city and a line about the place.
- **Hidden spots:** 24 glowing tokens per city, tucked under bridges, at alley ends, in park corners and on piers. Drive within 4 m to collect one. The HUD counts them (◆ 3/24), the city map marks the ones you've come within 150 m of, and progress is saved per city.
- **Minimap** (bottom left, Shift+B to hide) shows the real footprints of nearby buildings, the streets, parks and landmarks. O (or a tap) switches its range between 0.3 mi, 0.7 mi and 1.9 mi (420 m, 1.2 km, 3 km), and the street you're on is named under it.
- **The main street** is a four-lane boulevard, two lanes each way, with dashed lane lines and a signal over every lane.
- **Side streets** at every intersection lead into a grid of real four-lane back streets, every 64 m, with centre and edge lines and zebra crossings at each corner. You can leave the main road and explore. Buildings are solid.
- **Traffic** fills all four lanes of the boulevard. It follows the car ahead and stops at red lights. Signals cycle green, yellow, red.
- **Back-street traffic** drives the grid, turns at corners and stops for you.
- **Pedestrians** walk the sidewalks and cross at crosswalks when the light is red. They jump out of the way of slow cars. Hit one and they're knocked flat, lie there for a few seconds, then get up and walk back to the kerb.
- **Auto-drive** follows traffic, stops at lights and keeps to city speed in town.
- **Police chase (K):** cruisers with flashing light bars and a siren pursue you, ram you and box you in. Stay 180 m clear for 12 seconds to escape. If you stop with a cruiser on you, you're busted.
- **Street detail:**
  - **Shop fronts** on every building: glass you can see into (shelves of goods, cafés, boutiques, shoppers), mullions, doors, kick plates and striped or plain awnings. They glow at night.
  - Downtown back-street blocks hold one, two or four buildings, all with full street-level detail.
  - Back streets have hydrants, trash cans, newspaper boxes, mailboxes (Chicago, New York), benches, bike racks, manhole covers, and a signal pole with street-name signs at each corner.
  - Sidewalks with benches, bus shelters, hydrants, newspaper boxes and trash cans.
  - Street-name signs, crosswalks and stop lines.
  - Royal or fan palms (LA, Miami) or leafy street trees (Chicago, New York), and streetlights.
  - Brick, brownstone and limestone facades in Chicago and New York.
- **Trees** are leafy clumps, not smooth balls, and deciduous trees go bare in winter instead of turning into grey blobs.
  - Rooftop AC units, water towers and billboards that light up at night.

## Garage (V)

Ten cars, each with its own top speed, acceleration, grip and engine sound, and ten paint colours. There are no real brands, badges or replicas.

| # | Car | Kind |
| --- | --- | --- |
| 1 | **Rosso Dodici** | Red front-mid V12 berlinetta in the Italian style: long bonnet, rear haunches, twin round tail lamps, quad pipes |
| 2 | **Saetta LP12** | Faceted V12 wedge in the Italian style: Y-shaped lights, hexagonal pipes, louvred engine cover |
| 3 | **Rosso Spider** | Open mid-engine V8 spider, yellow |
| 4 | **Furia V10** | Smaller faceted wedge with a fixed carbon wing |
| 5 | Apex HX | Hypercar |
| 6 | Vector 84 | '80s wedge |
| 7 | Gran Corsa GT | Grand tourer |
| 8 | Circuit R | Track car |
| 9 | Volta E | Electric hyper |
| 10 | Aria Concept | A detailed 3D concept-car model (see credits) |

Cars 1–9 are lofted: their bodies are swept through cross-sections, like a clay model, with rounded noses and tails, wheel arches, fender flares and a separate glass cabin. Two families share the details:

- **Curvy** (Rosso Dodici, Rosso Spider, Apex HX, Gran Corsa GT, Volta E): long swept headlamps with an LED brow that follow the fender, an oval grille with vertical slats, twin round tail lamps, gills behind the front wheels, a black diffuser band.
- **Angular** (Saetta LP12, Furia V10, Vector 84, Circuit R): Y-shaped running lights, a big triangular side scoop ahead of the rear wheel, a full-width black rear grille with Y-shaped tail lamps and hexagonal pipes, carbon sills.

All have dark sills, teardrop mirrors on stalks, door shut lines, brake calipers, and each its own rear wing or a clean tail (Saetta LP12 and Volta E have none). They're original designs in the style of Italian supercars, with no real names, badges or replicas. Traffic uses lower-detail versions of them.

## Graphics

- **Lighting and materials:** physically based materials lit by the sun with soft shadows, plus reflections of the live sky on glass, wet roads and clear-coated paint.
- **Natural shade:** ambient light comes from a softened copy of the sky plus the surrounding city and ground, and is refreshed every few seconds, so streets in shadow read as grey asphalt rather than a blue cast.
- **Post-processing:** HDR rendering with screen-space ambient occlusion (contact shadows under cars, in corners and along kerbs; desktop only), FXAA on top of MSAA, multi-level bloom, filmic (ACES) tone mapping, a colour grade per city (warm haze in LA, teal and pink in Miami, cool steel in Chicago, golden neutral in New York; blue shadows and sodium highlights at night), slight chromatic aberration, grain and a vignette.
- **Shadows** follow the view: the sun's shadow map is centred ahead of the car and snapped to whole texels, so edges stay sharp and don't crawl.
- **Atmosphere:** height fog that is thicker in low ground and thinner toward tower tops, aerial perspective that tints the distance toward the horizon, and a warm glow in the haze toward the sun.
- **Sky:** procedural clouds lit by the sun, a bright band at the horizon, a halo around the sun, a moon and stars.
- **Water:** a reflective ocean and bay.
- **Weather (I):** auto (by season), clear, rain, thunderstorm or fog. Wet roads darken and turn glossy, puddles form and ripple with raindrops, and streetlights, neon, headlights and tail lights streak across the wet asphalt. Thunderstorms bring lightning flashes, rolling thunder a few seconds later, heavier rain and wind. Fog banks roll in off the coast on LA and Miami mornings.
- **Night:** lit windows and shop fronts, neon, and streetlights that light the road.
- **Foliage** sways in the wind.

Press **X** to switch looks: **Cinematic** (default), **Poster** or **Riso**.

## Seasons

**Z** moves to the next season, and **Shift+Z** cycles through them every 90 seconds.

| | California | South Florida |
| --- | --- | --- |
| Spring | Green hills with wildflowers, blossom | Bougainvillea in bloom |
| Summer | Golden hills | Afternoon thunderstorms |
| Fall | Orange and red trees | Breezy, occasional rain |
| Winter | Green hills, rain, snowy peaks | Clear; holiday lights on the palms at night |

## Driving and engine

- **Physics:** fixed 120 Hz steps with interpolated rendering, real velocity and grip, a handbrake slide, and sprung body pitch and roll.
- **Solid cars:** every car (yours, traffic, back-street cars, police) is a rigid box sized from its body. Contacts are solved with impulses (some bounce, some friction), so cars push each other apart, spin from off-centre hits and never overlap. Hard hits knock other cars loose; they slide to a stop, then rejoin traffic or stall. Buildings, parked cars and street solids are boxes too. Car bodies never bend or change shape.
- **Camera:** follows on springs.
- **World generation** runs in a Web Worker and is uploaded in small pieces each frame.
- **Resolution** adjusts automatically on slower machines.

## Controls

| Key | Action |
| --- | --- |
| A D / ← → | Steer (takes over from auto-drive) |
| W S / ↑ ↓ | Gas / brake; in auto-drive, cruise speed |
| Space | Handbrake |
| R | Back on the road |
| E | Auto-drive on/off |
| K | Start or stop a police chase |
| V | Garage |
| C | Camera: chase, driver, cinematic |
| Z / Shift+Z | Next season / cycle seasons |
| T / Y | Time of day / day cycle |
| I | Weather: auto, clear, rain, thunderstorm, fog |
| X | Look |
| F | Photo mode (Enter saves a PNG) |
| L / J | Headlights / horn |
| B / Shift+B | City map (click to set a destination) / minimap on or off |
| O | Minimap range: 0.3, 0.7, 1.9 mi |
| Q / Shift+V | Radio / all sound |
| G / N | Next city (LA, Miami, Chicago, New York) / new road |
| M | Menu (Esc closes it) |
| H | Controls help |
| U / P | Hide interface / pause |

On phones: a steering pad at bottom left, Gas, Brake and Handbrake at bottom right, and Chase, Auto and Reset above them.

## Run it

It's a static site with no build step:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000.

URL options:

| Option | What it does |
| --- | --- |
| `?region=ca`, `sf`, `chi` or `ny` | Pick the city |
| `?seed=1234` | Replay a specific road |
| `?view=5` | Shorter draw distance, for weak GPUs |
| `?dynres=0` | Turn off automatic resolution scaling |

Links can also use `#sf` or `#sf-1234`.

## Tests

`tests/opentest.mjs [regions…]` (all four by default) checks the open-world city in Node in under a minute: land area over 58 km² (the 2× box), streets and buildings in nearly every chunk, every street reachable from the start, bridges over every water feature, per-chunk time and triangle budgets, determinism, and that the road outside the city is unchanged.

`tests/smoke.cjs [region]` runs all four cities (or one) on a desktop viewport, and LA and Miami also on a mobile (touch) viewport, in headless Chromium. It checks:

- **World:** it builds in the worker; traffic, pedestrians and signals are present; auto-drive stays in lane.
- **Open world:** the main street has four lanes and traffic in both its inner and outer lanes; cars drive the four-lane back-street grid; pedestrians fall over when hit; landmarks are placed and clear their ground.
- **Cities:** LA and Miami run on desktop and phone layouts; Chicago and New York on desktop.
- **Solid cars:** head-on and off-centre hits with traffic leave no overlap and spin both cars; traffic never overlaps traffic; car corners never enter buildings; police catch the player without overlapping; car meshes never change shape; physics stays under budget.
- **Map and looks:** the minimap renders and its range cycles; the city map spans the whole region with district colours, street names and buildings at street level, and zooms toward the cursor; B opens the city map paused with streets drawn, a click sets a destination, and closing it shows the beacon and the HUD distance; looks and cameras switch.
- **Driving:** cruise control, steering takeover, braking and the handbrake; R returns to the road; physics stays finite.
- **Seasons:** all four cycle.
- **Menus and modes:**
  - M opens and closes the pause menu; Esc closes it but doesn't open it;
  - the garage lists 10 cars and swaps them;
  - K starts and ends a chase;
  - photo mode freezes the drive and saves a PNG;
  - settings and the chosen car persist.
- **Phone controls:** steering, pedals, Reset, Auto and Chase; the layout fits.
- **Errors:** the page logs none.

```bash
node tests/smoke.cjs
```

```bash
node tests/smoke.cjs sf mobile
```

The first runs everything; the second runs one region on one device.

## Files

| File | What it holds |
| --- | --- |
| `world.js` | Noise, terrain, the city layout (districts, water, bridges, streets and their names), the endless road and its queries. Shared by the main thread and the worker. |
| `gen.js` | Geometry for terrain, plants, buildings, sidewalks, street furniture and building footprints. |
| `gen-worker.js` | Runs `gen.js` in a background thread. |
| `cars.js` | The ten cars: the lofted car builder (two families of details) and the glTF loader. |
| `landmarks.js` | The hand-modelled landmarks of all four cities. |
| `game.js` | Rendering and post-processing, sky, weather and seasons, physics and collisions, traffic, pedestrians, signals, police, camera, audio, the map and the interface. |
| `assets/cars/hero.glb` | The hero car model. |

## Credits

- **Aria Concept:** the *CarConcept* glTF sample by Eric Chadwick (Darmstadt Graphics Group, 2024), [CC-BY 4.0](https://creativecommons.org/licenses/by/4.0/). It was started from a public-domain model by Unity Fan and taken from the [Khronos glTF Sample Assets](https://github.com/KhronosGroup/glTF-Sample-Assets/tree/main/Models/CarConcept). Changes for this game: the Khronos and 3D Commerce logo meshes were removed, meshes were simplified and meshopt-compressed, textures were converted to WebP at 1024 px, and the paint, glass and lights are replaced at runtime.
- **Three.js r160** and its glTF loader, BufferGeometryUtils and meshopt decoder are vendored in `vendor/` (MIT, see `vendor/THREE-LICENSE`).
- **Archivo** typeface via Google Fonts (SIL Open Font License).
