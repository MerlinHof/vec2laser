<div align="center">

# Vec2Laser Studio

**Make your mark.** A local workspace for designing and previewing laser projects.

[Start here](#start-here) · [Your first project](#your-first-project) · [Machine compatibility](#machine-compatibility)

</div>

![Vec2Laser Studio welcome screen with a workshop illustration and a Start designing button](docs/images/studio-welcome.webp)

## Start here

**Desktop installers (full app):** Check [Releases](https://github.com/MerlinHof/vec2laser/releases) for a published installer. Test builds are available as artifacts from successful [Desktop packages](https://github.com/MerlinHof/vec2laser/actions/workflows/desktop.yml) runs (GitHub sign-in required). No Python or browser setup is needed in the desktop app.

| Platform | Package |
| --- | --- |
| macOS | DMG for Apple Silicon or Intel |
| Windows | x64 EXE installer |
| Linux | x64 Debian package (.deb) |

The desktop installers contain the full app, including USB controller support. The Mac and Windows packages are not signed for public distribution or notarized. If your system blocks one, use the local browser version instead of disabling security protections.

**[Try the online demo](https://merlinhof.github.io/vec2laser/studio/):** The GitHub Pages build is simulator-only. It has the editor, sample projects, import/export, and toolpath preview, but contains no hardware transport. See the [demo workflow](https://github.com/MerlinHof/vec2laser/actions/workflows/pages.yml) for deployment status.

<details>
<summary><strong>Run the local browser version</strong></summary>

[Download and unzip the source](https://github.com/MerlinHof/vec2laser/archive/refs/heads/main.zip). In the unzipped folder, run with Python 3.9 or later:

```sh
python3 backend/server.py --open
```

On Windows use `py backend/server.py --open`. If the browser doesn't open, visit [127.0.0.1:8766](http://127.0.0.1:8766). The launcher only serves files on your own computer; it cannot send commands to your machine.

</details>

## Your first project

1. **Start designing.** Drop in an SVG or image, or add text straight from the empty board. **Try the sample project** opens the Ridge & Pine example with no setup.
2. **Prepare & start.** Check the generated toolpath before choosing whether to simulate or connect. Blue means score, red means cut, gray means engrave. This is the actual planned path, not a prediction of the finish on your material.
3. **Use simulator → Start simulation.** No machine will move or fire. The simulator tests the workflow, not the physical result.

![The sample project in the editing workspace](docs/images/studio-workbench.webp)

![Review screen with the generated toolpath and Start simulation control](docs/images/studio-review.webp)

### Design directly in Studio

![Vector editor showing an imported SVG with Bézier handles and an element inspector](docs/images/studio-vector.webp)

- **Edit an import:** Select an SVG and choose **Edit SVG elements**, or double-click it. Select a path to drag anchors and Bézier handles. Use the segment inspector for exact coordinates, ellipse radii, rotation, and sweep.
- **Draw a path:** Choose **Vector**, place points, then finish the open path or close it. Turn a straight segment into a quadratic, cubic or elliptical arc, and adjust it before applying.
- **Shape the corners:** Add a box, then set its radius in millimetres and its smoothing independently. The artboard, SVG export and toolpath use the same corner geometry.
- **Keep your artwork editable:** Apply your changes as a single undoable edit and save a project file. SVG export writes vector content as paths and shapes, not a screenshot.

The editor covers standard paths, basic shapes and simple SVG text. Complex SVGs with clipping, filters, or CSS-based styling are not a full-fidelity round trip; flatten unsupported effects in the source app if they matter to the job.

### When you want more control

- **Design:** Import SVG, PNG, JPEG, WebP, GIF or BMP. Arrange, group, rotate, resize, and align layers. Select an image to adjust contrast, brightness, threshold or inversion. Select text or a shape to set fill and outline.
- **Prepare:** Set each layer to engrave, score, cut, or skip. Review estimated path time and warnings, or show the toolpath over the board. Adjust feed, output, raster pitch and passes under Advanced settings.
- **Save:** Use **File → Save project** for editable `.vec2laser` files, or export SVG and PNG artwork. **Resume draft** restores the local draft on the same browser or app. Save a project file to back it up or move it to another device.

On a phone, use **Design tools** to open the inspector and **Pan** to move around the board. Editing, previewing and simulation work without a hardware connection.

<img src="docs/images/studio-phone-welcome.webp" width="220" alt="Start screen on a phone"> <img src="docs/images/studio-phone-editor.webp" width="220" alt="Touch editing with the Design tools sheet open">

## Machine compatibility

- Hardware mode is for verified **GRBL 1.1 laser controllers** using Web Serial in the desktop app or a supported desktop browser such as Chrome or Edge. It checks existing controller settings; it does not change firmware settings.
- When a GRBL controller connects, Studio shows the firmware, configured travel and axis speed limits, max output, and homing/soft-limit status when reported. **Apply reported travel to artboard** copies X/Y travel into the design without moving any artwork. It does not configure the controller or establish physical clearance.
- Direct Bluetooth and Wi-Fi motion control are not implemented. A model having a wireless vendor app does not by itself establish GRBL compatibility.
- Studio uses positive work X/Y from a bottom-left origin. It does not configure work zero, home, unlock, measure travel, or detect obstacles. Preview presets are **not** material recommendations.
- Stay at the machine with the enclosure, interlocks, ventilation and physical emergency stop available. Software cancel is not an emergency stop; after a disconnect, machine state can be unknown.
- The controller workflow was tested with simulated responses, not a physical laser. Treat hardware operation as experimental.

## Development

```sh
npm ci
npm test
npm start
```

`npm run dist` makes the package for the host OS. The GitHub Actions matrix builds and smoke-tests each target and publishes installers and checksums as a GitHub preview release for each new package version. Browser launch instructions are above.

[License](LICENSE)
