# Vendored libraries

`three.min.js` is a build of [three.js](https://threejs.org/) 0.187.0 (MIT licence, see `three.LICENSE`), bundled
with only the classes the 3D factory floor uses (`src/dashboard/floor3d.js`). It is committed here so the
dashboard works offline and the project keeps no npm dependency for it.

To rebuild: `npm pack three@0.187.0`, then bundle a file that re-exports the names used by `floor3d.js` from
`build/three.module.js` with esbuild (`--bundle --minify --format=esm`).
