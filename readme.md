# Vec2Laser Studio

Design artwork and prepare laser jobs in one desktop app for GRBL 1.1 USB controllers.

**[Download the desktop app](#download)** · **[Open the browser preview](https://merlinhof.github.io/vec2laser/studio/)**

## Download

| macOS | Windows | Linux |
| :--- | :--- | :--- |
| [Apple Silicon](https://github.com/MerlinHof/vec2laser/releases/download/v0.13.5/Vec2Laser-Studio-0.13.5-mac-arm64.dmg) · [Intel](https://github.com/MerlinHof/vec2laser/releases/download/v0.13.5/Vec2Laser-Studio-0.13.5-mac-x64.dmg) | [Windows x64](https://github.com/MerlinHof/vec2laser/releases/download/v0.13.5/Vec2Laser-Studio-0.13.5-win-x64.exe) | [Debian / Ubuntu x64](https://github.com/MerlinHof/vec2laser/releases/download/v0.13.5/Vec2Laser-Studio-0.13.5-linux-amd64.deb) |

**Desktop downloads: v0.13.5.** [Checksums](https://github.com/MerlinHof/vec2laser/releases/download/v0.13.5/SHA256SUMS.txt)

The Mac and Windows packages aren't signed for public distribution. If your system blocks installation, use the browser preview or the local browser option below rather than disabling security protections.

## Design, assign, preview

1. **Design Studio.** Use **Pen** to draw on the canvas. Click for corners, drag for curves, and press Enter to finish. Double-click a vector or select **Edit vector points** to move anchors and Bézier handles. Use the same corner controls for rectangles and compatible vector paths.
2. **Workbench.** Open or save from **Project**. In **Operations**, select objects, letters or paths and assign Cut, Score, Engrave outline, Engrave fill or Skip. Use the pencil next to an operation to edit its settings. Power is a percentage of the connected controller’s configured maximum; operation settings stay with this app install, not the project.
3. **Order and review.** Under **Operations → Layers**, drag the grip to reorder within Engraving or Cuts. Engraving always runs first. Surface line is a vector marking pass with its own settings; choose settings appropriate to the material. Use **Prepare** for connection, machine settings, toolpath preview and Start job. Switch between **Canvas** and **Preview** at the top of the canvas.

![Vec2Laser Workbench with its floating project sidebar](docs/images/canvas-workbench.webp)

<details>
<summary>Text, SVG and canvas tips</summary>

- Built-in text stays editable. Assign individual letters without converting the text. Outline engraving follows the vectors; fill engraving scans the painted area. **Convert to outlines** is for editing nodes. The built-in outline fonts cover Latin characters; import outlined SVG for other scripts.
- For simple SVG imports, **Separate selected SVG** makes elements independently assignable. **Separate path segments** creates individual strokes and leaves them skipped until you assign them.
- In either canvas, Ctrl-click (Cmd-click on Mac) to add or remove objects from the selection. In Design Studio, drag a side to resize one dimension or a corner to resize both. Hold Shift to preserve proportions. Expand a group in Layers or double-click it on the canvas to edit its contents.
- Studio rulers show artboard millimetres at any zoom. Drag the grip at the left of a layer to reorder it among its siblings, or focus the grip and press Up or Down.
- For a straight-segment vector, enter **Edit vector points** and select a corner to override its radius in millimetres. Leave it blank to inherit the layer radius, or enter 0 to keep that corner sharp.
- To make a clipping mask, select the artwork and a rectangle or ellipse above it, then choose **Use as mask**. The mask remains editable and is included in design SVG and PNG exports. The Workbench applies the same masks to its preview, engraving and cut paths. A mask crops existing strokes; it does not add a cut along the mask edge.
- In Workbench, drag artwork to move the whole design, or enter its top-left X/Y in **Prepare → Design position**. Drag empty space or hold Space and drag over artwork to pan. Scroll to zoom, or use **Fit** to recenter. **Outline** shows a loose, rounded exterior silhouette without interior holes.
- In Design Studio, use **File → Copy/Cut/Paste layers** or Ctrl/⌘ C, X and V to reuse artwork. The layer clipboard stays inside the open app and preserves groups and masks. Press **F** on the canvas to fit the selection (or the artboard when nothing is selected); returning from Workbench keeps the Design Studio view. Arrow keys move the selection by 1 mm in artboard coordinates; hold Shift for 10 mm.
- Images support fill engraving and outline cutting. Cut follows all alpha contours on transparent images, including holes, and the image edge on opaque images. Red lines show these contours on the canvas. Complex SVG filters, masks and clipping may need to be flattened in the source application.

</details>

## Connecting a machine

The desktop app reads available controller settings over USB but doesn't change firmware. Bluetooth and Wi-Fi are not supported. The browser preview is for editing and on-screen checking; it never sends machine commands. **Outline** on the canvas never moves the machine. To check placement on the material, use **Prepare → Trace outline on machine**. It follows the same exterior contours with the laser off; there is no low-power beam preview.

No physical laser was tested for this release. Follow your machine manufacturer's setup instructions, verify the work origin and clearance, and stay at the machine. Software cancellation is not a substitute for the physical emergency stop.

<details>
<summary>Run locally in Chrome or Edge, or build from source</summary>

[Download and unzip the source](https://github.com/MerlinHof/vec2laser/archive/refs/heads/main.zip). Run `python3 backend/server.py --open` (Windows: `py backend/server.py --open`) with Python 3.9+. Open [127.0.0.1:8766](http://127.0.0.1:8766) if a browser tab doesn't open. USB requires Web Serial.

For desktop development, run `npm ci`, `npm test`, and `npm start`. Use `npm run dist` for packaging or `node scripts/build-demo.mjs` for the static browser preview.

</details>

[License](LICENSE) · [Outline font license](studio/fonts/LICENSE-Liberation.txt)
