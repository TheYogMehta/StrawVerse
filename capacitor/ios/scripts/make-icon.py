#!/usr/bin/env python3
"""Makes the iOS app icon from electron/assets/luffy.icns (ic10, 1024 px).

iOS needs a 1024 px icon with no alpha, so the image is flattened onto the brand
background. Standard library only. Run from anywhere: py capacitor/ios/scripts/make-icon.py
"""
import os
import struct
import sys
import zlib

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
SRC = os.path.join(ROOT, "electron", "assets", "luffy.icns")
DST = os.path.join(ROOT, "capacitor", "ios", "App", "App", "Assets.xcassets", "AppIcon.appiconset", "AppIcon-512@2x.png")
# Android's launcher background (capacitor/android/.../values/ic_launcher_background.xml)
BACKGROUND = (0x9C, 0x9D, 0x96)


def icns_entry(data, kind):
    assert data[:4] == b"icns", "not an icns file"
    i = 8
    while i < len(data):
        size = struct.unpack(">I", data[i + 4:i + 8])[0]
        if data[i:i + 4] == kind:
            return data[i + 8:i + size]
        i += size
    raise SystemExit(f"{kind!r} not found")


def png_rgba(png):
    """Decodes an 8-bit RGBA, non-interlaced PNG into rows of bytes."""
    assert png[:8] == b"\x89PNG\r\n\x1a\n", "not a PNG"
    i, idat = 8, b""
    while i < len(png):
        n = struct.unpack(">I", png[i:i + 4])[0]
        kind, body = png[i + 4:i + 8], png[i + 8:i + 8 + n]
        if kind == b"IHDR":
            w, h, depth, color, _, _, interlace = struct.unpack(">IIBBBBB", body)
            assert (depth, color, interlace) == (8, 6, 0), "expected 8-bit RGBA, not interlaced"
        elif kind == b"IDAT":
            idat += body
        i += 12 + n
    raw, bpp, stride = zlib.decompress(idat), 4, w * 4
    rows, prev, pos = [], bytearray(stride), 0
    for _ in range(h):
        f, line = raw[pos], bytearray(raw[pos + 1:pos + 1 + stride])
        pos += 1 + stride
        for x in range(stride):
            a = line[x - bpp] if x >= bpp else 0
            b = prev[x]
            c = prev[x - bpp] if x >= bpp else 0
            if f == 1:
                line[x] = (line[x] + a) & 255
            elif f == 2:
                line[x] = (line[x] + b) & 255
            elif f == 3:
                line[x] = (line[x] + (a + b) // 2) & 255
            elif f == 4:
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                line[x] = (line[x] + (a if pa <= pb and pa <= pc else b if pb <= pc else c)) & 255
        rows.append(line)
        prev = line
    return w, h, rows


def png_rgb(w, h, rows):
    def chunk(kind, body):
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))
    raw = b"".join(b"\x00" + bytes(r) for r in rows)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw, 9)) + chunk(b"IEND", b""))


def main():
    w, h, rows = png_rgba(icns_entry(open(SRC, "rb").read(), b"ic10"))
    assert (w, h) == (1024, 1024), f"ic10 is {w}x{h}, expected 1024x1024"
    out = []
    for line in rows:
        rgb = bytearray(w * 3)
        for x in range(w):
            r, g, b, a = line[x * 4:x * 4 + 4]
            for k, (fg, bg) in enumerate(((r, BACKGROUND[0]), (g, BACKGROUND[1]), (b, BACKGROUND[2]))):
                rgb[x * 3 + k] = (fg * a + bg * (255 - a) + 127) // 255
        out.append(rgb)
    with open(DST, "wb") as f:
        f.write(png_rgb(w, h, out))
    print(f"wrote {os.path.relpath(DST, ROOT)} ({w}x{h}, RGB)")


if __name__ == "__main__":
    sys.exit(main())
