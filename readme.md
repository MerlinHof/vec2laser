# Vec2Laser Studio

Design artwork and prepare laser jobs in one desktop app for GRBL 1.1 USB controllers.

**[Download the desktop app](#download)** · **[Open the browser preview](https://merlinhof.github.io/vec2laser/studio/)**

## Download

| macOS | Windows | Linux |
| :--- | :--- | :--- |
| [Apple Silicon](https://github.com/MerlinHof/vec2laser/releases/download/v0.10.0/Vec2Laser-Studio-0.10.0-mac-arm64.dmg) · [Intel](https://github.com/MerlinHof/vec2laser/releases/download/v0.10.0/Vec2Laser-Studio-0.10.0-mac-x64.dmg) | [Windows x64](https://github.com/MerlinHof/vec2laser/releases/download/v0.10.0/Vec2Laser-Studio-0.10.0-win-x64.exe) | [Debian / Ubuntu x64](https://github.com/MerlinHof/vec2laser/releases/download/v0.10.0/Vec2Laser-Studio-0.10.0-linux-amd64.deb) |

**Desktop downloads: v0.10.0.** The v0.11.0 installers will appear here after packaging. [Checksums](https://github.com/MerlinHof/vec2laser/releases/download/v0.10.0/SHA256SUMS.txt)

The Mac and Windows packages aren't signed for public distribution. If your system blocks installation, use the browser preview or the local browser option below rather than disabling security protections.

## Design, assign, preview

1. **Design Studio.** Start with text and shapes, import SVG or images, or draw your own paths. Edit Bézier handles, round straight vector corners, and export SVG. Return to Workbench with the same project open.
2. **Workbench.** Open or save in **Project**; select artwork to open **Operations**. Connection and work area are in **Machine**. Use **Objects** for groups, **Letters / paths** for individual elements, **Strokes** for text segments, and Shift-click to build a selection. Red **Cut**, green **Score**, purple **Engrave outline**, blue **Engrave fill**, and dotted **Skip** are assigned here, not in the editor. Set speed, output, and passes under **Operation settings**.
3. **Preview job.** Review the actual toolpaths without connecting a machine. **Start job** requires a connected controller. **Downloads → Download project** saves the editable artwork and assignments together.

![Vec2Laser Workbench with its floating project sidebar](docs/images/canvas-workbench.webp)

<details>
<summary>Text, SVG and canvas tips</summary>

- Built-in text stays editable. Assign individual letters or strokes without converting the text. Outline engraving follows the vectors; fill engraving scans the painted area. **Convert to outlines** is for editing nodes. The built-in outline fonts cover Latin characters; import outlined SVG for other scripts.
- For simple SVG imports, **Separate selected SVG** makes elements independently assignable. **Separate path segments** creates individual strokes and leaves them skipped until you assign them.
- In Workbench, drag empty space or choose **Pan** and drag anywhere. Hold Space for temporary panning, wheel to zoom, or use **Fit** to recenter.
- Images can be engraved, not cut. Complex SVG filters, masks and clipping may need to be flattened in the source application.

</details>

## Connecting a machine

The desktop app reads available controller settings over USB but doesn't change firmware. Bluetooth and Wi-Fi are not supported. The browser preview is for editing and on-screen checking; it never sends machine commands. **Outline preview** does not move or fire hardware.

No physical laser was tested for this release. Follow your machine manufacturer's setup instructions, verify the work origin and clearance, and stay at the machine. Software cancellation is not a substitute for the physical emergency stop.

<details>
<summary>Run locally in Chrome or Edge, or build from source</summary>

[Download and unzip the source](https://github.com/MerlinHof/vec2laser/archive/refs/heads/main.zip). Run `python3 backend/server.py --open` (Windows: `py backend/server.py --open`) with Python 3.9+. Open [127.0.0.1:8766](http://127.0.0.1:8766) if a browser tab doesn't open. USB requires Web Serial.

For desktop development, run `npm ci`, `npm test`, and `npm start`. Use `npm run dist` for packaging or `node scripts/build-demo.mjs` for the static browser preview.

</details>

[License](LICENSE) · [Outline font license](studio/fonts/LICENSE-Liberation.txt)
