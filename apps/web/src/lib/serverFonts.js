import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import { FONTS } from "./fonts.js";

// Loads the Design Studio's fonts on the server, to outline text for cut jobs.
// The files live in apps/web/public/fonts. On Vercel, public files are served
// by the CDN and may not be inside the function, so if reading the file fails
// the font is downloaded from the site itself.

const cache = new Map();

async function readFontBytes(file, origin) {
  const name = path.basename(file);
  // Scoped to the fonts folder, so the build traces only the fonts.
  try {
    return await fs.readFile(path.join(process.cwd(), "public", "fonts", name));
  } catch {
    // Not inside this function's files: download it from the site instead.
  }
  if (!origin) throw new Error(`Font file ${file} not found on the server`);
  const response = await fetch(new URL(file, origin));
  if (!response.ok) throw new Error(`Could not download font ${file} (${response.status})`);
  return Buffer.from(await response.arrayBuffer());
}

/** Map of font name -> parsed opentype.js Font, for the names given. */
export async function loadServerFonts(names, origin) {
  const { parse } = await import("opentype.js");
  const entries = await Promise.all([...new Set(names)].map(async (name) => {
    const info = FONTS[name];
    if (!info) throw new Error(`Unknown font: ${name}`);
    if (!cache.has(name)) {
      cache.set(name, readFontBytes(info.file, origin).then((bytes) => parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))).catch((error) => {
        cache.delete(name);
        throw error;
      }));
    }
    return [name, await cache.get(name)];
  }));
  return Object.fromEntries(entries);
}
