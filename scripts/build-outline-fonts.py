"""Generate Vec2Laser glyph tables from unmodified Liberation 2 Bold fonts.

Usage: python scripts/build-outline-fonts.py <fonts-directory>
Requires fontTools. The app uses the generated outline coordinates, not system
fonts, so preview, SVG export and toolpaths agree across platforms.
"""
import json
import sys
from pathlib import Path
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen

folder = Path(sys.argv[1])
output = Path(__file__).resolve().parents[1] / "studio" / "fonts"
for family, name in (("sans", "Sans"), ("serif", "Serif"), ("mono", "Mono")):
    with TTFont(folder / f"Liberation{name}-Bold.ttf") as font:
        glyphs = font.getGlyphSet()
        cmap = font.getBestCmap()
        table = {}
        for cp, key in cmap.items():
            if not (32 <= cp <= 383 or cp in (0x2013,0x2014,0x2018,0x2019,0x201c,0x201d,0x2022,0x2026,0x20ac)):
                continue
            pen = SVGPathPen(glyphs)
            glyphs[key].draw(pen)
            table[chr(cp)] = [glyphs[key].width, pen.getCommands()]
        data = {"size": font["head"].unitsPerEm, "glyphs": table}
        (output / (family + ".mjs")).write_text(
            "// Vec2Laser outline data; see LICENSE-Liberation.txt. Generated, do not edit.\nexport default "
            + json.dumps(data, ensure_ascii=True, separators=(",", ":")) + ";\n", encoding="utf-8"
        )
