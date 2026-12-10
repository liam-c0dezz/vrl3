# Two Lanes — City Plan v2: twice the city, at a bigger street scale

Status: **plan only**. No game code has changed yet. Every number here comes from probes of the current build at
seed 4242 (node, importing `world.js` / `gen.js` the way `tests/opentest.mjs` does) and from two Playwright
screenshots of LA streets.

## 0. Frame and conventions

Every city is laid out in the road-relative frame that `world.js` already uses:

- **L** is metres inland of the boulevard centreline. L < 0 is the water side: the Pacific (LA), the Atlantic (Miami),
  Lake Michigan (Chicago) or the Hudson (New York). The shore sits at L ≈ −55 … −270 (`coastDist`).
- **z** is metres along the drive. The road starts at z = 0, and "north" means up the drive.
- The lattice is the 64 m chunk grid. Each region's `GRIDS` entry sets the spacing of streets that run along the road
  (**SX**, the "x-lines") and of the cross streets (**SZ**, the "z-lines", which meet the boulevard at crossings).
- The sketches put the water on the left and inland on the right, with north at the top, whatever the world x sign.

| | today | planned |
|---|---|---|
| `CITY.Z0 … Z1` | −640 … 5760 (6.40 km) | −640 … **9600** (10.24 km) |
| `CITY.LAND` | 5440 | **6720** |
| `CITY.FADE` | 600 | 600 |
| Box area, sea margin included | 6.4 × 5.9 km | 10.24 × 7.2 km |
| Land in box (opentest O2) | ca 35.3, sf 30.9, chi 35.6, ny 34.1 km² | ca **69.6**, sf **62.6**, chi **70.2**, ny **67.6** km² (probed) |

The planned figures come from a prototype that mutated the exported `CITY` and `GRIDS` objects before `createWorld`,
so they are measured, not estimated. Growth runs mostly *along* the boulevard (+3.84 km north), because that is the
direction the player drives, with +1.28 km inland. The whole old city stays where it is: existing districts and
landmarks keep their coordinates, and the new land is a northern half plus an inland strip.

## 1. Scale findings (measured)

### 1.1 What is already real-world size

| Item | Game | Real-world reference | Verdict |
|---|---|---|---|
| Boulevard lane (`ROAD_HALF` 7.4, 4 lanes) | 3.70 m | US arterial 3.3–3.7 m | OK |
| Boulevard sidewalk (`K.SIDEWALK`) | 3.40 m | downtown 3.0–4.5 m | OK |
| Arterial lanes (`ART.lanes` 2.25 / 5.55, half 9.4) | 3.30 m | 3.3 m | OK |
| Storeys: deco 3.4, condo 3.2, house 3.0 m | 3.0–3.4 m | 3.0–3.5 m | OK |
| Shop door (`shopFront`) | 2.4 × 1.1 m | 2.1–2.4 m | OK |
| Parked and NPC cars (`TYPE_DIMS`, `FLEET`) | sedan 4.85 × 1.84 × 1.45, SUV 5.0 × 2.0 × 1.86, pickup 5.35 × 2.0 | same | **1 : 1** |
| Player cars (`cars.js`) | 4.5–4.85 × 1.95–2.05 m, low supercars | same | 1 : 1 |
| Parked footprints (`footS`, 49 LA chunks) | 4.10–5.36 × 1.78–2.00 m, 431 cars | — | match the meshes (`tpl` scale 1) |

Parked cars are **not** shrunk. `gen.js parkedCar()` bakes them at scale 1. Sizes, measured: hatch 4.10 m, sedan
4.84 m, SUV 5.00 m, pickup 5.36 m. In the screenshots the player's car is the same size as the parked cars.
They read as small because of the *ground*: wide carriageways, narrow parking strips, short blocks and small
lots around them. The measurements below show this.

### 1.2 What is too small or wrong

| Item | Game today | Real-world reference | Problem |
|---|---|---|---|
| **Local-4 street (`LOC4`)** | half 5.2 m, lane centres at 1.8 / **5.4** m | 4 lanes × 3.0–3.3 m, half 6.6 m | The outer lane centre is *outside* the 5.2 m carriageway. Grid traffic in that lane (`game.js laneOff`) drives with its wheels on the kerb. **Bug.** |
| Parking strip, arterial | 7.2–9.4 m = 2.2 m | 2.4–2.7 m | Cars 1.84–2.0 m wide fill it kerb to lane line |
| Parking strip, local-2 | 3.0–5.2 m = 2.2 m | 2.4 m | Same |
| Parking stall pitch (`gen.js` `t += 6.2`) | 6.2 m | 6.1–6.7 m | Pickups at 5.36 m are nearly bumper to bumper |
| Grid sidewalk (`rowOf = half + 2.6`) | 2.6 m | 3.0–4.5 m downtown, about 3 m with verge in suburbs | Thin next to 18.8 m arterials |
| Kerb face (`gen.js KH`) | 0.13 m | 0.15 m | Slightly low |
| Shop ground floor (`shopFront h`) | 3.1 m | 4.0–4.5 m | Storefronts look squat |
| Block (ca/sf/chi, `SX = SZ = 64`) | 64 × 64 m c-c, ~48 m clear | LA 100 × 200, Chicago 100 × 200, Miami 100 × 200 m | **Blocks are about a third of real size.** A street every 3 s at 50 mph; NY's 256 × 64 is already right |
| Resid lots (`RECIPE.resid`) | house w 8.3–14, d 11–16 m; median building 8.4 m | US house 10–15 × 12–18 m | Houses look like sheds next to a 5 m SUV |

### 1.3 What "bigger" means concretely

| Fix | Value | Where |
|---|---|---|
| Parked-car scale | **`K.PARK_SCALE = 1.15`** (sedan 5.58 m, SUV 5.75 × 2.30 m) | gen.js `parkedCar` |
| NPC traffic scale | **`K.NPC_SCALE = 1.08`** | traffic-cars.js. Player stays 1.0 so its physics are untouched |
| Parking stall pitch | 6.2 → **7.0 m** | gen.js parking loop |
| Arterial profile | half 9.4 → **10.0**, parking 8.3 → **8.7** (strip 2.6 m) | world.js `ART` |
| Local-2 profile | half 5.2 → **5.6**, parking 4.0 → **4.3** | world.js `LOC2` |
| Local-4 profile | own half **6.8**, lanes **[1.7, 5.1]** (3.4 m lanes) | world.js `LOC4` |
| Grid sidewalk | 2.6 → **3.6 m** (`K.WALK`) | world.js `rowOf`, gen.js `KR` and walk slabs |
| Kerb face | 0.13 → **0.15 m** | gen.js `KH` |
| Block lattice (ground lots) | ca, sf: **SX 128, AX 3**. chi: **SX 128, AX 4**. SZ stays 64. ny unchanged | world.js `GRIDS` |
| Resid lots | w [10.5, 16], d [12, 18], gap 5 | gen.js `RECIPE.resid` |
| Shop ground floor | 3.1 → **4.0 m**. Deco and condo heroes start upper floors at 4.2 m | city-build.js |
| Verge | resid and beach districts: a 1.2 m lawn strip at the kerb edge of the 3.6 m walk. Trees and lamps move into it | gen.js walk slab |

Measured effect of the 128 m lattice (LA, 118 random land chunks): chunk time 7.3 → **6.4 ms**, triangles 7.3k →
**6.5k**, buildings per chunk 7.5 → 7.8, parked cars per chunk 6.7 → 5.2. Each car gets more room and the block
interiors grow to about 110 × 48 m. Arterials stay every 384 m (3 × 128), so the arterial street names do not move.

## 2. Doubling the box: what changes and how it scales

| System | Behaviour after the change | Action |
|---|---|---|
| `CITY` constants | `{Z0: -640, Z1: 9600, LAND: 6720, FADE: 600}` | edit |
| Water features with `z0: Z0+…`, `z1: Z1-…` | Stretch on their own: LA River, Biscayne Bay and its islands, North Branch, East River | none. More bridges appear |
| Zones with `±BIG` extents | Stretch on their own | Insert new zones **before** the catch-all rects (`zoneAt` takes the first match) |
| Cores and other zones | Fixed (L, z) | New entries per city (§3) |
| `crng` order | `phaseX = crng()` is called after the district block | New jitter uses **`hash2(k, 0, 0xC17)`, never extra `crng()` calls**, so existing districts keep their jitter |
| Landmarks | Cycle ≥ 1 sits at s = 9000 + s0. Probed: 2–5 cycle-1 landmarks now fall inside the box | `okDist` rejects cycle ≥ 1 positions with z < Z1 + FADE, so they slide forward. Shifts reset per cycle, so cycle 2 (in O9's segment window) stays put. Total count stays ≥ 18 (smoke) |
| Cycle-0 moves | CA griffith and hollywood, CHI wrigley move north (§3) | `C0` override table |
| `causewayK`, `laK` | Already × (1 − `zBoxK`). The NY suspension-bridge causeway at z ≈ 6–9 km disappears into the city. CA boulevard y is 6–14 m in the new strip against a ~9 m basin | Accepted. Check O15 on that strip |
| `hiddenSpots` | Still 24. 14–25 ms, lazy | First-pass `minD` 420 → **600**. Fallback L sampler `% 2400` → `% 5600` |
| `route` | Corner-to-corner (≈ 13 km) probed: 228–237 points, **cold 9–32 ms, warm 1–4 ms**, maxExpand 40000 is enough | none. Add an O17 leg |
| `buildNames` / `signNames` | In-box names reach **237–289 with a 64 m lattice (more than the 256 atlas)**. With the 128 m lattice: **221–237** | Do the lattice change *first*. Then make the atlas grow by rows (16 × ⌈n/16⌉, cap 384) for headroom |
| `bounds()` / `mapBounds()` | bounds ≈ 8.1 × 10.24 km. mapBounds stays 20 × 20 km (`max(10000, …)`), recentred to z ≈ 4480 | none. Overview tiles: z6 is 5 × 5, unchanged |
| Big-map zoom | `S_MIN` 0.025 px/m still shows 21.6 km. `mapFit` scale drops about 0.08 → 0.05 | none |
| `createWorld` | Probed 20–55 ms (was 21–46). O1 allows 120 | none |
| Per-chunk work | Unchanged. The 128 lattice makes it cheaper | none |
| Memos (`edgeMemo`, `cellCache`, `_names`) | Grow with what is visited. Worst case is the whole box, about 37k edge entries | Cap `cellCache` with an LRU of 4096 if it has none |

### 2.1 Performance limits (acceptance)

- `createWorld` ≤ 70 ms on the dev host (O1 stays at 120).
- `hiddenSpots()` ≤ 40 ms first call.
- `route()` corner to corner: ≤ 60 ms cold, ≤ 8 ms warm.
- `signNames().length` ≤ 256, with the atlas able to take 384.
- `buildSpans` ≤ 15 ms. Chicago's z2 North Branch rises from 73 to about 120 spans, all inside init.
- Chunk budgets (O3) unchanged: avg ≤ 7 ms, p95 ≤ 15, tris avg ≤ 10.5k.

## 3. The four cities

Coordinates are (L, z) in metres; rects are `[L0, L1, z0, z1]`. **Bold** marks a new entry, and entries without
bold are kept as they are. Heights refer to `city-build.js` kinds: `tower` (glass, bundled tube, Miesian),
`classic` (prewar masonry, wedding cake), `condo`, `deco`, `shop` (one-storey retail), `house`, `brown`
(brownstone, 3-flat), `tenement`, `warehouse`.

### 3.1 Los Angeles (`ca`)

**Sketch** (each cell ≈ 330 × 640 m; ~ = ocean, ≈ = LA River, H = hills, P = park, ★ = landmark)

```
 z(km) sea|  0    1    2    3    4    5    6  L(km)
  9.6 ~~~|bb SM  Brentwood   P P | ≈ |  Burbank Studios  [ind]
  8.6 ~~~|bb ★SM core  ...  GRIFFITH| ≈ | ★? BURBANK core
  7.6 ~~~|bb   Brentwood  H★Hlywd sign| ≈ |  Sun Valley yards
  6.6 ~~~|bb   Westwood   P ★Griffith  | ≈ |  Glendale (resid)
  5.6 ~~~|bb  resid  HOLLYWOOD  SilverLk(o)≈ |  Glendale
  4.6 ~~~|bb  resid   Wilshire Ctr core | ≈ |  Eagle Rock
  3.6 ~~~|bb  resid   Koreatown  Arts Dist≈ |  East LA
  2.6 ~~~|bb  ★pier Koreatown(o)  DTLA ≈ Arts|  East LA
  1.6 ~~~|bb Century ★griffith(old→moved) DOWNTOWN LA ★usbank
  0.6 ~~~|Venice CenturyCity  MacArthur Expo ≈ | East LA
 -0.6 ~~~|  Port of LA [industrial]        ≈ |
```

| District | Kind / flavour | Rect or core | Character |
|---|---|---|---|
| Downtown LA | core 1.0 | (3000+b, 1700+a), r 700 | Glass towers 40–70 floors (`tower`), US Bank and Disney Hall landmarks, shop bases |
| Century City | core 0.65 | (900, 600), r 320 | Twin-tower office cluster, `tower` 20–40 floors, wide plazas |
| Ocean Front | core 0.75 | (150, 420), r 260 | Beach condos at the coast |
| Venice | beach | [−BIG, 350, −BIG, **5600**] | Boardwalk `shop` and `deco` 2–3 floors, palms |
| **Santa Monica Beach** | beach | [−BIG, 350, 5600, BIG] | Promenade, the pier stays south (cycle 0) |
| **Santa Monica** | core 0.7 | (220, 7400), r 360 | Mid-rise `condo` 8–14 floors and `deco` on the bluff |
| **Brentwood / Westwood** | resid | [350, 1200, 6000, BIG] | Big `house` lots (clay-tile roofs), garages, hedges |
| Port of LA | industrial | [−BIG, 1200, −BIG, −80] | Cranes, `warehouse` 1–2 floors, yards |
| MacArthur Park | park | disc (2400+b, 1300+a, 110) | Lake park |
| Exposition Park | park | [2700, 3000, 900, 1100] (+b, a) | Lawns |
| Koreatown (was "Hollywood") | mid | [1500, 2600, 2300+jz/2, 3100] | Neon `shop` strips, 6–12 floor `condo` |
| **Echo Park Lake** | water `d` | (2500, 2350), r 70, rule none | A small lake in Koreatown |
| **Wilshire Center** | core 0.6 | (2200, 3400), r 380 | Miracle Mile: deco towers 12–20 floors |
| **Hollywood** | mid | [1200, 2600, 5000, 6000] | Boulevard theatres, `deco` 3–6 floors, pole-sign `shop`s |
| **Griffith Park** | park | [1300, 2700, 6300, 7600] | The observatory and the sign sit on hills inside it |
| **Silver Lake** | mid | [2700, 3500, 4600, 5800] | Hillside `house` and `condo` around the reservoir |
| **Silver Lake Reservoir** | water `d` | (3100, 5200), r 130, bed −2.5, rule none | — |
| Arts District | industrial / loft | [ch−200, ch+600, 2500+jz, **5200**] | Brick lofts and murals along the river |
| LA River | water `l` | Lc ≈ 3700, half 18, artz bridges | Concrete channel, now 10 km long, about 26 arterial bridges |
| **Glendale / Eagle Rock** | resid | [4400, BIG, 2600, 6800] | Bungalow streets, 1–2 floor `house` |
| **East LA** | resid | [4400, BIG, −BIG, 2600] | Stucco `house` and `shop` strips |
| **Burbank** | core 0.55 | (4900, 7800), r 420 | Media offices, `tower` 10–20 floors |
| **Burbank Studios** | industrial / loft | [4300, 5600, 8200, 9500] | Sound-stage `warehouse` blocks, 12–16 m tall |
| **Sun Valley Yards** | industrial | [5600, BIG, 6800, BIG] | Yards and depots |

- **Street hierarchy.** The boulevard is Pacific Coast Hwy, a 4-lane boulevard. Arterials run every 384 m both
  ways: Wilshire, Sunset, Olympic and Santa Monica Blvd along the road, and Vermont, Western and La Brea across it,
  all from `LISTS`. Local-2 streets carry parking; local-4 streets are the through collectors.
- **Landmarks.** Cycle 0 keeps usbank, disney, capitol, theme and pier. **griffith moves to s0 7000, lat 1600** and
  **hollywood moves to s0 7600, lat 2100, r 140**. `hillAt` raises the Hollywood Hills inside Griffith Park, so
  O2 still finds `hills`.
- **Street life.** Parked fill: resid 0.55, mid 0.7, core 0.4. Traffic has more pickups (12%), 6% supercars in core
  and beach, few taxis. Pedestrians are dense on the Venice and Santa Monica promenades and on Hollywood Blvd.
- **Hidden-spot POIs.** The foot of the LA River bridges; Griffith Park corners; Silver Lake Reservoir; beach street
  ends every 1.1 km; behind the studio stages.

### 3.2 Miami (`sf`)

```
 z(km) sea|  0      1     2      3     4     5     6
  9.6 ~~~| SunnyIsles|≈≈BAY≈≈| Oleta P | Aventura | Doral? resid
  8.6 ~~~| ★?condos  |≈≈≈≈≈≈≈|  AVENTURA core   | N Miami resid
  7.6 ~~~| Haulover P|≈ isl ≈|  resid          |
  6.6 ~~~| NorthBeach|≈≈≈≈≈≈≈|  resid    Little Haiti (havana)
  5.6 ~~~| deco      |≈≈≈≈≈≈≈|MorningsideP ≈Little River≈≈
  4.6 ~~~| MidBeach c|≈ isl ≈|  Design District   |
  3.6 ~~~| Miami Bch |≈≈≈≈≈≈≈| Wynwood [loft] Edgewater c| Coral Gables
  2.6 ~~~| resid     |≈≈≈≈≈≈≈| Bayfront P  DOWNTOWN   | resid
  1.6 ~~~| ★colony   |≈≈≈≈≈≈≈|≈≈Miami River≈≈ ★miamitower| DORAL
  0.6 ~~~| SouthBch ★|≈ isl ≈| BRICKELL ★ LittleHavana| [industrial]
 -0.6 ~~~| deco      |≈≈≈≈≈≈≈|                        |
```

| District | Kind / flavour | Rect or core | Character |
|---|---|---|---|
| South Beach | beach / deco | [−BIG, 450, −BIG, **4000**] | Pastel `deco` 2–4 floors, neon fins, Ocean Dr cafés |
| **North Beach** | beach / deco | [−BIG, 450, 4000, BIG] | Quieter deco and MiMo motels |
| Collins Condos | core 0.7 | (150, 1000), r 450 | White `condo` towers on the sand |
| **Mid-Beach Condos** | core 0.65 | (150, 4600), r 420 | Fontainebleau-style curved `condo`s |
| **Haulover Park** | park | [60, 400, 7000, 7600] | Dunes and a marina strip |
| **Sunny Isles** | core 0.85 | (150, 8300), r 420 | Tallest beach towers, 40–60 floor `tower` (white glass) |
| Miami Beach | resid | [450, bay, −BIG, BIG] | Bayside `house` and `condo` |
| Biscayne Bay | water `l` | Lc ≈ 1350, half 380, `mod` bridges, islands every 768 m | Now ~9.8 km. Causeways every 768 m (pmod 12 = 4) |
| Brickell | core 0.85 | (2100, 1050), r 400 | Glass towers, the Atlantis condo |
| Downtown Miami | core 1.0 | (2200, 1800), r 650 | Freedom Tower, Panorama, white towers |
| Bayfront Park | park | [bay+bh+10, +110, 1500, 2100] | Waterfront lawns |
| Miami River | water `z` | zc ≈ 1400, half 22, L1 4200 → **5000**, artx | Drawbridges on the arterials |
| Little Havana | mid / havana | [2700, 3700, 600, rz−40] | Calle Ocho: low `shop`s, colour |
| Wynwood | industrial / loft | [2300, 3000, 2700, 3600] | Murals, `warehouse` |
| **Edgewater** | core 0.7 | (2050, 3200), r 320 | Bayfront `condo` 25–40 floors |
| **Design District** | mid | [2300, 3200, 3800, 4700] | Boutique `shop`s, sculptural `deco` |
| **Morningside Park** | park | [1740, 1950, 5200, 5700] | On the bay shore |
| **Little River** | water `z` | zc 5300, half 14, L0 bay+bh−20, L1 3900, artx | A canal with small bridges |
| **Little Haiti** | mid / havana | [3000, 3900, 4800, 5900] | Bright one- and two-storey `shop`s |
| **Aventura** | core 0.75 | (2100, 8000), r 380 | Mall towers and `condo` |
| **Oleta River Park** | park | [1750, 2300, 8700, 9500] | Mangrove park at the bay's north end |
| **Doral** | industrial | [5400, BIG, −BIG, 4200] | Logistics `warehouse` 40–52 m lots, trucks |
| Coral Gables | resid | [3700, BIG, …] (after Doral) | Mediterranean `house` with clay roofs |

- **Street hierarchy.** Boulevard: Collins Ave. Avenues along the road: Biscayne Blvd, NE 2nd Ave, Miami Ave.
  Cross streets: NE/SW numbered streets (`'NE ' + ord + ' St'`). Causeways: Venetian, MacArthur, Julia Tuttle,
  79th St and Broad, all taken from the bay `mod` lines.
- **Landmarks.** Cycle 0 unchanged: freedom, atlantis, panorama, miamitower, colony, lifeguard. The north half is
  anchored by the Sunny Isles and Aventura skylines.
- **Street life.** Supercars 6% on the beach. Lots of white paint. Scooters and pedestrians thick on Ocean Dr and
  Lincoln Rd.
- **Hidden-spot POIs.** Causeway feet; the Little River banks; Haulover dunes; Oleta corners; Wynwood back alleys.

### 3.3 Chicago (`chi`)

```
 z(km) lake|  0     1   1.5  2    3     4     5    6
  9.6 ~~~~|Montrose| Uptown  ║ Andersonville / bungalow belt
  8.6 ~~~~|Harbor P| UPTOWN c║ resid (3-flats)
  7.6 ~~~~|Lincoln | LAKEVIEW║ ★Wrigley(moved) Bungalow Belt
  6.6 ~~~~|Park  P |  mid    ║ Logan Square [bungalow]
  5.6 ~~~~|  P     |  resid  ║  Humboldt-ish resid
  4.6 ~~~~|  P     | Old Town║ Logan Sq     Humboldt P (o)
  3.6 ~~~~| Gold Cst  River N║Goose Is[ind] West Town
  2.6 ~~~~|Streeterville★ RN ║ West Loop [loft]
  2.0 ~~~~|≈≈≈≈ Chicago River≈╬≈≈
  1.6 ~~~~|Grant ★bean THE LOOP ★willis  West Loop
  0.6 ~~~~|Park ★buckingham  ║ Pilsen [loft]
 -0.6 ~~~~| SOUTH LOOP       ║ Bungalow Belt
                    (║ = North / South Branch at L≈1500)
```

| District | Kind / flavour | Rect or core | Character |
|---|---|---|---|
| The Loop | core 1.0, zmax rz | (800, 1250), r 600 | Willis (bundled tube), Miesian `tower`s, terra-cotta `classic`, the L |
| Streeterville | core 0.8 | (300, 2300), r 350 | Hancock, lakefront towers |
| **South Loop** | core 0.6 | (500, −100), r 330 | 20–30 floor `condo` and `classic` |
| Grant Park | park | [12, 300, 500, rz−30] | Buckingham Fountain, the Bean |
| Lincoln Park | park | [12, 400, 3700, **6300**] | Lagoons, zoo lawns |
| **Montrose Harbor** | park | [12, 380, 7500, 8200] | Harbour point and beach |
| River North | mid | [300, br−20, rz+30, 2900] | Galleries, 8–15 floor `classic` |
| **Lakeview** | mid | [400, 1450, 6300, 7500] | Brick `brown` 3-flats and `shop`s on Clark and Broadway |
| **Uptown** | core 0.55 | (280, 8300), r 320 | Sheridan Rd high-rise wall on the lake |
| West Loop | mid / loft | [br+30, 2400, 700, 2400] | Brick lofts and restaurants |
| **Pilsen** | mid / loft | [1550, 2400, −BIG, 700] | Murals, 2–3 floor `brown` |
| **Goose Island** | industrial | [1530, 1800, 2600, 3400] | Brewery `warehouse`s by the branch |
| **Logan Square** | resid / bungalow | [1550, 2400, 4200, 6300] | Boulevard greystones |
| **Humboldt Park** | park | [3300, 3900, 3000, 3700] | With its lagoon |
| **Humboldt Lagoon** | water `d` | (3600, 3350), r 70, rule none | — |
| **Andersonville** | resid / bungalow | [400, 2400, 8600, BIG] | Brick bungalows, 3-flats |
| Bungalow Belt | resid / bungalow | [2400, BIG, −BIG, BIG] | Street after street of 1.5-storey brick `house` |
| Chicago River | water `z` | zc ≈ 1960, half 28, L 45–br, x bridges | Bascule bridges on every x-line |
| North / South Branch | water `l` | Lc ≈ 1500, half 25, z2 bridges | The North Branch now reaches z 9500, about 120 spans |

- **Street hierarchy.** Boulevard: Lake Shore Dr. Avenues along the road: Michigan, State, Clark and LaSalle,
  every 512 m (AX 4 × 128). Cross streets every 64 m: Madison is the zero line, with Division, Chicago, North,
  Fullerton, Belmont, Addison, Irving Park and Montrose from `LISTS.zn`.
- **Landmarks.** Willis, the Bean, Buckingham, Hancock, Marina and Navy Pier stay put. **Wrigley moves to s0 7250,
  side land, lat 900, r 28**, inside Lakeview.
- **Street life.** Darker paint, taxis 9%. Pedestrians heavy in the Loop and Lakeview, light in the bungalow belt.
  Parked fill in resid rises to 0.65: Chicago streets are full.
- **Hidden-spot POIs.** Under the river bridges; the North Branch banks; Montrose Harbor point; Humboldt Lagoon;
  Pilsen alleys.

### 3.4 New York (`ny`)

```
 z(km) Hudson| 0    1    2   3 |East R| 4     5     6
  9.6 ~~~~~~|FtTryon P WashHts |≈≈≈≈≈≈| Queens resid
  8.6 ~~~~~~| Washington Hts   |≈≈≈≈≈≈| Queens
  7.8 ~~~~~~|  Harlem ≈≈≈Harlem River≈≈| Randall's P | Queens
  7.0 ~~~~~~| HARLEM 125th c   |≈≈≈≈≈≈| Greenpoint [brown]
  6.0 ~~~~~~| UWS  Harlem      |≈≈≈≈≈≈| LONG ISLAND CITY core
  5.6 ~~~~~~| UWS [brown]  UES |≈≈≈≈≈≈|≈Newtown Ck≈ Bushwick
  4.6 ~~~~~~| UWS   UPPER EAST SIDE ≈≈| Williamsburg [loft]
  3.4 ~~~~~~| HK  CENTRAL PARK(o)    |≈≈≈≈≈≈| Brooklyn [brown]
  2.0 ~~~~~~| ★wtc FINANCIAL D. |≈≈≈≈≈≈| DT BROOKLYN core
  1.0 ~~~~~~|★esb MIDTOWN ★chrys|≈≈≈≈≈≈| Prospect Park (o)
  0.0 ~~~~~~|★liberty (in Hudson)|≈≈≈≈≈| Brooklyn
```

| District | Kind / flavour | Rect or core | Character |
|---|---|---|---|
| Midtown | core 1.0 | (1100, 1000), r 650 | ESB, Chrysler, Times Square, `classic` wedding cakes plus glass |
| Financial District | core 0.95 | (700, 2050), r 420 | WTC, narrow canyons |
| Hell's Kitchen | mid | [0, 600, 1300, 2600] | `tenement`s with fire escapes |
| Central Park | park | [600, 1500, 2600+cp, 4200+cp] | The Reservoir |
| **Upper West Side** | mid / brown | [0, 600, 4300, 6000] | Brownstones, prewar `classic` 12–16 floors |
| **Upper East Side** | core 0.6 | (2000, 4600), r 400 | Park Ave `classic` 15–20 floors |
| **Harlem 125th** | core 0.45 | (1200, 6400), r 260 | Apollo-era `classic` and `shop`s |
| **Harlem** | resid / brown | [0, 3000, 6000, 8000] | Brownstone rows with stoops |
| **Harlem River** | water `z` | zc 7800, half 60, L0 1600, L1 er, rule x | Ends in the East River. Bridges every 256 m |
| **Washington Heights** | resid / brown | [0, 3000, 8000, BIG] | `tenement` 5–6 floors |
| **Fort Tryon Park** | park | [0, 350, 8600, 9300] | Wooded bluff over the Hudson |
| East River | water `l` | Lc ≈ 3150, half 150, `mod` bridges | Now ~10 km. Bridges at pmod 24 ∈ {6, 14, 22} |
| **Randall's Island** | park | [2700, 3000, 7000, 7700] | Fields at the river mouth |
| Downtown Brooklyn | core 0.6 | (3600, 2000), r 300 | Mid-rise `tower`s |
| **Prospect Park** | park | [4400, 5300, 600, 1900] | With its lake |
| **Prospect Park Lake** | water `d` | (4900, 900), r 110, rule none | — |
| **Williamsburg** | industrial / loft | [3450, 4500, 4400, 5600] | Converted `warehouse` lofts |
| **Newtown Creek** | water `z` | zc 5650, half 25, L0 er+150, L1 4800, rule x | Industrial creek |
| **Long Island City** | core 0.75 | (3700, 6000), r 380 | New glass `tower`s facing Midtown |
| **Greenpoint** | resid / brown | [3450, 5000, 6100, 7000] | Row houses |
| **Bushwick** | industrial / loft | [5300, BIG, 3000, 5000] | Murals and warehouses |
| **Queens** | resid | [3300, BIG, 7000, BIG] | Two-family `house` and `brown` |
| Navy Yard / Docks / Brooklyn / Manhattan | as today | catch-alls stay **last** | — |

- **Street hierarchy.** NY keeps SX 256 (avenues) by SZ 64 (streets), which is already true scale. Avenues come
  from `LISTS.xm` (11th … 1st, then Avenues A–D). Numbered streets: 'W ' + ord(m), so the new north half runs up
  to W ~150th St. Brooklyn names come from `LISTS.zb`/`xb`.
- **Landmarks.** Cycle 0 unchanged: ESB, Flatiron, Times Square ×2, Chrysler, WTC, Liberty. The legacy suspension
  causeway at z ≈ 6–9 km becomes city.
- **Street life.** 29% taxis, dense pedestrians, sidewalk sheds, parked fill 0.7 in brownstone streets.
- **Hidden-spot POIs.** Harlem River bridge feet; Fort Tryon; Prospect Park corners; Newtown Creek; the
  esplanade every 1.1 km.

## 4. Implementation (phase 2)

### 4.1 Ordered steps

1. **Lattice and profiles** (world.js). `GRIDS.ca = {SX:128, SZ:64, AX:3, AZ:6}`, `sf = {SX:128, SZ:64, AX:3, AZ:8}`,
   `chi = {SX:128, SZ:64, AX:4, AZ:8}`. Add `K.WALK = 3.6`, `K.PARK_SCALE = 1.15` and `K.NPC_SCALE = 1.08`. Set
   `ART` half 10.0 and parking 8.7; `LOC2` half 5.6 and parking 4.3; `LOC4` half 6.8 and lanes [1.7, 5.1].
   Change `rowOf = info.half + K.WALK`. Run opentest; O5, O8, O13 and O14–O16 must stay green.
2. **gen.js street dressing.** Set `KR` and the walk slab width to `K.WALK`, `KH = 0.15`, and add a resid/beach
   verge strip (1.2 m `LAWN` at the kerb side, trees in it). Parking loop: `t += 7.0`, start `n0 + 12.4`, slot
   centre `t + 3.5`. `parkedCar`: pass `PS = K.PARK_SCALE` to `tpl(..., PS, PS, colors, 0.5, PS, pitch)`, use
   footprint `hx = min(3.45, hl·PS)` and `hz = min(1.27, hw·PS)`, and sample pitch at ±1.6 m. Change
   `RECIPE.resid` w to [10.5, 16], d to [12, 18], gap to 5. Lot parking in city-build.js goes through
   `parkedCar` and is covered.
3. **city-build.js.** `shopFront` default h 3.1 → 4.0. The deco/condo/classic heroes put upper floors at
   `y0 = 4.2`, so H grows by 1.0–1.1 m. Door stays 2.4.
4. **traffic-cars.js.** Scale the NPC rig root by `K.NPC_SCALE` *before* `game.js` (line ~775) reads the bbox,
   so `hl/hw` follow automatically. Police use the same scale.
5. **The box.** Set `CITY = {Z0:-640, Z1:9600, LAND:6720, FADE:600}`. Add the §3 cores, zones and waters. New
   zones go **before** the region's catch-all rects. New jitter comes from `hash2`, never `crng()`. Change the LA
   Arts District z1 to 5200 and Venice z1 to 5600; Miami River L1 to 5000; Chicago Lincoln Park z1 to 6300; Miami
   South Beach z1 to 4000.
6. **Landmarks** (world.js `landmarks()`). Add `const C0 = { ca: {griffith:[7000,'land',1600,70],
   hollywood:[7600,'land',2100,140]}, chi: {wrigley:[7250,'land',900,28]} }[region] || {}`, applied when `c === 0`.
   In the loop, `okDist` also rejects `c > 0 && roadPoint(s).z < CITY.Z1 + CITY.FADE`; raise `tries` to 90.
   `hillsAt` keeps `l.s > 9000` → `c > 0` (store `c` on each entry and filter on it).
7. **hiddenSpots.** First `minD` 600. Fallback sampler `600 + ((z*7) % 5600)`.
8. **Names / atlas.** Keep `_names.length < 256` as long as in-box names fit (probed max 237). Then make the
   atlas take 16 × R cells: `game.js` `SIGN_ROWS = ceil(n/16)` and texture height `64·R` (mobile `32·R`), and
   `gen.js atlasQuad(..., cell, n, rows = n)` with `v0 = 1 - (rr+1)/rows` and `v1 = 1 - rr/rows`; pass rows from
   `ctx`. Raise the cap to 384.
9. **Tests** (§4.3), then README (city size, district list).

### 4.2 Exact code changes per file

| File | Change |
|---|---|
| world.js | `CITY`; `GRIDS` ca/sf/chi; `K.WALK`, `K.PARK_SCALE`, `K.NPC_SCALE`; `ART` / `LOC2` / `LOC4`; `rowOf`; district block per §3; `C0` landmark overrides and the cycle ≥ 1 box exclusion; `hillsAt` cycle filter; hiddenSpots `minD` and fallback; names cap 384 |
| gen.js | `KR`/walk width → `K.WALK`; `KH` 0.15; verge strip; parking pitch 7.0; `parkedCar` scale and footprint; `RECIPE.resid`; `atlasQuad` rows |
| city-build.js | `shopFront` h 4.0; hero ground floor 4.2 |
| traffic-cars.js | rig scale `K.NPC_SCALE` |
| game.js | sign atlas rows; nothing else (`mapBounds` / `mapFit` adapt) |
| fleet.js / car-loft.js | none (dimensions are real, scale is applied at placement) |
| tests/opentest.mjs | see §4.3 |
| tests/smoke.cjs | none expected (landmarks ≥ 18, map fit uses bounds) |

### 4.3 Test and threshold changes

- **O2 land area.** `>= 26 km²` → **`>= 58 km²`** (probed 62.6–70.2). Rename it "O2 land area ≥ 58 km² (2×)".
- **O9 legacy.** The district window starts at `zS = max(7000, ceil50(CITY.Z1 + CITY.FADE + 200)) = 10400`, with
  baseline index offset `(zS - 7000) / 50 = 68`. It compares `W.districtAt(z)` with `B.dist[di]` from there. The
  segments 150–160 window (s 19.2–20.6 km, z ≈ 17 km) and the **O11 road hash are unchanged and must stay green**:
  the road's xs/zs do not depend on `CITY`.
- **O10.** `names.length <= 256` stays while the lattice change keeps the count ≤ 237. After step 8 it becomes
  `<= 384`.
- **O17.** Add a third leg corner to corner, `(toX(300,200),200) → (toX(6000,9000),9000)`: ≤ 60 ms cold,
  ≤ 8 ms warm. The existing ≤ 6 ms warm check on the two old legs stays.
- **O4 connectivity** (≥ 95%), **O7** and **O12** keep their thresholds; they only get slower. O12 now also checks
  the moved cycle-0 landmarks.
- **New O18 "scale".** Every parked `footS` with hx in (2, 3.5] has `2·hx ≥ 4.6` and `2·hz ≤ 2.6`. On a 20-chunk
  sample, no grid-traffic lane centre ± 0.95 m leaves its carriageway: `lane + 0.95 ≤ half` for every
  `lineInfo` profile, which catches the LOC4 bug.

### 4.4 Acceptance checks

1. `node tests/opentest.mjs` is all green for ca, sf, chi and ny at seed 4242, with O9/O11 unchanged.
2. `node tests/smoke.cjs` is green: landmarks ≥ 18, the map fits the bounds, the district cards show the new names.
3. Playwright screenshots in LA (Koreatown z 2.6 km and Santa Monica z 7.4 km): parked cars fill 2.6 m strips with
   gaps, local-4 traffic stays off the kerb, and sidewalks read wider than a car is long.
4. Big map: the whole 10.2 km box fits at `mapFit`, with the new district labels (≤ 40) visible.
5. Perf: probe numbers within the §2.1 limits.

## 5. Risks

1. **Sign-atlas overflow.** In-box names are 237–289 on a 64 m lattice against 256 slots. Do the 128 m lattice
   first (221–237) and the atlas rows second. Without either, the new streets get `signCell = -1` and blank plates.
2. **The lattice change ripples.** SX 128 changes `phaseX` (AX changes), lot packing, park edges (`bigPark`) and
   corner kerbs on ca/sf/chi. NY already proves 256 works, but O5, O13 and O14–O16 must be re-run region by
   region. Fallback: keep SX 64 and do only the profile changes plus the atlas.
3. **`crng` order.** Any new `crng()` call in the district block shifts `phaseX` and every jitter after it, so the
   old city moves. Use `hash2` for new jitter.
4. **Landmark cycles.** Pushing cycle-1 landmarks past the box shifts them by up to about 3 km. That is safe only
   because `shift` resets per cycle. Check that O9 segments 150–160 stay within 2% and that smoke still counts
   ≥ 18 landmarks (Miami has exactly 6 per cycle).
5. **Boulevard height in the new strip.** CA boulevard y is 6–14 m against a ~9 m flattened basin. The NY causeway
   (y up to 17.6 m) goes away, and with it `roadRawHeight` changes inside the box. Watch O15 (surface continuity)
   and the boulevard's crossings at z 5.8–9.6 km.
6. **Wider profiles eat lots.** Walk 3.6 m plus ART 10.0 shrink the 64 m-axis lot depth from ~48 to ~45 m. Tall
   `core` towers (d up to 34) may lose footprints and trip O2's "buildings ≥ 70%". Mitigation: the 128 m lattice.
7. **Parked-car scale versus footprints.** At ×1.15 a pickup is 6.16 m on a 7.0 m pitch, and the footprint cap
   rises to 3.45. Check O14 (loose solids on carriageways) and that cars do not cover crossings: slot start +0.4 m.
8. **Chicago North Branch spans**, about 120: init time and O7 deck samples. Fallback: rule `z2` → every 4th
   line north of z 6000.
9. **Grid traffic and route edges.** `edgeMemo` and the route window grow. A destination picked across the map is
   ≤ 60 ms cold, once; GPS recompute is unchanged.
10. **Mobile memory.** The sign atlas at 2048 × 768 is fine; a 4096 × 1536 desktop atlas adds about 24 MB of
    GPU memory. Keep mobile at half size.
11. **O1 on the slower host.** `createGen` is already 165 ms against 150 on this host for HEAD. That is
    pre-existing and must not be blamed on this change. Compare against a HEAD run.

## 6. Implementation status (phase 2)

Done as planned: the `CITY` box (−640 … 9600 × 6720), the 128 m lattice for ca/sf/chi, the street profiles
(ART 10.0/8.7, LOC2 5.6/4.3, LOC4 6.8 with lanes 1.7/5.1), `K.WALK` 3.6 m sidewalks with a 1.2 m lawn verge in
residential and beach streets, kerb 0.15 m, parked fleet ×1.15 on 7.0 m stalls (3.0 × 6.0 m lot bays), NPC
traffic ×1.08, residential lots, the §3 districts/water/parks (new jitter from `hash2`), the moved cycle-0
landmarks, hidden-spot spread, the 384-name sign atlas, and the test changes (O2 ≥ 58 km², O9 window from
z 10400, O10 ≤ 384, O17 corner-to-corner leg, new O18).

Differences from the plan, found while implementing:
- **Legacy back streets** outside the box keep their 5.2 m profile (`LEG4`) so the O9 legacy world is unchanged;
  only their lane centres move inside it (1.3 / 3.9 m), which fixes the same kerb bug there.
- **Later-cycle landmarks** inside the box are not slid with the cycle's shift (that pushed LA's into the O9
  segment window); they queue 350 m apart just past the box and are dropped if that runs into the next cycle.
  Counts: ca 19, sf 18, chi 21, ny 21 (smoke needs ≥ 18).
- **Wide cells** (the 128 m lattice) build core towers per 64 m slice, as NY already did, and keep special lots
  (parking, plaza, gas) to one slice: otherwise a 100 m footprint appears (O3 half > 45).
- **Ground floors**: only the one-storey retail `shop` kind gets the 4.0 m storefront (and 5.3 m height); deco and
  condo heroes keep 3.1 m because their facade textures assume 3.2–3.4 m floors.
- **NPC scale** is applied in `game.js` on the rig root before `carHalf()` (not in traffic-cars.js).
- **Signal heads** hang at 4.6 m (15 ft) clearance; the 10 m arterials put them over the lanes (O14).
- **Paint lift** 0.022 → 0.026 m, and crossing / overlapping park-path pieces are stepped 3.5 cm (O16).
