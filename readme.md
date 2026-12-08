<div align="center">

# Vec2Laser Studio

**A local layout studio for artwork, type, and vector designs.**

[Quick start](#quick-start) · [See the workspace](#workspace-tour) · [Controls](#controls) · [Project format](#projects-and-exports)

</div>

![Vec2Laser Studio with the Ridge & Pine example, a mixed JPEG and SVG design on a millimetre artboard](docs/screenshots/01-workspace.webp)

Studio keeps the original Vec2Laser layout: a blue sidebar, round controls, and a large canvas. It adds a separate design workspace for composing and exporting artwork. **Studio does not connect to, move, or fire a laser.** The original experimental controller is unchanged and is not part of this preview.

## Quick start

1. [Download the repository ZIP](https://github.com/MerlinHof/vec2laser/archive/refs/heads/main.zip) and unzip it, or clone the repository.
2. In the repository folder, start a local static server. This command does **not** launch the original machine controller:

   ```sh
   python3 -m http.server 8766 --bind 127.0.0.1
   ```

3. Open **http://127.0.0.1:8766/studio/**. Choose **Example** for a ready-to-edit project, or **Import artwork** for your own files.

No package install or Internet connection is needed after downloading the files. Studio works in a modern browser with JavaScript enabled. Desktop gives you the most room to work; the canvas and tools stack on narrower screens.

## Workspace tour

| Edit text and shapes | Keep track of layers |
| :--- | :--- |
| ![Text outline controls and a selected title on the canvas](docs/screenshots/02-type-inspector.webp) | ![Dark workspace with a selected SVG and its dimensions](docs/screenshots/03-dark-workspace.webp) |
| Use solid fill, outline, or both. Set fill and stroke colors and pick a typeface for editable text. | Select from Layers, reorder, lock, hide, duplicate, group, or ungroup. Edit positions and dimensions in millimetres. |

| Review the design | Work on a smaller screen |
| :--- | :--- |
| <img src="docs/screenshots/04-clean-preview.webp" width="700" alt="Clean preview with guides and selection handles hidden"> | <img src="docs/screenshots/05-phone.webp" width="310" alt="Phone layout with the canvas above the editing sidebar"> |
| Clean preview hides the grid and selection handles. It does not simulate a machine job. | The same project and design tools are available on a narrow screen. |

### Import → lay out → export

- **Import:** Drop one or more SVG, PNG, JPEG, WebP, GIF, or BMP files onto the artboard. SVGs stay vector artwork inside the layout; they are editable as placed objects, not individual paths. For complex SVGs, export a self-contained SVG first. External resources, scripts, and stylesheet rules are not imported.
- **Lay out:** Drag objects directly on the artboard. Use the handles to resize and rotate. Turn on the 5 mm snap grid for consistent placement or type exact numbers in the Inspector. Shift-select layers to group or align them.
- **Export:** Download an SVG or transparent PNG of the visible design. Save an editable Studio project if you want to make changes later.

## Controls

| Gesture | Result |
| :--- | :--- |
| Drag an object, corner, or top handle | Move, resize, or rotate |
| Shift-click or Ctrl/⌘-click | Add or remove a layer from the selection |
| Shift while moving or rotating | Constrain movement to one axis or rotate in 15° steps |
| Alt-drag, Space-drag, or middle-button drag | Pan the board |
| Mouse wheel or canvas zoom buttons | Zoom; choose **Fit** to reset |
| Arrow keys on the canvas | Nudge by 1 mm; hold Shift for 10 mm |
| Ctrl/⌘ + Z, Shift + Ctrl/⌘ + Z | Undo, redo |
| Ctrl/⌘ + G, Shift + Ctrl/⌘ + G | Group, ungroup |
| Ctrl/⌘ + D, Delete | Duplicate, delete |

## Projects and exports

**Save project** downloads a `.vec2laser` file with your artwork, text, groups, and layer state. Use the file icon next to **Import artwork** to reopen it. The browser also keeps a local draft when storage is available. Keep a project file for important work; large designs can exceed browser storage limits.

SVG and PNG are **artwork exports**, not machine jobs. SVG exports include visible vector and raster layers; raster sources remain raster. Different systems can substitute fonts when opening SVGs that contain editable text. PNG fixes the rendered appearance.

## Development

Studio is plain HTML, CSS, and JavaScript. The project and transformation model lives in `studio/model.mjs`, import handling in `studio/io.mjs`, and the interaction layer in `studio/app.mjs`.

```sh
node --test studio/model.test.mjs
```

See [LICENSE](LICENSE).
