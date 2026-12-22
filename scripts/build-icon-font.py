"""Subset the Material Symbols Outlined font to the icons this app actually uses.

Scans src/, open-sse/providers/registry and open-sse/config for icon names, resolves
them against the font's ligature table, pins the variable axes to the values the CSS
uses (FILL 0, wght 400, GRAD 0, opsz 20) and writes a static woff2 with only the
needed glyphs. fontTools is the only requirement (pip install fonttools brotli).

Usage: python scripts/build-icon-font.py
Output: src/app/fonts/material-symbols-outlined.woff2
"""

import io
import re
import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parent.parent
SOURCE_FONT = ROOT / "node_modules/material-symbols/material-symbols-outlined.woff2"
OUTPUT_FONT = ROOT / "src/app/fonts/material-symbols-outlined.woff2"
SCAN_DIRS = ["src", "open-sse"]
FALLBACK_TEXT = "abcdefghijklmnopqrstuvwxyz_0123456789 "
ICON_CLASS = "material-symbols-outlined"
QUOTED = re.compile(r"\b([a-z][a-z0-9_]{1,48})\b")
# Matches font-variation-settings in src/app/globals.css for .material-symbols-outlined
AXES = {"FILL": 0, "GRAD": 0, "opsz": 20, "wght": 400}


def ligature_targets(font):
    gsub = font["GSUB"].table
    cmap = font.getBestCmap()
    rev = {v: k for k, v in cmap.items()}
    out = {}
    for lookup in gsub.LookupList.Lookup:
        if lookup.LookupType != 7:
            continue
        for st in lookup.SubTable:
            st = st.ExtSubTable
            if not hasattr(st, "ligatures"):
                continue
            for first, ligs in st.ligatures.items():
                for lig in ligs:
                    text = "".join(chr(rev[c]) if c in rev else "?" for c in [first] + list(lig.Component))
                    out[text] = lig.LigGlyph
    return out


def source_files():
    for name in SCAN_DIRS:
        base = ROOT / name
        if not base.exists():
            continue
        for path in base.rglob("*"):
            if path.suffix in (".js", ".jsx", ".json", ".mjs", ".css") and path.is_file():
                yield path


def candidates():
    # Icons reach spans through props, ternaries, status maps and provider
    # metadata, so any short snake_case literal in UI code may be rendered.
    # Subsetting is cheap per glyph, a missing icon renders as a blank box.
    found = set()
    for path in source_files():
        src = path.read_text(encoding="utf-8", errors="ignore")
        found.update(QUOTED.findall(src))
    return found


def main():
    if not SOURCE_FONT.exists():
        sys.exit(f"missing {SOURCE_FONT} - run npm install first")
    source = SOURCE_FONT.read_bytes()
    font = TTFont(io.BytesIO(source))
    ligs = ligature_targets(font)
    glyph_order = set(font.getGlyphOrder())
    cmap = font.getBestCmap()

    names = sorted(n for n in candidates() if n in ligs)
    keep = {n for n in names if n in glyph_order}
    for name in names:
        target = ligs[name]
        if target in glyph_order:
            keep.add(target)
    # Some names are reachable only through an alias ligature (business -> domain),
    # so every codepoint mapped to a kept glyph is included, not just the direct one.
    codepoints = [cp for cp, g in cmap.items() if g in keep]

    pinned = instantiateVariableFont(font, AXES, inplace=False, updateFontNames=False)
    opts = subset.Options()
    opts.layout_features = ["*"]
    opts.layout_closure = False
    opts.flavor = "woff2"
    subsetter = subset.Subsetter(options=opts)
    subsetter.populate(text=FALLBACK_TEXT + "".join(chr(cp) for cp in codepoints))
    subsetter.subset(pinned)

    buf = io.BytesIO()
    pinned.save(buf)
    data = buf.getvalue()
    OUTPUT_FONT.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_FONT.write_bytes(data)
    (OUTPUT_FONT.parent / "material-symbols-icons.json").write_text(__import__("json").dumps(names), encoding="utf-8")
    print(f"{len(names)} icons: {len(source)} -> {len(data)} bytes ({OUTPUT_FONT.relative_to(ROOT)})")


if __name__ == "__main__":
    main()
