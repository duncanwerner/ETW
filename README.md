# Tower defense

A terrain editor and, eventually, a tower defense game. Built with Vite, SolidJS and three.js.

```sh
npm install
npm run dev     # start the dev server
npm test        # run the unit tests
npm run build   # type-check and build for production
```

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

3. Reload the page.

`src/world/entity-types.ts` decides which model each entity type uses.
