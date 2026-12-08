<div align="center">

# Vec2Laser Studio

**Design, preview, and run GRBL engraving jobs from a local workspace.**

[Quick start](#quick-start) · [Job workflow](#job-workflow) · [Compatibility and safety](#compatibility-and-safety)

</div>

![Vec2Laser Studio with an example project combining a JPEG, an SVG, and editable type](docs/screenshots/01-workspace.webp)

## Quick start

[Download the repository ZIP](https://github.com/MerlinHof/vec2laser/archive/refs/heads/main.zip), unzip it, and from the repository folder run this with **Python 3.9 or newer**:

```sh
python3 backend/server.py --open
```

On Windows use `py backend/server.py --open`. If a tab doesn't open, visit **http://127.0.0.1:8766/**. The launcher serves Studio only on your computer. There is no Python package to install and the server cannot send machine commands.

Try **Example → Preview job → Use simulator → Run simulation** without connecting anything. The simulator checks the workflow and the streamer, not the physical outcome.

## Job workflow

1. **Design:** Import SVG, PNG, JPEG, WebP, GIF, or BMP. Arrange layers, add text and shapes, group, align, and adjust images for the job. The Inspector controls fill, outline, brightness, contrast, inversion, and threshold. Use **Job operation** to choose engraving, scoring, cutting, or skipping a layer.
2. **Preview:** Generate the toolpath and inspect it in the dialog or directly on the artboard. Blue marks score paths, red marks cut paths, and raster intensity is shown in gray. The view shows generated paths, **not** how a specific material will look after engraving.
3. **Run:** Start with the simulator. For hardware, use **Connect GRBL**, enter settings verified for your machine and material, generate a fresh preview, and verify the physical setup before starting. The job starts only after explicit confirmation.

| Image adjustments | Generated toolpath |
| :--- | :--- |
| ![Contrast slider and raster image in the design workspace](docs/screenshots/02-image-inspector.webp) | ![Actual toolpath, estimated time, warnings, and connection controls](docs/screenshots/03-toolpath.webp) |

| Directly on the artboard | Completed simulator run |
| :--- | :--- |
| ![Toolpaths drawn over the project artboard](docs/screenshots/04-artboard-preview.webp) | ![Simulator completed a simple job and reported Idle](docs/screenshots/05-simulator.webp) |

### Phone layout

On narrow screens the artboard stays in view, with a **Tools** button for the editing sheet. Design, preview, and simulation can be used without Web Serial.

<img src="docs/screenshots/06-phone-board.webp" width="225" alt="Phone artboard"> <img src="docs/screenshots/07-phone-tools.webp" width="225" alt="Phone with editing tools open"> <img src="docs/screenshots/08-phone-preview.webp" width="225" alt="Phone toolpath preview dialog">

## Compatibility and safety

- Hardware mode requires a desktop browser with Web Serial (such as Chromium-based Chrome or Edge) and a verified GRBL 1.1 laser controller. Studio checks the controller's existing laser mode and power scale without writing firmware settings.
- Studio uses **positive work X/Y** with the bottom-left artboard origin. It does not configure work zero, home, unlock, measure travel, or detect obstacles. Preview checks artboard bounds, not actual machine clearance. Never use the simulator presets as material or power recommendations.
- Software cancel requests a feed hold and soft reset, disconnects, and never resumes automatically. It is not a physical emergency stop. Stay at the machine with the enclosure, interlocks, ventilation, and emergency stop available. A browser or USB disconnect can leave machine state unknown.
- The transport was tested with simulated controller responses, including rejected commands, cancellation, and connection loss. **No physical machine was tested.** This is an experimental hardware release, not a certified controller.

## Design files and controls

**Save project** downloads a `.vec2laser` file with editable layers and embedded artwork. Open it using the file button beside Import. Export supports artwork SVG and transparent PNG; these are not machine jobs. Complex SVGs that cannot be outlined may be raster engraved instead. The editor reports unsupported outline content rather than approximating it silently.

| Action | Shortcut |
| :--- | :--- |
| Add to selection | Shift-click or Ctrl/⌘-click |
| Group / ungroup | Ctrl/⌘ + G / Shift + Ctrl/⌘ + G |
| Undo / redo | Ctrl/⌘ + Z / Shift + Ctrl/⌘ + Z |
| Pan / zoom | Space-drag or Alt-drag / mouse wheel |
| Nudge | Arrow keys on the board, Shift for larger steps |

## Development

```sh
node --test studio/*.test.mjs
```

`studio/model.mjs` manages projects and transforms; `studio/job.mjs` builds and previews paths; `studio/machine.mjs` handles validation, connection, and acknowledged streaming. The former Python serial controller and HTTP job endpoints were removed. The local launcher is a static file server.

[License](LICENSE)
