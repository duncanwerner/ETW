# Tower defense

A terrain editor and, eventually, a tower defense game. Built with Vite, SolidJS and three.js.

```sh
npm install
npm run dev     # start the dev server
npm run tunnel  # share the running dev server at a temporary public address (needs cloudflared)
npm test        # run the unit tests
npm run build   # type-check and build for production
```

`npm run tunnel` needs the dev server running on port 5173. Anyone with the address it prints can
reach the dev server, including the source code, so stop it when you are done.

## Controls

| Action | Mouse or trackpad | Keys |
| --- | --- | --- |
| Move | Drag with the Move tool, or middle-drag | WASD or arrows |
| Zoom | Wheel, scroll or pinch, or Shift-drag up and down | |
| Rotate and tilt | Right-drag, or Alt-drag (Option on a Mac) | Q / E and R / F |
| Follow a unit | Select it and press Follow in its panel. Moving the camera ends it | |
| Choose a tool | | 1 to 9 and 0, L for Lightning, U for Unit, B for Beacon, Z for Zone, V for Select, or Esc for Move |
| Brush size | | [ and ] |
| Turn a unit | Drag while placing it | |
| Move what is selected | Drag it with the Select tool | |
| Remove what is selected | | Delete |
| Finish a zone | Click its first corner again, or its last one twice | Enter |
| Take back a corner of a zone | | Backspace |
| Move a corner of a zone | Select the zone or the corner, then drag its post | |
| Undo and redo | | Ctrl+Z and Ctrl+Y (Cmd on a Mac) |

Play starts the game clock, and day and night pass with it. The day length sets the speed of the
whole game, so fires burn faster when days are shorter. Lock sun keeps the light as it is at the
start while time passes.

The game runs on a copy of the map: the editing tools still work, but Stop discards their changes
and returns to the map as it was. Each game goes differently, and Replay plays the last one again: it goes
the same way until you do something different. The Ignite, Explode and Lightning tools are only there during a game.

During a game, units make their way to the nearest goal beacon of their team, and stop near it. Select
one to see what it knows, what it is doing and the route it plans, as a yellow line. Red circles on its
map are places it stays away from because it went in circles there.

The Select tool shows the data of the unit, beacon, zone, tree or rock you click, which updates during a game. Some
of it can be changed there, and dragging the thing itself moves it, where there is room. It stays
selected while you use other tools, until you press Esc.

The current map is saved in the browser as you work. There is only one, and browsers keep it
separately for each address, so use Export and Import to keep copies or to move a map to another
device or address.

## Placeholder art

Trees, rocks and grass use temporary models that are not part of this repository. Without them the
game still runs, and draws gray cones instead.

To get them:

1. Download the free Standard version of the **Stylized Nature MegaKit** from
   <https://quaternius.com> (made by Quaternius, licensed
   [CC0](https://creativecommons.org/publicdomain/zero/1.0/)).
2. From the root of this repository, unpack the models in use:

   ```sh
   unzip -j 'path/to/Stylized Nature MegaKit[Standard].zip' 'glTF/CommonTree_*' 'glTF/DeadTree_*' 'glTF/Rock_Medium_*' 'glTF/Bark_NormalTree*' 'glTF/Bark_DeadTree*' glTF/Leaves_NormalTree_C.png glTF/Rocks_Diffuse.png 'glTF/Grass*' License_Standard.txt -d public/placeholder/stylized-nature
   ```

3. Reload the page.

`src/world/entity-types.ts` decides which model each entity type uses.

The `auroch` unit uses a free sample tank by [MiaCat Studios](https://miacatt.itch.io). Its license allows
using it in a game, but not passing on the files, so everyone has to download `Auroch_Free_Sample.zip`
and prepare it, which needs `unzip`:

```sh
npm run prepare-auroch -- path/to/Auroch_Free_Sample.zip
```

This writes three levels of detail without textures, and the textures they share, to
`public/placeholder/auroch/`. It can be run again at any time. Textures are 2048 pixels wide, unless
you add another size, such as `1024`. Without the files, simple shapes stand in for the tank.

## Asset browser

With the dev server running, <http://localhost:5173/assets.html> shows every model and image in
the asset kits. It is a development tool and is not part of the production build.

It reads the kits from `kits/`, which is not in this repository either. Download any of these
and unpack them from the root of this repository. All but the last two are CC0:

- [Particle Pack](https://kenney.nl/assets/particle-pack)
- [Smoke Particles](https://kenney.nl/assets/smoke-particles)
- Stylized Nature MegaKit, the free Standard version, from [Quaternius](https://quaternius.com)
- Auroch, a tank with four levels of detail, from [MiaCat Studios](https://miacatt.itch.io). It may be
  used in games, but its files may not be passed on by themselves.
- [MetaWorldOS Tank Battle](https://metaworldos.com/en/game-assets/3d), tanks and things for a battlefield.
  Its license file says CC0, but its README and manifest call every model proprietary, so find out
  which is right before using them. Each has about 1.5 million triangles.

```sh
mkdir -p kits
unzip path/to/kenney_particle-pack.zip 'PNG (Transparent)/*' License.txt -d kits/particle-pack
unzip path/to/kenney_smoke-particles.zip 'PNG/*' license.txt -d kits/smoke-particles
unzip 'path/to/Stylized Nature MegaKit[Standard].zip' 'glTF/*' License_Standard.txt -x '*.ini' -d kits/stylized-nature-megakit
unzip path/to/Auroch_Free_Sample.zip './GLB/*' ./LICENSE.txt ./README.txt -d kits/auroch
unzip path/to/metaworldos-tank-battle-pack.zip -d kits/metaworldos-tank-battle
```

Other kits work too: each folder in `kits/` is a kit, and its `.glb`, `.gltf` and `.png` files
are listed.

## Effects lab

With the dev server running, <http://localhost:5173/effects.html> shows fire, smoke, explosions, lightning
and burning trees, each made from three different sets of art to compare. Like the asset browser, it is
a development tool, reads its art from `kits/`, and is not part of the production build.

It uses the Particle Pack and Smoke Particles from the list above, and animated sheets that Unity
[released under CC0](https://unity.com/blog/engine-platform/free-vfx-image-sequences-flipbooks).
To get those, from the root of this repository:

```sh
mkdir -p kits/unity-vfx
for name in Explosion00 Explosion01 Explosion02 Flame02 Flame03 WispySmoke01 WispySmoke03; do
  curl -L -o /tmp/$name.zip https://unity3d.com/files/labs/downloads/vfx/assets01/$name/$name-flipbooks.zip
  unzip -j /tmp/$name.zip '*.tga' -d kits/unity-vfx
done
```

`src/effects/effect-types.ts` describes the effects, and is the file to edit to tune them.
The bolt of lightning isn't made of particles: its shape and timing are in `src/effects/lightning.ts`.

## How it fits together

- `src/world/`: maps and their data, with no rendering. Heights, entities, the ground grid,
  generation, saving and map files.
- `src/editor/`: the tools that change a map, and undo.
- `src/game/`: what happens while playing: the clock, fires, explosions and craters, and what units
  sense, know, want and do.
- `src/render/`: draws the map with three.js. `game-view.ts` owns the scene and the frame loop.
- `src/effects/`: particle effects. `effect.ts` simulates them and `particle-renderer.ts` draws them.
  The effects lab shows all of them, and the game uses burning trees, explosions
  and lightning. `lightning.ts` makes up and draws the bolts.
- `src/ui/` and `src/App.tsx`: the interface, in SolidJS.
- `scripts/`: prepares downloaded art for the game.
- `tests/`: unit tests for everything that works without a GPU.

Conventions and decisions:

- One unit is one meter. x points east, z points south and y points up, with the sea at 0.
- Heights are samples 1m apart, stored as 16-bit steps of 1/64m. Terrain comes in chunks of 64m,
  so map sides are multiples of that.
- Each chunk is drawn with corners 1, 2 or 4m apart, as coarse as it can be while staying within about a pixel
  of the real ground. `src/render/terrain-levels.ts` chooses, and shadows use the same. Only drawing is
  affected: everything else reads heights from the heightmap.
- The ground grid has 2m cells. It stores facts, such as slope and height, and not whether a cell
  is passable. That depends on who is asking, so units compare the facts with their own limits.
- Trees and rocks are entities, separate from the grid. Each has a type name, such as `common tree`, which
  decides its model and starting values. The grid only records which entity occupies a cell.
- Entities of a traversible type, like grass, don't stop units. Grass doesn't occupy cells either, so
  things can be placed in it. The scatter tool's spacing only counts things in the same layer:
  grass, or everything else.
- Rocks tilt with the ground and sink until nothing hangs in the air, while trees and grass stand upright. This
  is worked out from the heights whenever they change, and not stored.
- Units are what teams have: vehicles, ships, aircraft, and also towers, which are units without any
  speed. They are apart from entities because they move. The type says what a unit can do, in
  `src/world/unit-types.ts`, and the unit itself only stores what differs. A type operates on any of
  land, water and air, with a top speed for each.
- Values that change for a while, such as the speed on a path, are worked out when needed and never
  stored, so they can't get stuck.
- Units with a real model, listed in `src/render/unit-models.ts`, are drawn in less detail the farther they
  are from the camera, with one batch for each level. The color of their team tints the whole model.
- Towers occupy cells and block movement, like rocks. They line up with the grid.
- Units have imperfect information. Each keeps a map of its surroundings in `src/game/local-map.ts`,
  and must decide by that and not by what is true. Only its sensors add to it, what it bumps into, and
  teammates nearby that tell where they are. It may know that another unit is there, but not its team. Everything keeps the time it was seen, and is trusted
  less as it ages. The maps start empty and aren't saved.
- Sensors are part of a unit's type: kinds are in `src/world/sensors.ts`. Trees stop vision but not
  lidar, and ground, rocks and towers stop both. Nearer units tell more: first a position, then a
  type, then a team, which lidar never tells. Both can judge its integrity, as a range that
  holds the truth: lidar more finely, and both more roughly from farther away.
- Each sensor has a narrow field of view and points in its own direction, relative to where the unit
  faces. It can also sweep, within bounds or all around. Units don't see what no sensor points at.
- Vision needs light. By moonlight it reaches a fifth as far, and so does telling types and teams apart.
  Units have lamps that can be turned on. They light the ground in `src/game/light-map.ts`, once for
  everyone, so any unit sees what stands in the light. A lamp itself is seen from afar, though not whose
  it is. Lidar needs no light, but can't tell paths from other ground.
- What sensors see is worked out in two ways, in `src/game/sight.ts`. The exact and slow one is for the
  sensor view of the selected unit, and shows what is really there. The fast one is for the game: each
  unit goes over its surroundings once for all its sensors, and each pair of units is checked once
  for both, over all that the sensors passed since the last look. They differ only slightly, at the edges of what is hidden.
- Beacons are places that mean something to a team, such as its goal. They are in
  `src/world/beacons.ts`, and aren't things: nothing senses, blocks or damages them. Units always know
  those of their own team, as a heading and distance, and never those of others. Those on the map are
  saved with it, and games can add more.
- Exclusive zones are polygons where only one team may build, in `src/world/zones.ts`. A zone
  that loses its third corner is gone. Like beacons they
  aren't things, and they are saved with the map. Nothing enforces them yet, and units don't know of them.
  They only show while placing or moving a tower and while drawing or selecting a zone, unless "Always
  show zones" is ticked. Hidden ones can't be clicked. `src/render/zone-layer.ts` draws them into a texture that the ground and the sea show, with at most 2048
  pixels along a side.
- What units want is decided by a strategy, in `src/game/strategies.ts`, from nothing but what they
  know. Strategies are interchangeable. How units then move is in `src/game/movement.ts`, in steps of
  the same length whatever the frame rate. They drive on the ground as it really is, so they can run
  into what they didn't know of, which stops them and goes on their map.
- Units plan their routes in `src/game/route.ts`, by travel time on their own map. Unknown ground counts
  as level and passable. They keep away from obstacles and from ground that they can't cross if there
  is room, and take corners in curves. They plan again when something turns out to be in the way, and
  now and then to see whether there is a quicker way. How much is searched in each step is limited, so
  some units may have to wait a moment for their turn.
- Units can go in circles, as they forget, and don't see past the edge of their map. So they remember
  roughly where they have been, in `src/game/trail.ts`, and prefer to leave their map elsewhere. One
  that still comes back to a place going the same way marks what is ahead as impassable for itself.
  Markers don't fade, but the oldest goes if no route is left.
- Units of a team that are within shouting distance tell each other where they are and how they move,
  but nothing of what they have seen. Aircraft don't. Units plan around those that stand, and steer
  around those that move, in `src/game/avoidance.ts`. Of two in a team, the one with the shorter way
  left goes first. How fast others move follows from seeing them twice.
- A team is just a name. Units are saved with the map.
- An entity's strength is its resistance to a hit, and its integrity is its current condition. Both
  range from 0 to 1.
- Particles are flat sprites that face the camera, moved and sorted on the CPU and drawn in one call.
  Sprite sheets differ in whether their colors are already multiplied by their opacity, which
  `src/effects/sheets.ts` records for each.
- An entity's status is a set of flags for what is happening to it, such as burning. Its burn time
  says how far the fire got, and everything about its looks follows from that. Integrity falls
  as it burns, to a tenth of what it was. Burning out clears the flag and makes the entity no longer
  combustible. Putting a fire out early would only clear the flag, so that it can burn again.
- Fire spreads at a rate per second of game time that falls off with distance along a bell curve, so
  the frame rate makes no difference. `src/game/fires.ts` has the numbers to tune.
- Paths are a layer with 1m squares that the terrain's shader paves, with stones it makes up. It stores
  how densely: where stones are missing, the ground shows. Paths are saved with the map. The
  scatter tool leaves them free, but painting one doesn't remove trees. The tool skips slopes
  over 45°.
- Burnt ground is another such layer, that the terrain's shader reads. It is a
  record of what happened, unlike the ground grid, and isn't saved with the map.
- `src/render/clouds.ts` draws clouds as one sheet 180m above the sea, and dims the sun on the
  ground and the sea where their shadows fall. Trees and units don't get these shadows. Clouds are
  only for show: they drift in real time, like the waves, and nothing in a game depends on them.
- Explosions lower integrity by distance and strength, remove what has none left, and set fire to
  things with the same formula that fires spread with. They dig craters into the game's copy of the
  map, which get deeper with each blast up to a limit. Lightning is an explosion to the simulation,
  and only looks different. The shape of a bolt is random, as nothing depends on it.
- `effects-renderer.ts` draws explosions, and the trees that are partly burned, one by one.
  `entity-renderer.ts` draws all other entities in batches, including charred trees.
- Anything that happens in a game runs on the seconds that the game clock returns, not on real time,
  so that pausing and the day length apply to it.
- `src/game/simulation.ts` runs a game in ticks of 1/60 of a second of game time, whatever the frame rate.
  The same map, seed and actions of the player at the same ticks give exactly the same game. So nothing
  that affects a game may depend on frames, real time or `Math.random`, and the player's tools have to go
  through the simulation for anything random. The seed also decides where sensors point at first and
  when units take their turns to look, which is why games differ. Actions aren't recorded yet.
- Flames and smoke in the game come from `kits/`, like in the effects lab, so the production build
  shows trees charring without them.
- Burning trees take their flame positions from the surface of their model, so new models need no
  setup. Parts whose material is named "leaves" or "grass" burn away, and the rest chars and stays.
- Grass is removed from the game's map when it has burned. Its fire is short and reaches less far than
  that of trees.
- Maps are saved whole, so changing the generator never alters existing maps.
