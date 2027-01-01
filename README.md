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
| Zoom | Wheel or scroll | |
| Rotate and tilt | Right-drag, or Alt-drag (Option on a Mac) | Q / E and R / F |
| Choose a tool | | 1 to 7, or Esc for Move |
| Brush size | | [ and ] |
| Undo and redo | | Ctrl+Z and Ctrl+Y (Cmd on a Mac) |

The current map is saved in the browser as you work. There is only one, and browsers keep it
separately for each address, so use Export and Import to keep copies or to move a map to another
device or address.

## Placeholder art

Trees and rocks use temporary models that are not part of this repository. Without them the
game still runs, and draws gray cones instead.

To get them:

1. Download the **Nature Kit** from <https://kenney.nl/assets/nature-kit> (made by Kenney,
   licensed [CC0](https://creativecommons.org/publicdomain/zero/1.0/)). This project was set up
   with version 2.1.
2. From the root of this repository, unpack its glTF models:

   ```sh
   unzip -j path/to/kenney_nature-kit.zip 'Models/GLTF format/*.glb' License.txt -d public/placeholder
   ```

3. Download the free Standard version of the **Stylized Nature MegaKit** from
   <https://quaternius.com> (made by Quaternius, also CC0), and unpack the models in use:

   ```sh
   unzip -j 'path/to/Stylized Nature MegaKit[Standard].zip' 'glTF/CommonTree_1.*' 'glTF/DeadTree_1.*' 'glTF/Bark_*' glTF/Leaves_NormalTree_C.png License_Standard.txt -d public/placeholder/stylized-nature
   ```

4. Reload the page.

`src/world/entity-types.ts` decides which model each entity type uses.

## Asset browser

With the dev server running, <http://localhost:5173/assets.html> shows every model and image in
the asset kits. It is a development tool and is not part of the production build.

It reads the kits from `kits/`, which is not in this repository either. Download any of these
(all CC0) and unpack them from the root of this repository:

- [Nature Kit](https://kenney.nl/assets/nature-kit)
- [Tower Defense Kit](https://kenney.nl/assets/tower-defense-kit)
- [Particle Pack](https://kenney.nl/assets/particle-pack)
- [Smoke Particles](https://kenney.nl/assets/smoke-particles)
- Stylized Nature MegaKit, the free Standard version, from [Quaternius](https://quaternius.com)

```sh
mkdir -p kits
unzip path/to/kenney_nature-kit.zip 'Models/GLTF format/*' License.txt -d kits/nature-kit
unzip path/to/kenney_tower-defense-kit.zip 'Models/GLB format/*' License.txt -d kits/tower-defense-kit
unzip path/to/kenney_particle-pack.zip 'PNG (Transparent)/*' License.txt -d kits/particle-pack
unzip path/to/kenney_smoke-particles.zip 'PNG/*' license.txt -d kits/smoke-particles
unzip 'path/to/Stylized Nature MegaKit[Standard].zip' 'glTF/*' License_Standard.txt -x '*.ini' -d kits/stylized-nature-megakit
```

Other kits work too: each folder in `kits/` is a kit, and its `.glb`, `.gltf` and `.png` files
are listed.

## How it fits together

- `src/world/`: maps and their data, with no rendering. Heights, entities, the ground grid,
  generation, saving and map files.
- `src/editor/`: the tools that change a map, and undo.
- `src/render/`: draws the map with three.js. `game-view.ts` owns the scene and the frame loop.
- `src/ui/` and `src/App.tsx`: the interface, in SolidJS.
- `tests/`: unit tests for everything that works without a GPU.

Conventions and decisions:

- One unit is one meter. x points east, z points south and y points up, with the sea at 0.
- Heights are samples 1m apart, stored as 16-bit steps of 1/64m. Terrain comes in chunks of 64m,
  so map sides are multiples of that.
- The ground grid has 2m cells. It stores facts, such as slope and height, and not whether a cell
  is passable. That depends on who is asking, so units compare the facts with their own limits.
- Trees and rocks are entities, separate from the grid. Each has a type name, such as `tree`, which
  decides its model and starting values. The grid only records which entity occupies a cell.
- An entity's strength is its resistance to a hit, and its integrity is its current condition. Both
  range from 0 to 1.
- Maps are saved whole, so changing the generator never alters existing maps.
