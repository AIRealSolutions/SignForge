// Fonts available in the Design Studio.
//
// They are open-licensed (SIL OFL, files and licenses in public/fonts) so the
// exact same outlines can be bundled, previewed and cut. Each one stands in for
// a common commercial face that cannot be redistributed.

export const FONTS = {
  "Archivo Black": { file: "/fonts/archivo-black-latin-400-normal.woff", similarTo: "Arial Black" },
  Arimo: { file: "/fonts/arimo-latin-700-normal.woff", similarTo: "Arial Bold" },
  Anton: { file: "/fonts/anton-latin-400-normal.woff", similarTo: "Impact" },
  Gelasio: { file: "/fonts/gelasio-latin-700-normal.woff", similarTo: "Georgia Bold" },
};

export const DEFAULT_FONT = "Archivo Black";

/** Maps font names saved by earlier drafts to their open replacements. */
export const LEGACY_FONTS = {
  "Arial Black": "Archivo Black",
  Arial: "Arimo",
  Impact: "Anton",
  Georgia: "Gelasio",
};

export function normalizeFont(name) {
  if (FONTS[name]) return name;
  return LEGACY_FONTS[name] || DEFAULT_FONT;
}

const cache = new Map();

/** Loads and parses the fonts needed for outlining (browser only). */
export async function loadFonts(names) {
  const { parse } = await import("opentype.js");
  const entries = await Promise.all([...new Set(names)].map(async (name) => {
    if (!cache.has(name)) {
      const info = FONTS[name];
      if (!info) throw new Error(`Unknown font: ${name}`);
      cache.set(name, fetch(info.file).then((response) => {
        if (!response.ok) throw new Error(`Could not download font ${name}`);
        return response.arrayBuffer();
      }).then((buffer) => parse(buffer)).catch((error) => {
        cache.delete(name);
        throw error;
      }));
    }
    return [name, await cache.get(name)];
  }));
  return Object.fromEntries(entries);
}
