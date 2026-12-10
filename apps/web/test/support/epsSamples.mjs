// EPS files built in code for tests: what Illustrator and CorelDRAW write,
// trimmed to the parts SignForge reads.
import UTIF from "utif";

const enc = (text) => new Uint8Array(Buffer.from(text, "latin1"));

/** Plain EPS with an EPSI preview (4x2, 1 bit), the bounding box at the end, and spot colors. */
export function epsiSample() {
  return enc([
    "%!PS-Adobe-3.0 EPSF-3.0",
    "%%Creator: Adobe Illustrator(R) 24.0",
    "%%Title: (cfc-logo.eps)",
    "%%CreationDate: 12/1/2026",
    "%%BoundingBox: (atend)",
    "%%DocumentProcessColors: Cyan Magenta",
    "%%+ Yellow Black",
    "%%DocumentCustomColors: (PANTONE 286 C)",
    "%%+ (PANTONE 123 C)",
    "%%CMYKCustomColor: 1 0.66 0 0.02 (PANTONE 286 C)",
    "%%+ 0 0.24 0.94 0 (PANTONE 123 C)",
    "%%EndComments",
    "%%BeginPreview: 4 2 1 2",
    "% 50",
    "% A0",
    "%%EndPreview",
    "newpath 0 0 moveto 612 0 lineto stroke",
    "%%Trailer",
    "%%BoundingBox: 0 0 612 216",
    "%%HiResBoundingBox: 0 0 612 216",
    "%%EOF",
  ].join("\n"));
}

/** DOS EPS (binary header) with a 6x4 red TIFF preview, as CorelDRAW and older Illustrator write. */
export function dosSample() {
  const rgba = new Uint8Array(6 * 4 * 4);
  for (let i = 0; i < rgba.length; i += 4) rgba.set([200, 20, 30, 255], i);
  const tiff = new Uint8Array(UTIF.encodeImage(rgba, 6, 4));
  const ps = enc("%!PS-Adobe-3.0 EPSF-3.0\r\n%%Creator: CorelDRAW\r\n%%BoundingBox: 0 0 1728 576\r\n%%EndComments\r\nshowpage\r\n%%EOF\r\n");
  const header = new Uint8Array(30);
  const view = new DataView(header.buffer);
  header.set([0xc5, 0xd0, 0xd3, 0xc6]);
  view.setUint32(4, 30, true);
  view.setUint32(8, ps.length, true);
  view.setUint32(20, 30 + ps.length, true);
  view.setUint32(24, tiff.length, true);
  view.setUint16(28, 0xffff, true);
  const out = new Uint8Array(30 + ps.length + tiff.length);
  out.set(header);
  out.set(ps, 30);
  out.set(tiff, 30 + ps.length);
  return out;
}
