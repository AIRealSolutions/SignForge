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

- Pen tool for lines and Bézier curves. Node editing: move, add and delete
  nodes, corner versus smooth nodes, break and join paths.
- More shapes: ellipse, rounded rectangle, polygon, star, and arrows in
  several styles.
- Boolean operations: union (weld), subtract, intersect, exclude. Welding
  overlapping script letters is a daily vinyl job.
- Group and ungroup. Combine and break apart compound paths.
- Multi-select (Shift-click and drag a selection box). Align and distribute
  between objects, not only to the sign.
- Convert text to curves on demand, then edit the letter shapes.
- Precise transforms: scale by percent, mirror horizontally or vertically,
  rotate about a chosen point.

Technical approach: a path model of `M/L/C/Z` segments in sign units. The
Boolean operations use a tested polygon clipping library (or one written
in-house and tested) on flattened curves, then fit curves to the result.

## Phase D3: sign-specific tools

- **Contour and outline (offset path):** a shadow or outline at a set distance,
  with round, square or mitered corners. Used for two-color lettering and
  print-and-cut contour lines.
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

- Save designs to Supabase (artwork versions are immutable, as in the schema).
  Open a design from a quote line or an order.
- Proof page: the customer sees a watermarked proof, approves it or asks for
  changes. Approval sets the job's approval fields. No typing "approved by" by hand.
- Brand kit per customer: their logo, colors and fonts, reused on every sign.
- Price preview: square inches of vinyl per color fed into the quote line.

## Phase D6: AI-assisted layout (always reviewed)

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
