import "server-only";
import { PNG } from "pngjs";
import UTIF from "utif";
import { epsPreviewRgba, readEps } from "./eps";

const MAX_PREVIEW = 800;

/** Shrinks RGBA to fit within `max` pixels (nearest neighbor; previews are small). */
function fit({ width, height, rgba }, max = MAX_PREVIEW) {
  const scale = Math.min(1, max / Math.max(width, height));
  if (scale === 1) return { width, height, rgba };
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    const sy = Math.min(height - 1, Math.floor(y / scale));
    for (let x = 0; x < w; x += 1) {
      const sx = Math.min(width - 1, Math.floor(x / scale));
      out.set(rgba.subarray((sy * width + sx) * 4, (sy * width + sx) * 4 + 4), (y * w + x) * 4);
    }
  }
  return { width: w, height: h, rgba: out };
}

/** Reads an EPS and renders its embedded preview as PNG bytes. Returns { info, png (Buffer or null) }. */
export function inspectEps(bytes) {
  const info = readEps(bytes);
  if (!info.ok) return { info, png: null };
  const preview = epsPreviewRgba(bytes, UTIF);
  if (!preview) return { info, png: null };
  const { width, height, rgba } = fit(preview);
  const png = new PNG({ width, height });
  png.data = Buffer.from(rgba);
  return { info, png: PNG.sync.write(png) };
}
