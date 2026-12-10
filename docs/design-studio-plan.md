# Design Studio plan: a sign-maker's design system

Goal: a design tool in the browser that a sign shop can use all day, with the
workflow shops already know from professional sign software (FlexiSIGN-class
tools). Everything it makes should go straight to a cut, print or print-and-cut
job without re-drawing. It is SignForge's own design and code, built on open
fonts and open file formats. It does not copy any product's look, names or files.

Rules that apply to every phase:

- **What you see is what cuts.** The canvas is drawn in real inches (40 SVG units
  per inch). The cut file is made from the same geometry.
- **The production contract is the boundary.** The studio exports v0.1 jobs
  (`packages/production-contract`). The engine never has to understand the editor.
- **A person approves before anything cuts.** Nothing in the studio starts a
  machine.
- **Drafts survive.** Autosave in the browser now, saved designs in Supabase
  once artwork storage is built.

## Desktop layout (Marc's choice, 2026-12-10) — built 2026-12-10

Marc picked a full-screen, dark "desktop app" layout for the home computer
(reference: a mockup Marc shared; SignForge copies the arrangement only, with
its own name, icons and styling). On a wide screen the Design Studio becomes:

- **Menu bar:** File, Edit, View, Arrange, Text, Effects, Trace, Color,
  Production, Window, Help. Each menu lists commands that already exist
  (Save, Weld, Outline, Send proof...) with their shortcuts.
- **Command bar:** New, Open, Save, Import, Export | Cut lines, Trace, Contour,
  Bleed, Nesting | status pill ("Design: Ready") and the production target.
- **Document tabs** above the canvas (several designs open at once).
- **Left tool strip:** icons only (select, node, pen, pencil, text, rectangle,
  ellipse, star, curve, eyedropper, zoom, hand) with tooltips.
- **Canvas:** fills the space; rulers top and left; size badge on the
  selection (W x H in inches); registration marks shown when print-and-cut is on.
- **Swatch strip** under the canvas: the shop's vinyl colors, plus "+".
- **Right dock**, three stacked panels:
  1. Layers / Objects / History tabs (eye and lock per layer; a "Cut line" layer).
  2. Color / Swatches / Spot / Gradients tabs (vinyl colors first; CMYK and
     spot for print work later).
  3. Production: output (cutter), device (GS-24 first), material, cut only or
     print and cut, big **Send to production** button.
- **Status bar:** selection count, W, H, X, Y, color mode, zoom slider.

The current sidebar panels move into the dock: Shop (save and proof) becomes a
tab or menu, Outline and shadow lives under Effects, Combine under Arrange.
Phones and narrow screens keep today's layout.

**Built:** all of the above. Menus: File, Edit, View, Arrange, Path, Effects,
Trace, Production, Window, Help. Dock tabs: Layers / Object / History and
Color / Effects / Shop, then Production. 100% zoom fits the whole sign in the
window. On screens 1200 px and wider the site header hides and the studio
fills the window; narrower screens stack the same parts.

Not yet backed by features (shown disabled until built): Trace and Import (D4),
Bleed and print-and-cut marks (D4), Nesting (later), CMYK/gradients (D4),
document tabs (needs saved designs, done in D5).

## Phase D1: solid layout editor (done 2026-12-10)

- Canvas drawn as SVG at real size. Text uses the same open fonts that are cut.
- Inch rulers with ¼-inch ticks and a cursor marker. Cursor position shown in inches.
- Optional 1-inch grid. Snap to the ¼-inch grid. Center guides appear when an
  object lines up with the middle of the sign.
- Selection box with corner handles (resize; Shift keeps proportions) and a
  rotate knob (Shift snaps to 15°). Text is scaled by its font size.
- Position, size and font size typed in inches.
- Align to the sign (left, center, right, top, middle, bottom).
- Arrange (to front, forward, backward, to back). Lock and hide layers.
- Undo and redo (100 steps; a whole drag is one step).
- Keyboard: arrows nudge ⅛ in (Shift 1 in), Ctrl+D, Delete, [ and ], Escape.
- 11 vinyl colors and 6 sign blank colors (preview only).
- "Vinyl by color" panel: size of each color's artwork and a warning when it
  is wider than the roll.
- Autosave and restore of the last session; Start over is undoable.

## Phase D2: vector drawing and editing

The core of a real sign design system.

**Built 2026-12-10 (first half of D2):**

- Pen tool (P): click for corner points, click-and-drag for curves, click the
  first point to close a shape, Enter or double-click to finish an open line.
  Snaps to the ¼-inch grid unless Alt is held.
- Node editing (double-click a path, or "Edit nodes"): drag nodes and their
  curve handles, make a node smooth or corner, add a node (keeps the curve
  shape), delete a node.
- Convert to curves: text and shapes become editable outlines. Letter shapes
  cut exactly as before.
- Multi-select with Shift-click (on the sign or in Layers); several objects
  move together.
- Weld, Cut out and Overlap (union, difference, intersection) using the
  `polygon-clipping` library (MIT). Letter counters such as the inside of an O
  stay holes. Curves are flattened to short straight segments, about every
  0.05 in, which is finer than a vinyl blade can follow.
- Path objects are part of the production export and run on the engine.

**Built 2026-12-10 (break and join):**

- Break here (node editing): opens a closed shape at a node, or splits a line
  in two. Curve handles stay on each side.
- Break apart: one object per piece. Letter counters stay with their letter
  (B keeps both holes), and rotation and color are kept.
- Combine: several objects become one path with every shape unchanged
  (unlike Weld).
- Join ends: closes an open line, or connects the nearest ends of two lines.
  Ends within 0.05 in become one node; farther ends get a straight segment.
  Join lines does the same across several selected objects.

**Still to do in D2:**

- Fit curves back onto welded outlines (fewer nodes).
- More shapes: ellipse, rounded rectangle, polygon, star, and arrows in
  several styles.
- Group and ungroup.
- Drag a selection box to select. Align and distribute between objects, not
  only to the sign.
- Precise transforms: scale by percent, mirror horizontally or vertically,
  rotate about a chosen point.

Technical approach: a path model of `M/L/C/Z` segments in sign units. The
Boolean operations use a tested polygon clipping library (or one written
in-house and tested) on flattened curves, then fit curves to the result.

## Phase D3: sign-specific tools

- ~~**Contour and outline (offset path)**~~ **built 2026-12-10:** outline
  (outside) or inline (inside) at a set distance, with round, sharp or clipped
  corners, as a full layer or a knocked-out band. Works on several objects at
  once (one joined outline). Drop shadow and block (3-D) shadow at any angle,
  knocked out under the letters with an optional gap. The result is a new
  layer in its own vinyl color, placed behind the artwork (an inline goes on
  top). Uses `clipper-lib` (Boost Software License). Still to do: a live
  preview while changing the distance, and contour cut lines for print-and-cut.
- **Text tools:** letter spacing (kerning), line spacing, alignment,
  multiple lines, text on an arc, and fit text to a width.
- **Weeding aids:** a weed box around each color, weed lines between letters,
  and a ¼-inch margin setting.
- **Panelling and tiling:** split a banner or wall graphic that is larger than
  the roll into panels, with a chosen overlap and panel marks.
- **Nesting:** pack many small decals on the roll to save vinyl, with copies
  and spacing.
- **Color layers:** each vinyl color is a separately named layer. Export one
  job per color with registration marks so the layers line up when applied.
- **Rider and directional templates** in real-estate sizes. These link to the
  templates page and later to the product catalog.

## Phase D4: import, trace and print

- Import SVG, PDF and DXF (EPS and AI only through PDF). Imported vector art is
  checked for open paths, tiny segments and strokes.
- **Bitmap trace:** turn a customer's logo (PNG or JPG) into cut paths, with
  threshold, smoothing and preview. A traced logo is always marked "needs
  review" before approval.
- Image placement for printed signs, with a DPI warning at real size.
- **Print and cut:** registration marks for printer/cutters. This needs the
  production contract to allow `registrationMarks: true` jobs.
- Export: production job, SVG, PDF proof with dimensions and colors.

## Phase D5: connected to the shop

- ✅ Save designs to Supabase (artwork versions are immutable, as in the schema).
  Open a design from an order. *(Built 2026-12-10. Not yet: open from a quote line.)*
- ✅ Proof page: the customer sees a watermarked proof, approves it or asks for
  changes. Approval sets the job's approval fields. No typing "approved by" by hand.
  *(Built 2026-12-10: secret link `/p/<token>`, a newer proof replaces the old
  link, staff can record a phone approval, editing approved artwork un-approves
  the export.)*
- Brand kit per customer: their logo, colors and fonts, reused on every sign.
- Price preview: square inches of vinyl per color fed into the quote line.

## Phase D6: AI-assisted layout (always reviewed)

**First part built (on `main`):** the Design agent on the Team page (`/agents`) makes one reviewed draft per brief, with the customer's brand colors, a phone-number check and a letter-height check. Details in [`agent-team.md`](agent-team.md).

- "Make me an open-house sign for this listing" produces two or three layouts
  using the customer's brand kit.
- Spelling and phone-number checks before proof.
- Readability check: letter height against viewing distance.
- AI output is a draft. A person edits and approves it, and the approval rules
  do not change.

## Suggested order

D2 (pen tool, node edit, weld) and the contour/outline part of D3 give the
biggest jump for vinyl work. Then D5 saving and proofs, because the shop needs
them to run real orders. Then D4 import and trace, then the rest of D3, then D6.
