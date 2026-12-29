# MIZAAJ SPACES — Tile Start-up MVP

Static site (GitHub Pages): demo tile catalog + AI room visualizer + 3D room studio.

- `index.html` — catalog built from `catalog.json`
- `visualizer.html` — upload a room photo; AI detects floor & walls and renders tiles in perspective
- `Studio.html` — existing Three.js 3D room studio

## Demo disclaimer

All tile textures in `tiles/` are procedurally generated previews, and the 12 items in `catalog.json` are demo entries — not real manufacturer products. Replace `catalog.json` and `tiles/*.jpg` with the real range before launch. Keep the same JSON fields (`id`, `image`, `surfaces`, `sizes`, `finish`, `groutMm`, `groutColor`, `pattern`, etc.); no code changes needed.

## Visualizer notes

- Runs fully in the browser. AI models load from the jsDelivr CDN on first use (~55 MB, cached afterwards) via Transformers.js:
  - `Xenova/segformer-b2-finetuned-ade-512-512` (wall/floor/occluder understanding)
  - `Rishabh12j/depth-anything-v2-metric-indoor-small-ONNX` (metric room depth)
- Auto detection: guided-filter mask refinement, one homography per surface (floor + up to 3 walls), furniture/curtain/door/decor excluded via ADE20K masks, in-browser only.
- Manual controls per surface: drag 4 corners, Erase/Add brush, Reset Auto; tile picker, size presets + custom mm, scale 75–135%, grout/variation/pattern.
- Rendering: mipmapped texture sampling with perspective AA, photo-derived lighting/shadow preservation, contact AO and seam grout.
- Photos are processed in-browser and never uploaded to a server.
- Geometry, plane fitting and tile rendering live in `engine.js` (pure JS, shared with Node tests).

## Local preview & tests

```sh
python3 -m http.server 8000   # then open http://localhost:8000/
npm test                      # engine geometry/render tests (Node)
```

## Credits

- Sample room photos in `rooms/` are from Unsplash (free Unsplash License; no endorsement implied).
- Demo tile textures generated for this project.
