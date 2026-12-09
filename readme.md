# Vec2Laser Studio

Design artwork and prepare laser jobs in one app, with a separate workspace for each.

**[Try the online demo →](https://merlinhof.github.io/vec2laser/studio/)** · No download, no account, no hardware connection.

## Download the desktop app

| macOS | Windows | Linux |
| :--- | :--- | :--- |
| [Apple Silicon (.dmg)](https://github.com/MerlinHof/vec2laser/releases/download/v0.7.0/Vec2Laser-Studio-0.7.0-mac-arm64.dmg) · [Intel (.dmg)](https://github.com/MerlinHof/vec2laser/releases/download/v0.7.0/Vec2Laser-Studio-0.7.0-mac-x64.dmg) | [Windows x64 (.exe)](https://github.com/MerlinHof/vec2laser/releases/download/v0.7.0/Vec2Laser-Studio-0.7.0-win-x64.exe) | [Debian / Ubuntu x64 (.deb)](https://github.com/MerlinHof/vec2laser/releases/download/v0.7.0/Vec2Laser-Studio-0.7.0-linux-amd64.deb) |

**Linked installers: v0.7.0.** The 0.8 canvas-first Workbench is newer than these downloads until the new packages publish. These are the full desktop apps, including the Workbench, Design Studio, and USB support. No Python required. [SHA-256 checksums](https://github.com/MerlinHof/vec2laser/releases/download/v0.7.0/SHA256SUMS.txt)

The Mac and Windows installers aren't signed for public distribution. If your system blocks the app, use the online demo or the local browser option below rather than disabling security protections.

## Two workspaces, one project

1. **Workbench** is where you import artwork, open and save projects, review laser settings and the controller profile, and preview or simulate a job.
2. **Design Studio** is where you draw shapes, lay out text and images, and edit SVG paths. Open it from the Workbench. Go back to job setup when you're done; you don't need to export and re-import your design.
3. **Preview job** shows the planned toolpath. Use **Simulate job** to try it without a device. For hardware, choose **Connect via USB** and check your material settings and physical setup before starting.

In the Workbench, click the canvas in **Objects** mode to select a group, or switch to **Paths** to select its children. **Shift-click** selects more than one. Assign red **Cut**, blue **Engrave**, green **Score** (line engraving), or dotted **Skip**. For simple imports, **Separate selected SVG** makes the SVG primitives independently selectable. **Separate path segments** turns an outlined path into individual open strokes; those strokes start skipped. Live text remains editable and engraves as a label. For individual letter strokes, use SVG text already converted to paths.

**Operation settings** stores independent speed, output, passes, and engraving line spacing with the project. **Machine settings** shows detected controller information and lets you set the project's work area. **Outline preview** draws the overall bounds on screen; it does not move or fire the machine. Use **Downloads → Download project** to keep an editable copy.

![Canvas-first Workbench showing the floating operations and project sidebar](docs/images/canvas-workbench.webp)

![Design Studio with its floating layers and design tools](docs/images/canvas-design.webp)

Design Studio supports SVG, PNG, JPEG, WebP, GIF and BMP imports. Draw or edit Bézier curves and elliptical arcs, group and align objects, set rounded corners and smoothing, and adjust image contrast or threshold. Save a `.vec2laser` file to retain editable layers, or export SVG or PNG artwork. Complex SVG filters, clipping, and CSS styling don't always round-trip.

The hosted demo runs the same interface as the desktop app with a simulator in place of hardware control. It never connects to a laser.

## Machine compatibility

USB support targets **GRBL 1.1 laser controllers**. The app reads available configuration, such as X/Y travel and feed limits, without changing firmware. Reported travel does not establish work zero or physical clearance. Direct Bluetooth and Wi-Fi are not supported. The hardware workflow has been tested against simulated controller responses, not a physical laser.

Stay at the machine and follow its manufacturer's safety instructions. Software cancellation is not a substitute for the physical emergency stop.

<details>
<summary>Run locally in Chrome or Edge instead</summary>

[Download and unzip the source](https://github.com/MerlinHof/vec2laser/archive/refs/heads/main.zip). From the folder, run `python3 backend/server.py --open` (Windows: `py backend/server.py --open`) with Python 3.9 or later. If a browser tab doesn't open, visit [127.0.0.1:8766](http://127.0.0.1:8766). The launcher serves only your own computer; hardware access requires Web Serial in the browser.

</details>

<details>
<summary>Build and test</summary>

Run `npm ci`, then `npm test` and `npm start`. Run `npm run dist` to package for your OS, or `node scripts/build-demo.mjs` to build the static simulator demo.

</details>

[License](LICENSE)
