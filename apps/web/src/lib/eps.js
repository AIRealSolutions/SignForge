// Reads EPS files (Encapsulated PostScript, the usual vector logo format from
// designers and other sign shops) without running them: the size from the
// bounding box, the program that made it, its process and spot colors
// (Pantone names), and the small preview picture most EPS files carry
// (a TIFF in "DOS EPS" files, or an EPSI bitmap in the PostScript comments).
//
// Turning the PostScript itself into vectors needs a PostScript interpreter
// (Ghostscript), which SignForge does not include.

export const EPS_TYPE = "application/postscript";
export const EPS_TYPES = [EPS_TYPE, "image/x-eps", "image/eps", "application/eps", "application/x-eps"];
export const MAX_EPS_BYTES = 25 * 1024 * 1024;
const DOS_MAGIC = [0xc5, 0xd0, 0xd3, 0xc6];
const HEADER_BYTES = 256 * 1024;
const TRAILER_BYTES = 64 * 1024;

const latin1 = (bytes) => {
  let text = "";
  for (let i = 0; i < bytes.length; i += 8192) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  return text;
};
const u32 = (bytes, at) => (bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24)) >>> 0;

/** True for EPS by its first bytes: a DOS EPS header, or %!PS-Adobe-… EPSF. */
export function looksLikeEps(bytes) {
  if (DOS_MAGIC.every((value, i) => bytes[i] === value)) return true;
  const start = latin1(bytes.subarray(0, 64));
  return /^%!PS-Adobe-\d\.\d/.test(start);
}

/** Splits a DOS EPS into its PostScript part and its TIFF preview. Plain EPS: all PostScript. */
export function splitEps(bytes) {
  if (!DOS_MAGIC.every((value, i) => bytes[i] === value)) return { postscript: bytes, tiff: null };
  const psStart = u32(bytes, 4);
  const psLength = u32(bytes, 8);
  const tiffStart = u32(bytes, 20);
  const tiffLength = u32(bytes, 24);
  const inside = (start, length) => start > 0 && length > 0 && start + length <= bytes.length;
  return {
    postscript: inside(psStart, psLength) ? bytes.subarray(psStart, psStart + psLength) : new Uint8Array(0),
    tiff: inside(tiffStart, tiffLength) ? bytes.subarray(tiffStart, tiffStart + tiffLength) : null,
  };
}

/** DSC comment values ("%%Key: value", with "%%+" continuation lines). Later values (the trailer) win for (atend). */
function dscComments(text) {
  const found = {};
  let last = null;
  for (const line of text.split(/\r\n|\r|\n/)) {
    if (line.startsWith("%%+") && last) {
      found[last] += ` ${line.slice(3).trim()}`;
      continue;
    }
    const match = line.match(/^%%([A-Za-z]+):\s*(.*)$/);
    if (!match) { last = null; continue; }
    const [, key, value] = match;
    last = key;
    if (value.trim() === "(atend)" && found[key] !== undefined) continue;
    if (found[key] === undefined || found[key] === "(atend)" || /BoundingBox$/.test(key)) found[key] = value.trim();
    else if (key === "CMYKCustomColor" || key === "RGBCustomColor") found[key] += ` ${value.trim()}`;
  }
  return found;
}

/** "(PANTONE 286 C) (Black) Black" → ["PANTONE 286 C", "Black", "Black"] */
function nameList(value) {
  if (!value || value === "(atend)") return [];
  const names = [];
  const re = /\(((?:\\.|[^\\)])*)\)|(\S+)/g;
  let match;
  while ((match = re.exec(value))) names.push((match[1] ?? match[2]).replace(/\\(.)/g, "$1").trim());
  return names.filter(Boolean);
}

/** The EPSI preview bitmap, if the comments carry one: { width, height, depth, data (one byte per sample row-padded) }. */
function epsiPreview(text) {
  const begin = text.match(/^%%BeginPreview:\s*(\d+)\s+(\d+)\s+(\d+)\s+(\d+)\s*$/m);
  if (!begin) return null;
  const [width, height, depth] = [Number(begin[1]), Number(begin[2]), Number(begin[3])];
  if (!width || !height || ![1, 2, 4, 8].includes(depth) || width * height > 4_000_000) return null;
  const end = text.indexOf("%%EndPreview", begin.index);
  if (end < 0) return null;
  const hex = text.slice(begin.index + begin[0].length, end).replace(/^%/gm, "").replace(/[^0-9a-fA-F]/g, "");
  const rowBytes = Math.ceil((width * depth) / 8);
  if (hex.length < rowBytes * height * 2) return null;
  const data = new Uint8Array(rowBytes * height);
  for (let i = 0; i < data.length; i += 1) data[i] = parseInt(hex.substr(i * 2, 2), 16);
  return { width, height, depth, rowBytes, data };
}

/** Grayscale EPSI samples → RGBA (as the PostScript image operator reads them: 0 is black). */
export function epsiToRgba({ width, height, depth, rowBytes, data }) {
  const rgba = new Uint8Array(width * height * 4);
  const max = (1 << depth) - 1;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const bit = x * depth;
      const byte = data[y * rowBytes + (bit >> 3)];
      const sample = (byte >> (8 - depth - (bit & 7))) & max;
      const gray = Math.round((sample / max) * 255);
      const at = (y * width + x) * 4;
      rgba[at] = rgba[at + 1] = rgba[at + 2] = gray;
      rgba[at + 3] = 255;
    }
  }
  return rgba;
}

/**
 * What an EPS file says about itself. `bytes` is a Uint8Array of the whole file.
 * Returns { ok: false } when it is not an EPS file.
 */
export function readEps(bytes) {
  if (!looksLikeEps(bytes)) return { ok: false, error: "This is not an EPS file." };
  const { postscript, tiff } = splitEps(bytes);
  const head = latin1(postscript.subarray(0, HEADER_BYTES));
  const tail = postscript.length > HEADER_BYTES ? latin1(postscript.subarray(Math.max(HEADER_BYTES, postscript.length - TRAILER_BYTES))) : "";
  const comments = dscComments(`${head}\n${tail}`);
  const box = (comments.HiResBoundingBox || comments.BoundingBox || "").split(/\s+/).map(Number);
  const hasBox = box.length === 4 && box.every(Number.isFinite) && box[2] > box[0] && box[3] > box[1];
  const points = hasBox ? [box[2] - box[0], box[3] - box[1]] : null;
  const round = (value) => Math.round(value * 100) / 100;

  const spot = new Set(nameList(comments.DocumentCustomColors));
  // %%CMYKCustomColor: c m y k (Name) … also names spot colors
  for (const match of (comments.CMYKCustomColor || "").matchAll(/\(([^)]*)\)/g)) spot.add(match[1].trim());
  for (const match of (comments.RGBCustomColor || "").matchAll(/\(([^)]*)\)/g)) spot.add(match[1].trim());
  const process = nameList(comments.DocumentProcessColors);

  const preview = tiff ? { kind: "tiff" } : epsiPreview(head) ? { kind: "epsi" } : null;
  return {
    ok: true,
    dosHeader: bytes[0] === DOS_MAGIC[0],
    boundingBox: hasBox ? box : null,
    widthInches: points ? round(points[0] / 72) : null,
    heightInches: points ? round(points[1] / 72) : null,
    title: comments.Title ? nameList(comments.Title).join(" ") || comments.Title : null,
    creator: comments.Creator ? nameList(comments.Creator).join(" ") || comments.Creator : null,
    created: comments.CreationDate ? nameList(comments.CreationDate).join(" ") || comments.CreationDate : null,
    processColors: process,
    spotColors: [...spot].filter((name) => name && !["Cyan", "Magenta", "Yellow", "Black"].includes(name)),
    preview,
  };
}

/** The preview bitmap as RGBA, or null. Uses UTIF for TIFF previews (passed in so this file has no dependencies). */
export function epsPreviewRgba(bytes, UTIF) {
  const { postscript, tiff } = splitEps(bytes);
  if (tiff && UTIF) {
    try {
      const buffer = tiff.buffer.slice(tiff.byteOffset, tiff.byteOffset + tiff.byteLength);
      const ifds = UTIF.decode(buffer);
      const first = ifds[0];
      UTIF.decodeImage(buffer, first);
      const width = first.width;
      const height = first.height;
      if (!width || !height || width * height > 16_000_000) return null;
      return { width, height, rgba: new Uint8Array(UTIF.toRGBA8(first)) };
    } catch {
      return null;
    }
  }
  const epsi = epsiPreview(latin1(postscript.subarray(0, HEADER_BYTES)));
  return epsi ? { width: epsi.width, height: epsi.height, rgba: epsiToRgba(epsi) } : null;
}

/** One line for people and for the receptionist: "EPS · 8.5 × 3 in · made in Adobe Illustrator · spot colors: PANTONE 286 C". */
export function describeEps(info) {
  if (!info?.ok) return "EPS file (could not be read)";
  return [
    "EPS vector file",
    info.widthInches && `${info.widthInches} × ${info.heightInches} in`,
    info.creator && `made in ${info.creator}`,
    info.spotColors.length && `spot colors: ${info.spotColors.join(", ")}`,
    info.processColors.length && `process colors: ${info.processColors.join(", ")}`,
    info.preview ? "has a preview picture" : "no preview picture inside",
  ].filter(Boolean).join(" · ");
}
