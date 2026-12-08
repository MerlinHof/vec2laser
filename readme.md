# Vec2Laser Studio

Design artwork and prepare laser jobs in one app, with a separate workspace for each.

**[Try the online demo →](https://merlinhof.github.io/vec2laser/studio/)** · No download, no account, no hardware connection.

## Download the desktop app

| macOS | Windows | Linux |
| :--- | :--- | :--- |
| [Apple Silicon (.dmg)](https://github.com/MerlinHof/vec2laser/releases/download/v0.4.0/Vec2Laser-Studio-0.4.0-mac-arm64.dmg) · [Intel (.dmg)](https://github.com/MerlinHof/vec2laser/releases/download/v0.4.0/Vec2Laser-Studio-0.4.0-mac-x64.dmg) | [Windows x64 (.exe)](https://github.com/MerlinHof/vec2laser/releases/download/v0.4.0/Vec2Laser-Studio-0.4.0-win-x64.exe) | [Debian / Ubuntu x64 (.deb)](https://github.com/MerlinHof/vec2laser/releases/download/v0.4.0/Vec2Laser-Studio-0.4.0-linux-amd64.deb) |

**Current installers: v0.4.0.** The split Workbench and Design Studio are in newer builds. The downloads above are the full app, including USB support; Python is not needed. [SHA-256 checksums](https://github.com/MerlinHof/vec2laser/releases/download/v0.4.0/SHA256SUMS.txt)

The Mac and Windows installers aren't signed for public distribution. If your system blocks the app, use the online demo or the local browser option below rather than disabling security protections.

## Two workspaces, one project

1. **Workbench** is where you import artwork, open and save projects, review laser settings and the controller profile, and preview or simulate a job.
2. **Design Studio** is where you draw shapes, lay out text and images, and edit SVG paths. Open it from the Workbench. Go back to job setup when you're done; you don't need to export and re-import your design.
3. **Preview job** shows the planned toolpath. Use **Simulate job** to try it without a device. For hardware, choose **Connect via USB** and check your material settings and physical setup before starting.

In the Workbench, assign **Engrave**, **Score**, **Cut**, or **Skip** beside each layer. For a simple SVG with multiple paths or shapes, **Separate SVG elements** makes each its own layer. The separated layers start as Skip until assigned. Open **Engrave, Score & Cut settings** to set each operation’s speed, output, and passes, plus line spacing for engraving. Engraving and scoring run before cutting.

![Laser Workbench showing the job preview and setup sidebar](docs/images/split-workbench.webp)

![A vector path open in the Design Studio's SVG editor](docs/images/studio-vector.webp)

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
