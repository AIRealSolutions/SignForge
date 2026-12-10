import { test } from "node:test";
import assert from "node:assert/strict";
import UTIF from "utif";
import { PNG } from "pngjs";
import { describeEps, epsPreviewRgba, looksLikeEps, readEps, splitEps } from "../src/lib/eps.js";
import { dosSample, epsiSample } from "./support/epsSamples.mjs";

test("reads an Illustrator EPS: size from the trailer, creator, process and Pantone colors", () => {
  const info = readEps(epsiSample());
  assert.equal(info.ok, true);
  assert.deepEqual(info.boundingBox, [0, 0, 612, 216]);
  assert.equal(info.widthInches, 8.5);
  assert.equal(info.heightInches, 3);
  assert.equal(info.creator, "Adobe Illustrator(R) 24.0");
  assert.equal(info.title, "cfc-logo.eps");
  assert.deepEqual(info.processColors, ["Cyan", "Magenta", "Yellow", "Black"]);
  assert.deepEqual(info.spotColors, ["PANTONE 286 C", "PANTONE 123 C"]);
  assert.deepEqual(info.preview, { kind: "epsi" });
  assert.equal(describeEps(info), "EPS vector file · 8.5 × 3 in · made in Adobe Illustrator(R) 24.0 · spot colors: PANTONE 286 C, PANTONE 123 C · process colors: Cyan, Magenta, Yellow, Black · has a preview picture");
});

test("EPSI preview: 1-bit samples where 0 is black", () => {
  const { width, height, rgba } = epsPreviewRgba(epsiSample(), UTIF);
  assert.deepEqual([width, height], [4, 2]);
  // 0x50 = 0101 → black white black white; 0xA0 = 1010 → white black white black
  const grays = Array.from({ length: 8 }, (_, i) => rgba[i * 4]);
  assert.deepEqual(grays, [0, 255, 0, 255, 255, 0, 255, 0]);
});

test("reads a DOS EPS with a TIFF preview", () => {
  const bytes = dosSample();
  assert.equal(looksLikeEps(bytes), true);
  const { postscript, tiff } = splitEps(bytes);
  assert.match(Buffer.from(postscript).toString("latin1"), /^%!PS-Adobe-3\.0 EPSF/);
  assert.ok(tiff.length > 0);
  const info = readEps(bytes);
  assert.equal(info.dosHeader, true);
  assert.equal(info.creator, "CorelDRAW");
  assert.deepEqual([info.widthInches, info.heightInches], [24, 8]);
  assert.deepEqual(info.preview, { kind: "tiff" });
  const preview = epsPreviewRgba(bytes, UTIF);
  assert.deepEqual([preview.width, preview.height], [6, 4]);
  assert.deepEqual(Array.from(preview.rgba.subarray(0, 4)), [200, 20, 30, 255]);
  // and it encodes as a PNG
  const png = new PNG({ width: 6, height: 4 });
  png.data = Buffer.from(preview.rgba);
  assert.equal(PNG.sync.read(PNG.sync.write(png)).width, 6);
});

test("not EPS, broken headers and missing previews are handled", () => {
  assert.equal(readEps(new Uint8Array(Buffer.from("%PDF-1.7"))).ok, false);
  assert.equal(describeEps({ ok: false }), "EPS file (could not be read)");
  const noPreview = readEps(new Uint8Array(Buffer.from("%!PS-Adobe-3.0 EPSF-3.0\n%%BoundingBox: 0 0 0 0\n%%EndComments\n")));
  assert.equal(noPreview.ok, true);
  assert.equal(noPreview.widthInches, null);
  assert.equal(noPreview.preview, null);
  assert.equal(epsPreviewRgba(new Uint8Array(Buffer.from("%!PS-Adobe-3.0 EPSF-3.0\n")), UTIF), null);
  // A DOS header pointing past the end of the file
  const bad = dosSample().slice(0, 40);
  assert.equal(readEps(bad).preview, null);
  assert.equal(epsPreviewRgba(bad, UTIF), null);
});
