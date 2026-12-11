# Truck Parking

A top-down truck reversing game for Android phones (landscape). Realistic dimensions,
trailer behaviour, an automated gearbox and mirrors. Back it into the bay without
touching anything, then set the parking brake.

## Get it on your phone

Every push to `main` builds an APK with GitHub Actions. On your phone, open the repo's
**Releases**, download `truck-parking-debug.apk` from **Latest build** and open it.

Build it yourself on Arch:

```bash
./build-apk.sh             # -> dist/truck-parking-debug.apk
./build-apk.sh --install   # also installs it on a USB-connected phone
```

Play in a browser: `npm run serve`, then open `http://<pc-ip>:8080` (keyboard works too:
WASD/arrows, Q/E gear, Space parking brake, C camera, M mirrors, Esc pause).

## Vehicles

| | Combination | Length | Mass |
|---|---|---|---|
| 1 | Box truck (rigid, no trailer) | 9.6 m | 14 t |
| 2 | Tractor + 13.6 m semi-trailer | 16.6 m | 40 t |
| 3 | B-double: 11.5 m lead trailer + 7.8 m semi (no dolly) | 20.3 m | 52 t |
| 4 | B-double: 7 m lead trailer + 13.6 m semi (no dolly) | 21.7 m | 56 t |
| 5 | HCT A-double: 13.6 m semi + dolly + 13.6 m semi | 32.5 m | 74 t |

## Controls (Settings)

- **Controller**: left stick steers, RT gas, LT brake, RB/LB gear selector (R N D), X parking brake, Y camera, Start pause
- **Steering wheel**: drag the on-screen wheel (double tap = centre)
- **Arrows**: hold left/right, self-centres when released
- **Arrows + wheel**: arrows turn the on-screen wheel

The steering ratio is adjustable (1.5 to 4.5 turns lock to lock; a real truck is ~4), and so is
whether the on-screen wheel returns to centre by itself: never, while moving (like a real
truck: faster = quicker return, default) or always.

## Realism

- Kinematic trailer model: trailer axles follow their hitch without sliding sideways, so
  reversing is unstable and needs constant correction, like the real thing.
- Automated 12-speed gearbox with engine rpm and auto shifting, R / N / D selector that only
  changes direction at a standstill. No creep: release the gas and the truck rolls to a stop
  and holds itself. Touch pedals are analog (press higher = more); while the clutch slips the
  pedal asks for a speed, so a light touch gives a steady crawl. Reverse tops out at ~10 km/h.
- Parking brake: the level only counts when you set it, fully inside the bay.
- Mirrors: left and right views from the cab, flipped like real mirrors. The driver sits on
  the left, so the right side is the blind side.
- Jackknife at 85 degrees, reverse beeper, air brake sound.

## Features

- 7-8 levels per truck (35 total), including expert and night levels, plus a daily challenge
  and a random level generator. Stars for time, pull-ups and accuracy; best times saved.
- Free roam: an endless lot with painted practice bays, cone slaloms and cone boxes.
- Top-down and chase cameras, drag the map to look around, pinch to zoom.
- Mirrors (tap one to switch between main and wide-angle).
- "Show me how": a ghost truck replays a parking path found by the solver (costs a star).
- Replay of your run from the result screen.
- Night levels with headlights, reverse lights, yard lamps and dock lights.
- Sound: engine, reverse beeper, air brake, gear shifts. Vibration on contact.

## Levels

Levels are generated from templates (`www/js/levels.js`): `back` (straight / offset /
angled reverse into a slot) and `bay` (drive past, reverse into a bay at 30-90 degrees,
driver's side or blind side). Each level is one line, for example:

```js
{ id: "s4", name: "Alley dock", template: "bay", angle: 90, roadWidth: 21, bayWidth: 3.6 }
```

The bay length is sized to the vehicle automatically. There's also a random level
generator and an endless free-roam lot with practice bays and cones.

## Solver

`www/js/solver.js` proves levels are possible. The no-slip trailer model is reversible, so
if the rig can drive *forward* out of the parked position and end up straight on the road
without touching anything, then reversing along exactly that path parks it. Forward driving
is stable, so a small beam search finds such a path in well under a second. The tests use it
on every level, and the in-game ghost demo replays the path it finds.

## Tests

`npm test` checks the trailer physics, the gearbox (no creep, auto-hold, crawl control),
that every level starts clear of obstacles and has a bay the rig fits in, and that every
hand-made level (plus a sample of random ones) is solvable.
