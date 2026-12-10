"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { DEFAULT_FONT, FONTS, loadFonts, normalizeFont } from "../../lib/fonts";
import { buildProductionJob, VIRTUAL_CUTTER_HANDOFF_KEY } from "../../lib/productionJob";
import { PRODUCT_SIZES } from "../../lib/products";
import {
  BIG_NUDGE_INCHES,
  HISTORY_LIMIT,
  NUDGE_INCHES,
  SUBSTRATES,
  UNITS_PER_INCH,
  VINYL_COLORS,
  alignPatch,
  boxUnits,
  checkpoint,
  clamp,
  colorUsage,
  commit,
  createHistory,
  duplicateObject,
  movePatch,
  nudgePatch,
  redo,
  reorder,
  replacePresent,
  resizeShapePatch,
  rotationFromPointer,
  goToStep,
  rulerTicks,
  scaleFontSize,
  undo,
} from "../../lib/studio";
import {
  PEN_CLOSE_PIXELS,
  booleanObjects,
  breakApart,
  breakAtNode,
  combinePaths,
  convertToPath,
  deleteNode,
  insertNodeAfter,
  joinEnds,
  moveHandle,
  moveNode,
  node as makeNode,
  normalizePath,
  pathObjectFromAbsolute,
  scalePath,
  subpathsToD,
  toggleSmooth,
} from "../../lib/paths";
import { contourObjects, pathAreaSquareInches, shadowObjects } from "../../lib/contour";
import { buildProofSvg, fontsNeeded, sameArtwork } from "../../lib/proof";
import { saveDesign, sendProof, sendToCutter } from "./actions";
import { Icon, MenuBar, TabbedPanel } from "./DeskParts";

const EFFECTS = {
  outline: { label: "Outline", kind: "contour", direction: "outside" },
  inline: { label: "Inline", kind: "contour", direction: "inside" },
  drop: { label: "Drop shadow", kind: "shadow", style: "drop" },
  block: { label: "Block shadow", kind: "shadow", style: "block" },
};


const DRAFT_KEY = "signforge-design-draft";
const AUTOSAVE_KEY = "signforge-design-autosave";
const MIN_ZOOM = 25;
const MAX_ZOOM = 400;
const PRODUCTION_TARGETS = [
  ["cutter", "Virtual Cutter (preview)"],
  ["download", "Download job file"],
];

const initialObjects = [
  { id: "brand", type: "text", name: "Lightkeeper Realty", text: "LIGHTKEEPER REALTY", x: 50, y: 18, width: 72, height: 10, fontSize: 22, fontFamily: DEFAULT_FONT, color: "#ffffff", rotation: 0, visible: true },
  { id: "headline", type: "text", name: "OPEN HOUSE", text: "OPEN HOUSE", x: 50, y: 40, width: 82, height: 22, fontSize: 58, fontFamily: DEFAULT_FONT, color: "#f59e0b", rotation: 0, visible: true },
  { id: "arrow", type: "shape", name: "Directional arrow", shape: "arrow", x: 50, y: 64, width: 42, height: 18, color: "#f59e0b", rotation: 0, visible: true },
  { id: "phone", type: "text", name: "Phone number", text: "910-363-6147", x: 50, y: 84, width: 58, height: 10, fontSize: 24, fontFamily: DEFAULT_FONT, color: "#ffffff", rotation: 0, visible: true },
];

const fmt = (value, places = 2) => Number(value.toFixed(places));

function normalizeObjects(objects) {
  return objects.map((object) => object.type === "text" ? { ...object, fontFamily: normalizeFont(object.fontFamily) } : object);
}

function arrowPoints(box) {
  const { cx, cy, w, h } = box;
  return [
    [cx - w / 2, cy - h / 4], [cx + w / 8, cy - h / 4], [cx + w / 8, cy - h / 2], [cx + w / 2, cy],
    [cx + w / 8, cy + h / 2], [cx + w / 8, cy + h / 4], [cx - w / 2, cy + h / 4],
  ].map(([x, y]) => `${fmt(x, 3)},${fmt(y, 3)}`).join(" ");
}

function isTyping(target) {
  return target && (target.tagName === "INPUT" || target.tagName === "SELECT" || target.tagName === "TEXTAREA" || target.isContentEditable);
}

/** Number input that lets you type freely and only reports valid numbers. */
function NumberField({ label, value, onChange, step = 0.125, min, max }) {
  const [text, setText] = useState("");
  const [focused, setFocused] = useState(false);
  const shown = focused ? text : String(fmt(value, 3));
  return (
    <label className="fieldLabel">{label}
      <input
        type="number"
        step={step}
        min={min}
        max={max}
        value={shown}
        onFocus={() => { setText(String(fmt(value, 3))); setFocused(true); }}
        onBlur={() => setFocused(false)}
        onChange={(event) => {
          setText(event.target.value);
          const number = Number(event.target.value);
          if (event.target.value !== "" && Number.isFinite(number)) onChange(clamp(number, min ?? -Infinity, max ?? Infinity));
        }}
      />
    </label>
  );
}

const SIGNED_OUT_REASONS = {
  "not-configured": "Saving designs to your shop and sending proofs turn on once Supabase is connected.",
  "signed-out": "signed-out",
  "no-shop": "Create your shop on the Customers page to save designs and send proofs.",
  "needs-update": "Saving to the shop needs a database update: run supabase/migrations/20261210000000_designs_and_proofs.sql in the Supabase SQL Editor.",
};

export default function DesignStudioClient({ cloud = { enabled: false, reason: "not-configured" } }) {
  const loaded = cloud.initialDesign;
  const [history, setHistory] = useState(() => createHistory(loaded ? normalizeObjects(loaded.document.objects || []) : initialObjects));
  const objects = history.present;
  const [approvedObjects] = useState(() => (cloud.approval ? history.present : null));
  const [designId, setDesignId] = useState(loaded?.id || null);
  const [designName, setDesignName] = useState(loaded?.name || "Untitled sign");
  const [orderId, setOrderId] = useState(loaded?.orderId || cloud.presetOrderId || "");
  const [saving, setSaving] = useState(false);
  const [proofLink, setProofLink] = useState(null);
  const [selectedIds, setSelectedIds] = useState(loaded ? [] : ["headline"]);
  const [tool, setTool] = useState("select");
  const [editNodes, setEditNodes] = useState(false);
  const [activeNode, setActiveNode] = useState(null);
  const [penDraft, setPenDraft] = useState(null); // { nodes } in sign units
  const [penHover, setPenHover] = useState(null);
  const [effect, setEffect] = useState({ type: "outline", distance: 0.25, join: "round", angle: 45, knockout: false, gap: 0, color: "#dc2626" });
  const [productKey, setProductKey] = useState(loaded?.productKey || "18x24");
  const [substrate, setSubstrate] = useState(loaded?.document.substrate || SUBSTRATES[0].value);
  const [zoom, setZoom] = useState(100);
  const [mirrored, setMirrored] = useState(Boolean(loaded?.document.mirrored));
  const [showSafeArea, setShowSafeArea] = useState(true);
  const [showGrid, setShowGrid] = useState(false);
  const [snap, setSnap] = useState(true);
  const [guides, setGuides] = useState({ vertical: false, horizontal: false });
  const [cursor, setCursor] = useState(null);
  const [measured, setMeasured] = useState({});
  const [fontsTick, setFontsTick] = useState(0);
  const [pxPerUnit, setPxPerUnit] = useState(1);
  const [status, setStatus] = useState("Ready");
  const [cutColor, setCutColor] = useState("");
  const [copies, setCopies] = useState(1);
  const [weedBorder, setWeedBorder] = useState(true);
  const [rollWidth, setRollWidth] = useState(24);
  const [customerName, setCustomerName] = useState(cloud.approval?.customerName || "");
  const [customerApproved, setCustomerApproved] = useState(Boolean(cloud.approval));
  const [approvedBy, setApprovedBy] = useState(cloud.approval?.by || "");
  const [exporting, setExporting] = useState(false);
  const [dockTop, setDockTop] = useState("object");
  const [dockMid, setDockMid] = useState(cloud.enabled ? "shop" : "color");
  const realCutters = cloud.enabled ? cloud.cutters || [] : [];
  const productionTargets = [...realCutters.map((cutter) => [`real:${cutter.id}`, `${cutter.name} (cut over the internet)`]), ...PRODUCTION_TARGETS];
  const [productionTarget, setProductionTarget] = useState(realCutters[0] ? `real:${realCutters[0].id}` : "cutter");
  const [showShortcuts, setShowShortcuts] = useState(false);
  const openSelectRef = useRef(null);
  const stageRef = useRef(null);
  const [stageSize, setStageSize] = useState(null);
  const svgRef = useRef(null);
  const textRefs = useRef(new Map());
  const interaction = useRef(null);
  const lastEdit = useRef({ key: null, at: 0 });
  const restored = useRef(false);
  const keyHandler = useRef(null);
  const penDragging = useRef(false);

  const product = PRODUCT_SIZES[productKey];
  const W = product.width * UNITS_PER_INCH;
  const H = product.height * UNITS_PER_INCH;
  const R = Math.max(W, H) * 0.035; // ruler thickness in units
  const k = 1 / pxPerUnit; // units per screen pixel
  const selectedId = selectedIds[selectedIds.length - 1] || null; // the last one clicked
  const selected = objects.find((object) => object.id === selectedId) || null;
  const selectedObjects = objects.filter((object) => selectedIds.includes(object.id)); // bottom first
  const nodeMode = editNodes && selected?.type === "path" && !selected.locked;
  const selectedBox = selected ? boxUnits(selected, product, measured[selected.id]) : null;

  const usedColors = [...new Set(objects.filter((object) => object.visible).map((object) => object.color))]
    .map((value) => VINYL_COLORS.find((color) => color.value === value) || { name: value, value });
  const activeCutColor = usedColors.some((color) => color.value === cutColor) ? cutColor : usedColors[0]?.value || "";
  const usage = colorUsage(objects, product, measured);
  const weedMargin = weedBorder ? 0.5 : 0;

  // ---- state changes -------------------------------------------------------

  function setSelectedId(id) {
    setSelectedIds(id ? [id] : []);
    setActiveNode(null);
    if (!id) setEditNodes(false);
  }

  function chooseTool(next) {
    setTool(next);
    setPenDraft(null);
    setEditNodes(false);
    setActiveNode(null);
  }

  function setObjects(next, { coalesce } = {}) {
    const now = Date.now();
    const same = coalesce && lastEdit.current.key === coalesce && now - lastEdit.current.at < 1000;
    lastEdit.current = { key: coalesce || null, at: now };
    setHistory((current) => {
      const value = typeof next === "function" ? next(current.present) : next;
      return same ? replacePresent(current, value) : commit(current, value);
    });
  }

  function updateObject(id, patch, coalesce) {
    setObjects((current) => current.map((object) => object.id === id ? { ...object, ...patch } : object), { coalesce: coalesce && `${id}:${coalesce}` });
  }

  function addObject(object) {
    setObjects((current) => [...current, object]);
    setSelectedId(object.id);
  }

  function addText() {
    addObject({ id: `text-${Date.now()}`, type: "text", name: "New text", text: "NEW TEXT", x: 50, y: 50, width: 45, height: 12, fontSize: 34, fontFamily: DEFAULT_FONT, color: "#ffffff", rotation: 0, visible: true });
  }

  function addShape(shape) {
    addObject({ id: `shape-${Date.now()}`, type: "shape", name: shape === "arrow" ? "Arrow" : "Rectangle", shape, x: 50, y: 50, width: 30, height: 18, color: "#f59e0b", rotation: 0, visible: true });
  }

  function duplicateSelected() {
    if (!selected) return;
    addObject(duplicateObject(selected, product, `${selected.type}-${Date.now()}`));
  }

  function deleteSelected() {
    if (nodeMode && activeNode) {
      deleteActiveNode();
      return;
    }
    if (!selectedIds.length) return;
    setObjects((current) => current.filter((object) => !selectedIds.includes(object.id)));
    setSelectedId(null);
  }

  // ---- paths: pen, nodes, convert, combine ---------------------------------

  function replaceObject(id, fn) {
    setObjects((current) => current.map((object) => object.id === id ? fn(object) : object));
  }

  function editActiveNode(fn) {
    if (!nodeMode || !activeNode) return;
    replaceObject(selected.id, (object) => normalizePath(fn(object, activeNode), product));
  }

  function deleteActiveNode() {
    const next = deleteNode(selected, activeNode);
    if (!next) {
      setObjects((current) => current.filter((object) => object.id !== selected.id));
      setSelectedId(null);
      flash("Path deleted (it had too few nodes left)");
      return;
    }
    replaceObject(selected.id, () => normalizePath(next, product));
    setActiveNode(null);
  }

  function finishPen(closed) {
    const nodes = (penDraft?.nodes || []).filter((n, i, list) => i === 0 || Math.hypot(n.x - list[i - 1].x, n.y - list[i - 1].y) > 1);
    setPenDraft(null);
    if (nodes.length < 2 || (closed && nodes.length < 3)) {
      flash("A path needs at least two points (three to close it)");
      return;
    }
    const object = pathObjectFromAbsolute([{ closed, nodes }], product, { id: `path-${Date.now()}`, name: closed ? "Drawn shape" : "Drawn line", color: "#ffffff" });
    addObject(object);
    setTool("select");
    flash(closed ? "Shape closed. Double-click it to edit its nodes." : "Line finished. Open lines cut as a single stroke.");
  }

  function penPoint(event) {
    const point = svgPoint(event);
    if (!point) return null;
    if (!snap || event.altKey) return point;
    const step = 0.25 * UNITS_PER_INCH;
    return { x: Math.round(point.x / step) * step, y: Math.round(point.y / step) * step };
  }

  function onPenDown(event) {
    event.preventDefault();
    event.stopPropagation();
    const raw = svgPoint(event);
    const point = penPoint(event);
    if (!raw || !point) return;
    const first = penDraft?.nodes[0];
    if (first && penDraft.nodes.length >= 3 && Math.hypot(raw.x - first.x, raw.y - first.y) <= PEN_CLOSE_PIXELS * k) {
      finishPen(true);
      return;
    }
    setPenDraft((draft) => ({ nodes: [...(draft?.nodes || []), makeNode(point.x, point.y)] }));
    penDragging.current = true;
    svgRef.current?.setPointerCapture?.(event.pointerId);
  }

  function breakActiveNode() {
    if (!nodeMode || !activeNode) return;
    try {
      const next = breakAtNode(selected, activeNode);
      replaceObject(selected.id, () => normalizePath(next, product));
      setActiveNode(null);
      flash("Broken at the node. The ends can be dragged apart now.");
    } catch (error) {
      flash(error.message);
    }
  }

  function breakSelectedApart() {
    if (selected?.type !== "path") return;
    const pieces = breakApart(selected, product).map((piece, i) => ({ ...piece, id: `path-${Date.now()}-${i}` }));
    if (pieces.length < 2) {
      flash("This path is already a single piece");
      return;
    }
    setObjects((current) => current.flatMap((object) => object.id === selected.id ? pieces : [object]));
    setSelectedIds(pieces.map((piece) => piece.id));
    setEditNodes(false);
    flash(`Broken apart into ${pieces.length} pieces`);
  }

  function joinSelectedEnds() {
    if (selected?.type !== "path") return;
    try {
      replaceObject(selected.id, (object) => normalizePath(joinEnds(object), product));
      flash("Ends joined");
    } catch (error) {
      flash(error.message);
    }
  }

  async function combineSelected(thenJoin) {
    const items = selectedObjects.filter((object) => object.visible);
    if (items.length < 2) {
      flash("Shift-click two or more visible objects first");
      return;
    }
    try {
      const fonts = await loadFonts(items.filter((object) => object.type === "text").map((object) => object.fontFamily));
      let result = combinePaths(items, product, fonts);
      if (thenJoin) result = normalizePath(joinEnds(result), product);
      const created = { ...result, id: `path-${Date.now()}` };
      const ids = new Set(items.map((object) => object.id));
      setObjects((current) => {
        const index = current.findIndex((object) => ids.has(object.id));
        const rest = current.filter((object) => !ids.has(object.id));
        rest.splice(index, 0, created);
        return rest;
      });
      setSelectedId(created.id);
      flash(thenJoin ? "Lines joined into one path" : "Combined into one path (shapes unchanged)");
    } catch (error) {
      flash(error.message);
    }
  }

  async function convertSelected() {
    if (!selected || selected.type === "path") return;
    try {
      const fonts = await loadFonts(selected.type === "text" ? [selected.fontFamily] : []);
      const path = convertToPath(selected, product, fonts);
      replaceObject(selected.id, () => path);
      setEditNodes(true);
      flash("Converted to curves. Drag the nodes to reshape.");
    } catch (error) {
      flash(`Could not convert: ${error.message}`);
    }
  }

  function setEffectType(type) {
    // Shadows usually knock out under the letters; outlines usually sit fully behind them.
    setEffect((current) => ({ ...current, type, knockout: EFFECTS[type].kind === "shadow" }));
  }

  async function addEffect() {
    const items = selectedObjects.filter((object) => object.visible);
    if (!items.length) {
      flash("Select the artwork to outline or shadow first");
      return;
    }
    const spec = EFFECTS[effect.type];
    try {
      const fonts = await loadFonts(items.filter((object) => object.type === "text").map((object) => object.fontFamily));
      const options = { distanceInches: effect.distance, color: effect.color, knockout: effect.knockout };
      const result = spec.kind === "contour"
        ? contourObjects(items, product, fonts, { ...options, direction: spec.direction, join: effect.join })
        : shadowObjects(items, product, fonts, { ...options, style: spec.style, angleDegrees: effect.angle, gapInches: effect.knockout ? effect.gap : 0 });
      if (!result) {
        flash(spec.direction === "inside" ? "Nothing left: the inline is wider than the artwork" : "Nothing left to add");
        return;
      }
      const created = { ...result, id: `path-${Date.now()}` };
      const ids = new Set(items.map((object) => object.id));
      setObjects((current) => {
        // An inline sits on top of the artwork; outlines and shadows go behind it.
        const next = [...current];
        const indexes = current.map((object, index) => ids.has(object.id) ? index : -1).filter((index) => index >= 0);
        const at = spec.direction === "inside" ? Math.max(...indexes) + 1 : Math.min(...indexes);
        next.splice(at, 0, created);
        return next;
      });
      setSelectedId(created.id);
      const area = pathAreaSquareInches(created.subpaths).toFixed(1);
      flash(`${spec.label} added (${area} sq in of vinyl). Undo removes it.`);
    } catch (error) {
      flash(`Could not add ${spec.label.toLowerCase()}: ${error.message}`);
    }
  }

  async function combine(operation) {
    const items = selectedObjects.filter((object) => object.visible);
    if (items.length < 2) {
      flash("Shift-click two or more visible objects first");
      return;
    }
    try {
      const fonts = await loadFonts(items.filter((object) => object.type === "text").map((object) => object.fontFamily));
      const result = booleanObjects(items, operation, product, fonts);
      if (!result) {
        flash("Nothing left: those objects do not overlap");
        return;
      }
      const created = { ...result, id: `path-${Date.now()}` };
      const ids = new Set(items.map((object) => object.id));
      setObjects((current) => {
        const index = current.findIndex((object) => ids.has(object.id));
        const rest = current.filter((object) => !ids.has(object.id));
        rest.splice(index, 0, created);
        return rest;
      });
      setSelectedId(created.id);
      flash({ weld: "Welded into one shape", cutout: "Cut out of the bottom object", intersect: "Kept only the overlap" }[operation]);
    } catch (error) {
      flash(`Could not combine: ${error.message}`);
    }
  }

  function align(how) {
    if (selected && selectedBox) updateObject(selected.id, alignPatch(how, selectedBox, product));
  }

  function order(how) {
    if (selected) setObjects((current) => reorder(current, selected.id, how));
  }

  function nudge(dx, dy) {
    if (!selected || selected.locked) return;
    updateObject(selected.id, nudgePatch(selected, product, dx, dy), "nudge");
  }

  function applyColor(value) {
    if (!selectedIds.length) {
      flash("Select something to color first");
      return;
    }
    setObjects((current) => current.map((object) => selectedIds.includes(object.id) && !object.locked ? { ...object, color: value } : object));
  }

  function selectAll() {
    setSelectedIds(objects.filter((object) => object.visible && !object.locked).map((object) => object.id));
    setEditNodes(false);
    setActiveNode(null);
  }

  function zoomBy(factor) {
    setZoom((current) => clamp(Math.round(current * factor), MIN_ZOOM, MAX_ZOOM));
  }

  function openSaved() {
    if (!cloud.enabled) {
      loadDraft();
      return;
    }
    setDockMid("shop");
    window.setTimeout(() => openSelectRef.current?.focus(), 0);
  }

  function showEffect(type) {
    setEffectType(type);
    setDockMid("effects");
  }

  function doUndo() {
    lastEdit.current = { key: null, at: 0 };
    setHistory(undo);
  }

  function doRedo() {
    lastEdit.current = { key: null, at: 0 };
    setHistory(redo);
  }

  // ---- canvas pointer handling ------------------------------------------------

  function svgPoint(event) {
    const svg = svgRef.current;
    const matrix = svg?.getScreenCTM();
    if (!matrix) return null;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    return { x: mirrored ? W - point.x : point.x, y: point.y };
  }

  function startInteraction(event, object, mode) {
    if (tool === "pen") return;
    event.preventDefault();
    event.stopPropagation();
    if (mode === "move" && event.shiftKey) {
      setSelectedIds((ids) => ids.includes(object.id) ? ids.filter((id) => id !== object.id) : [...ids, object.id]);
      setEditNodes(false);
      return;
    }
    const inGroup = selectedIds.includes(object.id) && mode === "move";
    const group = inGroup ? selectedIds : [object.id];
    setSelectedIds(inGroup ? [...selectedIds.filter((id) => id !== object.id), object.id] : [object.id]);
    if (!inGroup && object.id !== selectedId) {
      setEditNodes(false);
      setActiveNode(null);
    }
    if (object.locked) return;
    const point = svgPoint(event);
    if (!point) return;
    const box = boxUnits(object, product, measured[object.id]);
    interaction.current = {
      mode,
      id: object.id,
      moved: false,
      offset: { x: point.x - box.cx, y: point.y - box.cy },
      center: { x: box.cx, y: box.cy },
      startFontSize: object.fontSize,
      startDistance: Math.hypot(point.x - box.cx, point.y - box.cy),
      starts: Object.fromEntries(objects.filter((item) => group.includes(item.id) && !item.locked).map((item) => [item.id, { x: item.x, y: item.y }])),
    };
    svgRef.current?.setPointerCapture?.(event.pointerId);
  }

  function startNodeInteraction(event, ref, which) {
    event.preventDefault();
    event.stopPropagation();
    setActiveNode(ref);
    interaction.current = { mode: which === "node" ? "node" : "handle", which, id: selected.id, ref, moved: false };
    svgRef.current?.setPointerCapture?.(event.pointerId);
  }

  function toLocal(point, object) {
    const box = boxUnits(object, product);
    const r = ((object.rotation || 0) * Math.PI) / 180;
    const dx = point.x - box.cx;
    const dy = point.y - box.cy;
    return { x: dx * Math.cos(r) + dy * Math.sin(r), y: -dx * Math.sin(r) + dy * Math.cos(r) };
  }

  function onPointerMove(event) {
    const point = svgPoint(event);
    if (!point) return;
    setCursor(point.x >= 0 && point.y >= 0 && point.x <= W && point.y <= H ? point : null);
    if (tool === "pen") {
      setPenHover(penPoint(event));
      if (penDragging.current && penDraft?.nodes.length) {
        // Dragging after a click pulls out curve handles.
        setPenDraft((draft) => {
          const nodes = [...draft.nodes];
          const last = nodes[nodes.length - 1];
          if (Math.hypot(point.x - last.x, point.y - last.y) < 3 * k) return draft;
          nodes[nodes.length - 1] = { ...last, smooth: true, out: { x: point.x, y: point.y }, in: { x: 2 * last.x - point.x, y: 2 * last.y - point.y } };
          return { nodes };
        });
      }
      return;
    }
    const active = interaction.current;
    if (!active) return;
    const object = objects.find((item) => item.id === active.id);
    if (!object) return;

    let update; // item => new item, for every object it applies to
    if (active.mode === "move") {
      const result = movePatch(product, { x: point.x - active.offset.x, y: point.y - active.offset.y }, { snap: snap && !event.altKey });
      setGuides(result.guides);
      const start = active.starts[active.id] || { x: object.x, y: object.y };
      const dx = result.patch.x - start.x;
      const dy = result.patch.y - start.y;
      update = (item) => {
        const from = active.starts[item.id];
        return from ? { ...item, x: clamp(from.x + dx, 0, 100), y: clamp(from.y + dy, 0, 100) } : item;
      };
    } else if (active.mode === "resize") {
      let next;
      if (object.type === "text") next = { ...object, fontSize: scaleFontSize(active.startFontSize, active.startDistance, Math.hypot(point.x - active.center.x, point.y - active.center.y)) };
      else if (object.type === "path") next = scalePath(object, resizeShapePatch(object, product, point, { keepAspect: event.shiftKey }));
      else next = { ...object, ...resizeShapePatch(object, product, point, { keepAspect: event.shiftKey }) };
      update = (item) => item.id === active.id ? next : item;
    } else if (active.mode === "node" || active.mode === "handle") {
      const target = active.mode === "node" && snap && !event.altKey ? penPoint(event) : point;
      const local = toLocal(target, object);
      const edited = active.mode === "node" ? moveNode(object, active.ref, local) : moveHandle(object, active.ref, active.which, local);
      const next = normalizePath(edited, product);
      update = (item) => item.id === active.id ? next : item;
    } else {
      const rotation = rotationFromPointer(active.center, point, { snapDegrees: event.shiftKey ? 15 : 0 });
      update = (item) => item.id === active.id ? { ...item, rotation } : item;
    }

    const first = !active.moved;
    active.moved = true;
    setHistory((current) => {
      const base = first ? checkpoint(current) : current;
      return replacePresent(base, base.present.map(update));
    });
  }

  function endInteraction() {
    interaction.current = null;
    penDragging.current = false;
    lastEdit.current = { key: null, at: 0 };
    setGuides({ vertical: false, horizontal: false });
  }

  // ---- effects --------------------------------------------------------------

  // Restore the last session once, then autosave every change.
  useEffect(() => {
    if (!restored.current) {
      restored.current = true;
      if (loaded) {
        setStatus(cloud.approval ? `Approved artwork v${cloud.approval.version} loaded` : `Opened "${loaded.name}"`);
        return;
      }
      try {
        const saved = JSON.parse(localStorage.getItem(AUTOSAVE_KEY) || "null");
        if (Array.isArray(saved?.objects)) {
          setHistory(createHistory(normalizeObjects(saved.objects)));
          if (PRODUCT_SIZES[saved.productKey]) setProductKey(saved.productKey);
          if (saved.substrate) setSubstrate(saved.substrate);
          setMirrored(Boolean(saved.mirrored));
          setSelectedId(null);
          setStatus("Restored your last session");
        }
      } catch {
        // A broken autosave is ignored; the sample design stays.
      }
      return;
    }
    const timer = window.setTimeout(() => {
      localStorage.setItem(AUTOSAVE_KEY, JSON.stringify({ objects, productKey, substrate, mirrored }));
    }, 400);
    return () => window.clearTimeout(timer);
  }, [objects, productKey, substrate, mirrored]);

  // Re-measure text once the web fonts finish loading.
  useEffect(() => {
    let alive = true;
    document.fonts?.ready.then(() => alive && setFontsTick((tick) => tick + 1));
    return () => { alive = false; };
  }, []);

  // Measure text outlines so selection boxes, align and vinyl usage are accurate.
  useLayoutEffect(() => {
    const next = {};
    let changed = false;
    for (const object of objects) {
      if (object.type !== "text") continue;
      const element = textRefs.current.get(object.id);
      if (!element) continue;
      const box = element.getBBox();
      next[object.id] = { w: box.width, h: box.height };
      const old = measured[object.id];
      if (!old || Math.abs(old.w - box.width) > 0.5 || Math.abs(old.h - box.height) > 0.5) changed = true;
    }
    if (changed || Object.keys(next).length !== Object.keys(measured).length) setMeasured(next);
  }, [objects, fontsTick, measured]);

  // Screen scale, for handle sizes that stay the same on screen at any zoom.
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg) return undefined;
    const update = () => setPxPerUnit(svg.getBoundingClientRect().width / (W + R) || 1);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(svg);
    return () => observer.disconnect();
  }, [W, R, zoom]);

  // Size of the canvas area, so 100% zoom fits the whole sign in view.
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!stage) return undefined;
    const update = () => setStageSize({ width: stage.clientWidth, height: stage.clientHeight, wide: window.innerWidth >= 1200 });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(stage);
    return () => observer.disconnect();
  }, []);

  // Keyboard shortcuts. The handler is refreshed every render so it sees current state.
  keyHandler.current = (event) => {
    if (isTyping(event.target)) return;
    const mod = event.ctrlKey || event.metaKey;
    const step = event.shiftKey ? BIG_NUDGE_INCHES : NUDGE_INCHES;
    const key = event.key.toLowerCase();
    if (event.key === "Enter" && penDraft) { event.preventDefault(); finishPen(false); return; }
    if (event.key === "Escape" && penDraft) { setPenDraft(null); return; }
    if (event.key === "Escape" && nodeMode) { setEditNodes(false); setActiveNode(null); return; }
    if (event.key === "?") { setShowShortcuts(true); return; }
    if (event.key === "Escape" && showShortcuts) { setShowShortcuts(false); return; }
    if (mod && key === "s") { event.preventDefault(); if (cloud.enabled) saveToShop(); else saveDraft(); return; }
    if (mod && key === "a") { event.preventDefault(); selectAll(); return; }
    if (mod && (key === "=" || key === "+")) { event.preventDefault(); zoomBy(1.25); return; }
    if (mod && key === "-") { event.preventDefault(); zoomBy(0.8); return; }
    if (mod && key === "0") { event.preventDefault(); setZoom(100); return; }
    if (!mod && key === "p") { chooseTool("pen"); return; }
    if (!mod && key === "v") { chooseTool("select"); return; }
    if (mod && key === "z") { event.preventDefault(); if (event.shiftKey) doRedo(); else doUndo(); }
    else if (mod && key === "y") { event.preventDefault(); doRedo(); }
    else if (mod && key === "d") { event.preventDefault(); duplicateSelected(); }
    else if (event.key === "Delete" || event.key === "Backspace") { if (selectedIds.length) { event.preventDefault(); deleteSelected(); } }
    else if (event.key === "Escape") setSelectedId(null);
    else if (event.key === "ArrowLeft") { event.preventDefault(); nudge(-step, 0); }
    else if (event.key === "ArrowRight") { event.preventDefault(); nudge(step, 0); }
    else if (event.key === "ArrowUp") { event.preventDefault(); nudge(0, -step); }
    else if (event.key === "ArrowDown") { event.preventDefault(); nudge(0, step); }
    else if (event.key === "]") order(event.shiftKey ? "front" : "forward");
    else if (event.key === "[") order(event.shiftKey ? "back" : "backward");
  };

  useEffect(() => {
    const listener = (event) => keyHandler.current?.(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  // ---- files ----------------------------------------------------------------

  function flash(message) {
    setStatus(message);
    // Only clear the message if nothing newer has replaced it.
    window.setTimeout(() => setStatus((current) => (current === message ? "Ready" : current)), 2200);
  }

  function saveDraft() {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ objects, productKey, mirrored, substrate }));
    flash("Draft saved in this browser");
  }

  function loadDraft() {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (!raw) {
      flash("No saved draft found");
      return;
    }
    const draft = JSON.parse(raw);
    setObjects(normalizeObjects(draft.objects || initialObjects));
    setProductKey(PRODUCT_SIZES[draft.productKey] ? draft.productKey : "18x24");
    setMirrored(Boolean(draft.mirrored));
    if (draft.substrate) setSubstrate(draft.substrate);
    setSelectedId(null);
    flash("Draft loaded (Undo returns to what you had)");
  }

  function startOver() {
    setObjects(initialObjects);
    setSelectedId(null);
    flash("Started over from the sample sign (Undo brings your design back)");
  }

  function exportSvg() {
    const body = objects.filter((object) => object.visible).map((object) => {
      const box = boxUnits(object, product, measured[object.id]);
      const rotation = `rotate(${object.rotation || 0} ${fmt(box.cx, 3)} ${fmt(box.cy, 3)})`;
      if (object.type === "text") {
        const text = object.text.replaceAll("&", "&amp;").replaceAll("<", "&lt;");
        return `<text x="${fmt(box.cx, 3)}" y="${fmt(box.cy, 3)}" fill="${object.color}" font-family="${object.fontFamily}" font-size="${object.fontSize}" text-anchor="middle" dominant-baseline="central" transform="${rotation}">${text}</text>`;
      }
      if (object.type === "path") return `<path d="${subpathsToD(object.subpaths)}" fill="${object.subpaths.every((subpath) => subpath.closed) ? object.color : "none"}" stroke="${object.subpaths.some((subpath) => !subpath.closed) ? object.color : "none"}" fill-rule="evenodd" transform="translate(${fmt(box.cx, 3)} ${fmt(box.cy, 3)}) rotate(${object.rotation || 0})"/>`;
      if (object.shape === "arrow") return `<polygon points="${arrowPoints(box)}" fill="${object.color}" transform="${rotation}"/>`;
      return `<rect x="${fmt(box.cx - box.w / 2, 3)}" y="${fmt(box.cy - box.h / 2, 3)}" width="${fmt(box.w, 3)}" height="${fmt(box.h, 3)}" fill="${object.color}" transform="${rotation}"/>`;
    }).join("\n");
    const flip = mirrored ? ` transform="translate(${W} 0) scale(-1 1)"` : "";
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${product.width}in" height="${product.height}in" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="${substrate}"/><g${flip}>${body}</g></svg>`;
    const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `signforge-${productKey}.svg`;
    anchor.click();
    URL.revokeObjectURL(url);
    flash("Preview SVG exported");
  }

  async function exportProductionJob(destination) {
    if (!activeCutColor) {
      setStatus("Nothing visible to cut");
      return;
    }
    if (customerApproved && !approvedBy.trim()) {
      setStatus("Enter who approved the artwork");
      return;
    }
    const approvalBroken = Boolean(approvedObjects) && !sameArtwork(objects, approvedObjects);
    setExporting(true);
    try {
      const colorName = usedColors.find((color) => color.value === activeCutColor)?.name || activeCutColor;
      const textFonts = objects.filter((object) => object.visible && object.type === "text" && object.color === activeCutColor).map((object) => object.fontFamily);
      const fonts = await loadFonts(textFonts);
      const job = await buildProductionJob({
        objects,
        productKey,
        product,
        color: activeCutColor,
        colorName,
        fonts,
        customerName,
        approvedBy: customerApproved && !approvalBroken ? approvedBy : "",
        copies,
        mirror: mirrored,
        weedBorder,
        rollWidthInches: rollWidth,
      });
      const json = JSON.stringify(job, null, 2);
      if (destination.startsWith("real:")) {
        const cutter = realCutters.find((item) => `real:${item.id}` === destination);
        if (job.approval.status !== "approved") {
          setStatus(approvalBroken
            ? "Not sent: the artwork changed after the customer approved it. Send a new proof for the change."
            : "Not sent: only approved artwork goes to the cutter. Tick Customer approved and enter who approved it.");
          return;
        }
        const result = await sendToCutter(cutter?.id, job);
        setStatus(result.error ? `Not sent: ${result.error}` : `${job.jobId} sent to ${cutter?.name || "the cutter"}. At the cutter, approve it with the job ID to cut.`);
        return;
      }
      if (destination === "cutter") {
        if (approvalBroken) window.alert("The artwork was changed after the customer approved it, so this job is not approved. Send a new proof for the change.");
        localStorage.setItem(VIRTUAL_CUTTER_HANDOFF_KEY, json);
        window.location.href = "/production/virtual-cutter";
        return;
      }
      const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${job.jobId}.production-job.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      setStatus(`${job.jobId} exported (${job.approval.status === "approved" ? "approved" : approvalBroken ? "awaiting approval: the artwork changed after the customer approved it" : "awaiting approval"})`);
    } catch (error) {
      setStatus(`Export failed: ${error.message}`);
    } finally {
      setExporting(false);
    }
  }

  // ---- shop: save and proofs ----------------------------------------------------

  async function saveToShop() {
    setSaving(true);
    try {
      const result = await saveDesign(designId, { name: designName, productKey, orderId: orderId || null, document: { objects, substrate, mirrored } });
      if (result.error) {
        setStatus(result.error);
        return null;
      }
      setDesignId(result.id);
      window.history.replaceState(null, "", `/design?design=${result.id}`);
      flash("Saved to your shop");
      return result.id;
    } catch (error) {
      setStatus(`Could not save: ${error.message}`);
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function sendProofToCustomer() {
    if (!orderId) {
      setStatus("Choose the order this design is for first");
      return;
    }
    const id = await saveToShop();
    if (!id) return;
    setSaving(true);
    try {
      const fonts = await loadFonts(fontsNeeded(objects));
      const svg = buildProofSvg({ objects, product, substrate, fonts });
      const result = await sendProof(id, svg);
      if (result.error) {
        setStatus(result.error);
        return;
      }
      setProofLink(result.link);
      setStatus(`Proof v${result.version} is ready. Send the link to the customer.`);
    } catch (error) {
      setStatus(`Could not send the proof: ${error.message}`);
    } finally {
      setSaving(false);
    }
  }

  async function copyProofLink() {
    try {
      await navigator.clipboard.writeText(proofLink);
      flash("Proof link copied");
    } catch {
      flash("Select the link and copy it");
    }
  }

  const orderChoices = orderId && !(cloud.orders || []).some((order) => order.id === orderId)
    ? [...(cloud.orders || []), { id: orderId, label: "Current order" }]
    : cloud.orders || [];
  const approvalBrokenNow = Boolean(approvedObjects) && !sameArtwork(objects, approvedObjects);

  // ---- rendering --------------------------------------------------------------

  function renderObject(object) {
    if (!object.visible) return null;
    const box = boxUnits(object, product, measured[object.id]);
    const transform = object.rotation ? `rotate(${object.rotation} ${box.cx} ${box.cy})` : undefined;
    const onPointerDown = (event) => startInteraction(event, object, "move");
    const cursorStyle = { cursor: object.locked ? "default" : "move" };
    if (object.type === "path") {
      const closed = object.subpaths.filter((subpath) => subpath.closed);
      const open = object.subpaths.filter((subpath) => !subpath.closed);
      return (
        <g key={object.id} transform={`translate(${box.cx} ${box.cy}) rotate(${object.rotation || 0})`} onPointerDown={onPointerDown} onDoubleClick={() => { if (!object.locked) { setSelectedId(object.id); setEditNodes(true); } }} style={cursorStyle} data-object-id={object.id}>
          {closed.length > 0 && <path d={subpathsToD(closed)} fill={object.color} fillRule="evenodd" />}
          {open.length > 0 && <>
            <path d={subpathsToD(open)} fill="none" stroke="transparent" strokeWidth={14} vectorEffect="non-scaling-stroke" pointerEvents="stroke" />
            <path d={subpathsToD(open)} fill="none" stroke={object.color} strokeWidth={2} vectorEffect="non-scaling-stroke" />
          </>}
        </g>
      );
    }
    if (object.type === "text") {
      return (
        <g key={object.id} transform={transform} onPointerDown={onPointerDown} style={cursorStyle} data-object-id={object.id}>
          <rect x={box.cx - box.w / 2} y={box.cy - box.h / 2} width={box.w} height={box.h} fill="none" pointerEvents="all" />
          <text
            ref={(element) => { if (element) textRefs.current.set(object.id, element); else textRefs.current.delete(object.id); }}
            x={box.cx}
            y={box.cy}
            fill={object.color}
            fontFamily={object.fontFamily}
            fontSize={object.fontSize}
            textAnchor="middle"
            dominantBaseline="central"
            style={{ fontSynthesis: "none", whiteSpace: "pre" }}
          >{object.text}</text>
        </g>
      );
    }
    return (
      <g key={object.id} transform={transform} onPointerDown={onPointerDown} style={cursorStyle} data-object-id={object.id}>
        {object.shape === "arrow"
          ? <polygon points={arrowPoints(box)} fill={object.color} />
          : <rect x={box.cx - box.w / 2} y={box.cy - box.h / 2} width={box.w} height={box.h} fill={object.color} />}
      </g>
    );
  }

  function renderNodes() {
    if (!nodeMode) return null;
    const box = boxUnits(selected, product);
    const nodeCount = selected.subpaths.reduce((sum, subpath) => sum + subpath.nodes.length, 0);
    const size = (nodeCount > 60 ? 5 : 8) * k; // smaller squares on busy outlines such as converted text
    return (
      <g transform={`translate(${box.cx} ${box.cy}) rotate(${selected.rotation || 0})`} className="nodeOverlay">
        <path d={subpathsToD(selected.subpaths)} fill="none" stroke="#60a5fa" strokeWidth={1} vectorEffect="non-scaling-stroke" pointerEvents="none" />
        {selected.subpaths.map((subpath, s) => subpath.nodes.map((n, i) => {
          const active = activeNode && activeNode.subpath === s && activeNode.index === i;
          return (
            <g key={`${s}-${i}`}>
              {active && ["in", "out"].map((which) => n[which] && (
                <g key={which}>
                  <line x1={n.x} y1={n.y} x2={n[which].x} y2={n[which].y} stroke="#f59e0b" strokeWidth={1} vectorEffect="non-scaling-stroke" pointerEvents="none" />
                  <circle cx={n[which].x} cy={n[which].y} r={4.5 * k} fill="#f59e0b" stroke="#fff" strokeWidth={1} vectorEffect="non-scaling-stroke" style={{ cursor: "pointer" }} onPointerDown={(event) => startNodeInteraction(event, { subpath: s, index: i }, which)} data-handle={`node-${which}`} />
                </g>
              ))}
              <rect x={n.x - size / 2} y={n.y - size / 2} width={size} height={size} fill={active ? "#f59e0b" : "#fff"} stroke="#2563eb" strokeWidth={1.5} vectorEffect="non-scaling-stroke" transform={n.smooth ? `rotate(45 ${n.x} ${n.y})` : undefined} style={{ cursor: "move" }} onPointerDown={(event) => startNodeInteraction(event, { subpath: s, index: i }, "node")} data-node={`${s}-${i}`} />
            </g>
          );
        }))}
      </g>
    );
  }

  function renderPenDraft() {
    if (tool !== "pen") return null;
    const nodes = penDraft?.nodes || [];
    const last = nodes[nodes.length - 1];
    const first = nodes[0];
    const nearFirst = first && penHover && nodes.length >= 3 && Math.hypot(penHover.x - first.x, penHover.y - first.y) <= PEN_CLOSE_PIXELS * k;
    return (
      <g className="penDraft">
        <rect x={0} y={0} width={W} height={H} fill="transparent" style={{ cursor: "crosshair" }} onPointerDown={onPenDown} onDoubleClick={() => finishPen(false)} data-pen-surface="true" />
        {nodes.length > 1 && <path d={subpathsToD([{ closed: false, nodes }])} fill="none" stroke="#60a5fa" strokeWidth={2} vectorEffect="non-scaling-stroke" pointerEvents="none" />}
        {last && penHover && !penDragging.current && <line x1={last.x} y1={last.y} x2={penHover.x} y2={penHover.y} stroke="#60a5fa" strokeDasharray="5 4" vectorEffect="non-scaling-stroke" pointerEvents="none" />}
        {nodes.map((n, i) => <rect key={i} x={n.x - 4 * k} y={n.y - 4 * k} width={8 * k} height={8 * k} fill={i === 0 && nearFirst ? "#f59e0b" : "#fff"} stroke="#2563eb" vectorEffect="non-scaling-stroke" pointerEvents="none" />)}
      </g>
    );
  }

  function renderSelection() {
    const extras = selectedObjects.filter((object) => object.id !== selectedId && object.visible).map((object) => {
      const box = boxUnits(object, product, measured[object.id]);
      return <rect key={object.id} x={box.cx - box.w / 2} y={box.cy - box.h / 2} width={box.w} height={box.h} fill="none" stroke="#60a5fa" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" pointerEvents="none" transform={object.rotation ? `rotate(${object.rotation} ${box.cx} ${box.cy})` : undefined} />;
    });
    if (!selected?.visible || !selectedBox) return extras;
    const { cx, cy, w, h } = selectedBox;
    const pad = 4 * k;
    const left = cx - w / 2 - pad;
    const top = cy - h / 2 - pad;
    const right = cx + w / 2 + pad;
    const bottom = cy + h / 2 + pad;
    const size = 10 * k;
    const transform = selected.rotation ? `rotate(${selected.rotation} ${cx} ${cy})` : undefined;
    const corners = [[left, top], [right, top], [right, bottom], [left, bottom]];
    if (nodeMode) return extras;
    return (
      <>{extras}<g transform={transform} className="selectionOverlay">
        <rect x={left} y={top} width={right - left} height={bottom - top} fill="none" stroke="#60a5fa" strokeWidth={1.5} strokeDasharray={selected.locked ? "6 4" : undefined} vectorEffect="non-scaling-stroke" pointerEvents="none" />
        {!selected.locked && <>
          {corners.map(([x, y], index) => (
            <rect key={index} x={x - size / 2} y={y - size / 2} width={size} height={size} fill="#2563eb" stroke="#fff" strokeWidth={1.5} vectorEffect="non-scaling-stroke" style={{ cursor: index % 2 ? "nesw-resize" : "nwse-resize" }} onPointerDown={(event) => startInteraction(event, selected, "resize")} data-handle="resize" />
          ))}
          <line x1={cx} y1={top} x2={cx} y2={top - 22 * k} stroke="#60a5fa" strokeWidth={1.5} vectorEffect="non-scaling-stroke" pointerEvents="none" />
          <circle cx={cx} cy={top - 22 * k} r={6 * k} fill="#fff" stroke="#2563eb" strokeWidth={2} vectorEffect="non-scaling-stroke" style={{ cursor: "grab" }} onPointerDown={(event) => startInteraction(event, selected, "rotate")} data-handle="rotate" />
        </>}
      </g></>
    );
  }

  function renderRulers() {
    const fontSize = R * 0.5;
    const tickLength = { major: R * 0.6, half: R * 0.4, minor: R * 0.22 };
    const everyOther = product.width > 30; // keep labels readable on wide signs
    return (
      <g className="rulers" pointerEvents="none">
        <rect x={0} y={-R} width={W} height={R} fill="#181d24" />
        <rect x={-R} y={0} width={R} height={H} fill="#181d24" />
        <rect x={-R} y={-R} width={R} height={R} fill="#10141a" />
        {rulerTicks(product.width).map((tick) => {
          const x = tick.inches * UNITS_PER_INCH;
          return <g key={`x${tick.inches}`}>
            <line x1={x} y1={0} x2={x} y2={-tickLength[tick.kind]} stroke="#6b7686" vectorEffect="non-scaling-stroke" />
            {tick.label && (!everyOther || tick.inches % 2 === 0) && <text x={x + fontSize * 0.2} y={-R * 0.55} fill="#9aa4b2" fontSize={fontSize} fontFamily="system-ui, sans-serif">{tick.label}</text>}
          </g>;
        })}
        {rulerTicks(product.height).map((tick) => {
          const y = tick.inches * UNITS_PER_INCH;
          return <g key={`y${tick.inches}`}>
            <line x1={0} y1={y} x2={-tickLength[tick.kind]} y2={y} stroke="#6b7686" vectorEffect="non-scaling-stroke" />
            {tick.label && <text x={-R * 0.95} y={y - fontSize * 0.2} fill="#9aa4b2" fontSize={fontSize} fontFamily="system-ui, sans-serif">{tick.label}</text>}
          </g>;
        })}
        {cursor && <>
          <line x1={mirrored ? W - cursor.x : cursor.x} y1={-R} x2={mirrored ? W - cursor.x : cursor.x} y2={0} stroke="#f59e0b" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
          <line x1={-R} y1={cursor.y} x2={0} y2={cursor.y} stroke="#f59e0b" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
        </>}
      </g>
    );
  }

  const gridLines = [];
  if (showGrid) {
    for (let inch = 1; inch < product.width; inch += 1) gridLines.push(<line key={`gx${inch}`} x1={inch * UNITS_PER_INCH} y1={0} x2={inch * UNITS_PER_INCH} y2={H} />);
    for (let inch = 1; inch < product.height; inch += 1) gridLines.push(<line key={`gy${inch}`} x1={0} y1={inch * UNITS_PER_INCH} x2={W} y2={inch * UNITS_PER_INCH} />);
  }

  const toInches = (units) => fmt(units / UNITS_PER_INCH, 3);
  const inch2 = (units) => toInches(units).toFixed(2);
  const multi = selectedObjects.length >= 2;
  // 100% zoom fits the whole sign in the canvas area.
  const STAGE_PADDING = 72;
  // Narrow screens stack the page, so there only the width counts.
  const fitWidth = !stageSize ? null : Math.max(160, stageSize.wide
    ? Math.min(stageSize.width - STAGE_PADDING, ((stageSize.height - STAGE_PADDING) * (W + R)) / (H + R))
    : stageSize.width - STAGE_PADDING);
  const hasOpenPaths = selectedObjects.some((object) => object.type === "path" && object.subpaths.some((subpath) => !subpath.closed));
  const selectedColorName = selected ? VINYL_COLORS.find((color) => color.value === selected.color)?.name || selected.color : null;

  function renderSizeBadge() {
    if (!selected?.visible || !selectedBox || nodeMode || tool === "pen") return null;
    const { cx, cy, w, h } = selectedBox;
    const left = mirrored ? W - (cx + w / 2) : cx - w / 2;
    const label = `W: ${inch2(w)} in   H: ${inch2(h)} in`;
    const fontSize = 12 * k;
    const width = (label.length * 6.9 + 16) * k;
    const height = 22 * k;
    const x = clamp(left, -R, W - width);
    const y = Math.max(-R, cy - h / 2 - height - 30 * k);
    return (
      <g className="sizeBadge" pointerEvents="none">
        <rect x={x} y={y} width={width} height={height} rx={3 * k} fill="#2563eb" />
        <text x={x + 8 * k} y={y + height / 2} fill="#fff" fontSize={fontSize} fontFamily="system-ui, sans-serif" fontWeight={600} dominantBaseline="central" style={{ whiteSpace: "pre" }}>{label}</text>
      </g>
    );
  }

  const menus = [
    { label: "File", items: [
      { label: "New sign", onSelect: startOver },
      { label: cloud.enabled ? "Open saved design…" : "Open browser draft", onSelect: openSaved },
      { separator: true },
      { label: cloud.enabled ? "Save to shop" : "Save draft in this browser", shortcut: "Ctrl S", onSelect: cloud.enabled ? saveToShop : saveDraft, disabled: saving },
      ...(cloud.enabled ? [{ label: "Save draft in this browser", onSelect: saveDraft }, { label: "Load browser draft", onSelect: loadDraft }] : [{ label: "Load browser draft", onSelect: loadDraft }]),
      { separator: true },
      { label: "Send proof to customer", onSelect: sendProofToCustomer, disabled: !cloud.enabled || !orderId || saving },
      { label: "Export preview SVG", onSelect: exportSvg },
      { label: "Browse templates", href: "/design/templates" },
      { label: "Ask the design agent…", href: "/agents#design" },
      { label: "Download production job", onSelect: () => exportProductionJob("download"), disabled: !usedColors.length || exporting },
    ] },
    { label: "Edit", items: [
      { label: "Undo", shortcut: "Ctrl Z", onSelect: doUndo, disabled: !history.past.length },
      { label: "Redo", shortcut: "Ctrl Shift Z", onSelect: doRedo, disabled: !history.future.length },
      { separator: true },
      { label: "Duplicate", shortcut: "Ctrl D", onSelect: duplicateSelected, disabled: !selected },
      { label: "Delete", shortcut: "Del", onSelect: deleteSelected, disabled: !selectedIds.length },
      { separator: true },
      { label: "Select all", shortcut: "Ctrl A", onSelect: selectAll },
      { label: "Deselect", shortcut: "Esc", onSelect: () => setSelectedId(null), disabled: !selectedIds.length },
    ] },
    { label: "View", items: [
      { label: "Zoom in", shortcut: "Ctrl +", onSelect: () => zoomBy(1.25) },
      { label: "Zoom out", shortcut: "Ctrl −", onSelect: () => zoomBy(0.8) },
      { label: "Fit to window", shortcut: "Ctrl 0", onSelect: () => setZoom(100) },
      { separator: true },
      { label: "Grid", checked: showGrid, onSelect: () => setShowGrid((value) => !value) },
      { label: "Snap to ¼ inch", checked: snap, onSelect: () => setSnap((value) => !value) },
      { label: "Safe area", checked: showSafeArea, onSelect: () => setShowSafeArea((value) => !value) },
      { label: "Mirror (for window lettering)", checked: mirrored, onSelect: () => setMirrored((value) => !value) },
    ] },
    { label: "Arrange", items: [
      { label: "Bring to front", shortcut: "Shift ]", onSelect: () => order("front"), disabled: !selected },
      { label: "Bring forward", shortcut: "]", onSelect: () => order("forward"), disabled: !selected },
      { label: "Send backward", shortcut: "[", onSelect: () => order("backward"), disabled: !selected },
      { label: "Send to back", shortcut: "Shift [", onSelect: () => order("back"), disabled: !selected },
      { separator: true },
      ...[["left", "Align left"], ["center", "Center across"], ["right", "Align right"], ["top", "Align top"], ["middle", "Center up and down"], ["bottom", "Align bottom"]].map(([how, label]) => ({ label, onSelect: () => align(how), disabled: !selected || selected.locked })),
      { separator: true },
      { label: selected?.locked ? "Unlock" : "Lock", onSelect: () => updateObject(selected.id, { locked: !selected.locked }), disabled: !selected },
    ] },
    { label: "Path", items: [
      { label: "Weld", onSelect: () => combine("weld"), disabled: !multi },
      { label: "Cut out", onSelect: () => combine("cutout"), disabled: !multi },
      { label: "Keep overlap", onSelect: () => combine("intersect"), disabled: !multi },
      { label: "Combine", onSelect: () => combineSelected(false), disabled: !multi },
      { label: "Join lines", onSelect: () => combineSelected(true), disabled: !multi || !hasOpenPaths },
      { separator: true },
      { label: "Convert to curves", onSelect: convertSelected, disabled: !selected || selected.type === "path" || selected.locked },
      { label: nodeMode ? "Stop editing nodes" : "Edit nodes", onSelect: () => { setEditNodes((value) => !value); setActiveNode(null); setDockTop("object"); }, disabled: selected?.type !== "path" || selected.locked },
      { label: "Break apart", onSelect: breakSelectedApart, disabled: selected?.type !== "path" || selected.locked || selected.subpaths.length < 2 },
      { label: "Join ends", onSelect: joinSelectedEnds, disabled: selected?.type !== "path" || selected.locked || !selected.subpaths.some((subpath) => !subpath.closed) },
    ] },
    { label: "Effects", items: Object.entries(EFFECTS).map(([key, spec]) => ({ label: `${spec.label}…`, onSelect: () => showEffect(key) })) },
    { label: "Trace", items: [
      { label: "Import image to trace", disabled: true, title: "Coming in phase D4" },
      { label: "Trace logo to cut lines", disabled: true, title: "Coming in phase D4" },
    ] },
    { label: "Production", items: [
      ...realCutters.map((cutter) => ({ label: `Send to ${cutter.name}`, onSelect: () => exportProductionJob(`real:${cutter.id}`), disabled: !usedColors.length || exporting })),
      { label: "Send to Virtual Cutter", onSelect: () => exportProductionJob("cutter"), disabled: !usedColors.length || exporting },
      { label: "Download job file", onSelect: () => exportProductionJob("download"), disabled: !usedColors.length || exporting },
      { label: "Roland GS-24 (after the Raspberry Pi is set up)", disabled: true },
      { separator: true },
      { label: "Open the Virtual Cutter", href: "/production/virtual-cutter" },
    ] },
    { label: "Window", items: [
      { label: "Layers", onSelect: () => setDockTop("layers") },
      { label: "Object", onSelect: () => setDockTop("object") },
      { label: "History", onSelect: () => setDockTop("history") },
      { label: "Color", onSelect: () => setDockMid("color") },
      { label: "Effects", onSelect: () => setDockMid("effects") },
      { label: "Shop", onSelect: () => setDockMid("shop") },
      { separator: true },
      { label: "Dashboard", href: "/dashboard" },
      { label: "Customers", href: "/customers" },
      { label: "Quotes", href: "/quotes" },
      { label: "Orders", href: "/orders" },
    ] },
    { label: "Help", items: [{ label: "Keyboard shortcuts", shortcut: "?", onSelect: () => setShowShortcuts(true) }] },
  ];

  const tools = [
    ["select", "Select", "V", () => chooseTool("select"), tool === "select"],
    ["pen", "Pen", "P", () => chooseTool("pen"), tool === "pen"],
    ["text", "Add text", null, addText],
    ["rectangle", "Add rectangle", null, () => addShape("rectangle")],
    ["arrow", "Add arrow", null, () => addShape("arrow")],
  ];

  return (
    <main className="studioPage studioDesk">
      <header className="deskMenubar">
        <a className="deskBrand" href="/" title="SignForge home"><span className="brandMark">SF</span><span>SignForge <em>Studio</em></span></a>
        <MenuBar menus={menus} />
      </header>

      <div className="deskCommandbar" role="toolbar" aria-label="Commands">
        <div className="deskGroup">
          <button onClick={startOver} title="Start a new sign (Undo brings the old one back)" type="button"><Icon name="newFile" />New</button>
          <button onClick={openSaved} type="button"><Icon name="open" />Open</button>
          <button disabled={saving} onClick={cloud.enabled ? saveToShop : saveDraft} title={cloud.enabled ? "Save to your shop (Ctrl S)" : "Save a draft in this browser (Ctrl S)"} type="button"><Icon name="save" />Save</button>
          <button disabled title="Import images and files: coming in phase D4" type="button"><Icon name="import" />Import</button>
          <button onClick={exportSvg} title="Export a preview SVG" type="button"><Icon name="export" />Export</button>
        </div>
        <div className="deskGroup">
          <button disabled={!multi} onClick={() => combine("weld")} title="Shift-click two or more objects, then weld" type="button"><Icon name="weld" />Weld</button>
          <button onClick={() => showEffect("outline")} type="button"><Icon name="contour" />Contour</button>
          <button disabled title="Trace: coming in phase D4" type="button"><Icon name="trace" />Trace</button>
          <button disabled title="Bleed for print and cut: coming in phase D4" type="button"><Icon name="bleed" />Bleed</button>
          <button disabled title="Nesting: planned" type="button"><Icon name="nesting" />Nesting</button>
        </div>
        <div className="deskGroup deskStatus">
          <p className={`studioStatus statusPill ${status === "Ready" ? "ready" : ""}`} role="status">{status === "Ready" && <Icon name="check" size={16} />}<span>{status === "Ready" ? "Design: Ready" : status}</span></p>
          <label className="deskTarget">Production:
            <select value={productionTarget} onChange={(event) => setProductionTarget(event.target.value)}>
              {productionTargets.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              {!realCutters.length && <option disabled value="gs24">{cloud.enabled ? "Your cutter: add it in Settings, Cutters" : "Your cutter: sign in to your shop"}</option>}
            </select>
          </label>
        </div>
      </div>

      <div className="deskBody">
        <aside className="deskTools" aria-label="Design tools">
          {tools.map(([icon, label, key, onClick, active]) => (
            <button aria-label={label} aria-pressed={active === undefined ? undefined : active} className={active ? "active" : ""} key={icon} onClick={onClick} title={key ? `${label} (${key})` : label} type="button"><Icon name={icon} size={20} /></button>
          ))}
          <hr />
          <button aria-label="Duplicate" disabled={!selected} onClick={duplicateSelected} title="Duplicate (Ctrl D)" type="button"><Icon name="duplicate" size={20} /></button>
          <button aria-label="Delete" className="dangerTool" disabled={!selectedIds.length} onClick={deleteSelected} title="Delete (Del)" type="button"><Icon name="trash" size={20} /></button>
          <button aria-label="Undo" disabled={!history.past.length} onClick={doUndo} title="Undo (Ctrl Z)" type="button"><Icon name="undo" size={20} /></button>
          <button aria-label="Redo" disabled={!history.future.length} onClick={doRedo} title="Redo (Ctrl Shift Z)" type="button"><Icon name="redo" size={20} /></button>
          <hr />
          <button aria-label="Zoom in" onClick={() => zoomBy(1.25)} title="Zoom in (Ctrl +)" type="button"><Icon name="zoomIn" size={20} /></button>
          <button aria-label="Zoom out" onClick={() => zoomBy(0.8)} title="Zoom out (Ctrl −)" type="button"><Icon name="zoomOut" size={20} /></button>
          <button aria-label="Fit to window" onClick={() => setZoom(100)} title="Fit (Ctrl 0)" type="button"><Icon name="fit" size={20} /></button>
        </aside>

        <section className="deskWorkspace">
          <div className="deskDocTabs">
            <div className="deskDocTab active" title={designId ? "Saved in your shop" : "Not saved to the shop yet"}>
              <span>{designName || "Untitled sign"}{designId ? "" : " *"}</span>
              <small>{product.label}</small>
            </div>
            <button aria-label="New sign" className="deskNewTab" onClick={startOver} title="New sign" type="button"><Icon name="plus" size={16} /></button>
          </div>
          <div className="workspaceToolbar deskOptions">
            <div className="toolbarGroup">
              <label>Product
                <select value={productKey} onChange={(event) => setProductKey(event.target.value)}>
                  {Object.entries(PRODUCT_SIZES).map(([key, size]) => <option key={key} value={key}>{size.label}</option>)}
                </select>
              </label>
              <label>Sign blank
                <select value={substrate} onChange={(event) => setSubstrate(event.target.value)}>
                  {SUBSTRATES.map((item) => <option key={item.value} value={item.value}>{item.name}</option>)}
                </select>
              </label>
            </div>
            <div className="toolbarGroup compactTools">
              <button aria-pressed={snap} className={snap ? "activeControl" : ""} onClick={() => setSnap((value) => !value)} title="Snap to ¼ inch (hold Alt while dragging to skip)" type="button">Snap</button>
              <button aria-pressed={showGrid} className={showGrid ? "activeControl" : ""} onClick={() => setShowGrid((value) => !value)} type="button">Grid</button>
              <button aria-pressed={showSafeArea} className={showSafeArea ? "activeControl" : ""} onClick={() => setShowSafeArea((value) => !value)} type="button">Safe area</button>
              <button aria-pressed={mirrored} className={mirrored ? "activeControl" : ""} onClick={() => setMirrored((value) => !value)} type="button">Mirror</button>
            </div>
          </div>

          <div className="canvasStage svgStage" ref={stageRef}>
            {tool === "pen" && <div className="penHint">
              <span>Click for corners, drag for curves. Click the first point to close; Enter finishes a line; Esc cancels.</span>
              {penDraft && <>
                <button disabled={penDraft.nodes.length < 3} onClick={() => finishPen(true)} type="button">Close shape</button>
                <button disabled={penDraft.nodes.length < 2} onClick={() => finishPen(false)} type="button">Finish line</button>
              </>}
            </div>}
            <svg
              ref={svgRef}
              className="studioSvg"
              viewBox={`${-R} ${-R} ${W + R} ${H + R}`}
              style={{ width: fitWidth ? `${Math.round((fitWidth * zoom) / 100)}px` : `${zoom}%` }}
              onPointerMove={onPointerMove}
              onPointerUp={endInteraction}
              onPointerCancel={endInteraction}
              onPointerLeave={() => setCursor(null)}
              aria-label={`${product.label} canvas`}
              role="img"
            >
              {renderRulers()}
              <g transform={mirrored ? `translate(${W} 0) scale(-1 1)` : undefined}>
                <rect className="signBlank" x={0} y={0} width={W} height={H} fill={substrate} onPointerDown={() => setSelectedId(null)} />
                {showGrid && <g stroke="#60a5fa" strokeOpacity={0.25} vectorEffect="non-scaling-stroke" pointerEvents="none">{gridLines}</g>}
                {showSafeArea && <rect x={W * 0.05} y={H * 0.05} width={W * 0.9} height={H * 0.9} fill="none" stroke="#94a3b8" strokeOpacity={0.6} strokeDasharray="8 6" vectorEffect="non-scaling-stroke" pointerEvents="none" />}
                {objects.map(renderObject)}
                {guides.vertical && <line x1={W / 2} y1={0} x2={W / 2} y2={H} stroke="#ec4899" strokeWidth={1} vectorEffect="non-scaling-stroke" pointerEvents="none" />}
                {guides.horizontal && <line x1={0} y1={H / 2} x2={W} y2={H / 2} stroke="#ec4899" strokeWidth={1} vectorEffect="non-scaling-stroke" pointerEvents="none" />}
                {renderSelection()}
                {renderNodes()}
                {renderPenDraft()}
              </g>
              {renderSizeBadge()}
            </svg>
          </div>

          <div className="deskSwatches" role="toolbar" aria-label="Vinyl colors">
            {VINYL_COLORS.map((color) => (
              <button aria-label={`Color ${color.name}`} className={`swatch ${selected?.color === color.value ? "swatchActive" : ""}`} disabled={!selectedIds.length} key={color.value} onClick={() => applyColor(color.value)} style={{ background: color.value }} title={color.name} type="button" />
            ))}
            <button aria-label="Add a vinyl color" className="deskAddSwatch" disabled title="Custom vinyl colors: planned" type="button"><Icon name="plus" size={16} /></button>
            <span className="deskSwatchNote">{selectedIds.length ? `Click a color to apply it to ${selectedIds.length === 1 ? "the selection" : `${selectedIds.length} objects`}` : "Select artwork, then click a vinyl color"}</span>
          </div>
        </section>

        <aside className="deskDock propertiesPanel">
          <TabbedPanel active={dockTop} label="Layers and object" onChange={setDockTop} tabs={[["layers", "Layers"], ["object", "Object"], ["history", "History"]]}>
            {dockTop === "layers" && <>
              <div className="layerList">
                {[...objects].reverse().map((object) => (
                  <div className={`layerItem layerButton ${selectedIds.includes(object.id) ? "selectedLayer" : ""}`} key={object.id}>
                    <button aria-label={object.visible ? `Hide ${object.name}` : `Show ${object.name}`} className="iconButton" onClick={() => updateObject(object.id, { visible: !object.visible })} type="button"><Icon name={object.visible ? "eye" : "eyeOff"} size={16} /></button>
                    <button className="layerName" onClick={(event) => event.shiftKey ? setSelectedIds((ids) => ids.includes(object.id) ? ids.filter((id) => id !== object.id) : [...ids, object.id]) : setSelectedId(object.id)} type="button">
                      <i className="layerSwatch" style={{ background: object.color }} />
                      <span><strong>{object.name}</strong><small>{object.type === "shape" ? object.shape : object.type}</small></span>
                    </button>
                    <button aria-label={object.locked ? `Unlock ${object.name}` : `Lock ${object.name}`} className={`iconButton ${object.locked ? "isLocked" : ""}`} onClick={() => updateObject(object.id, { locked: !object.locked })} title={object.locked ? "Locked" : "Unlocked"} type="button"><Icon name={object.locked ? "lock" : "unlock"} size={16} /></button>
                  </div>
                ))}
              </div>
              <div className="vinylUsage">
                <p className="eyebrow">Vinyl by color</p>
                {usage.length ? <ul>
                  {usage.map((item) => {
                    const name = VINYL_COLORS.find((color) => color.value === item.color)?.name || item.color;
                    const fits = Math.min(item.widthInches, item.heightInches) + weedMargin <= rollWidth;
                    return (
                      <li key={item.color}>
                        <i className="layerSwatch" style={{ background: item.color }} />
                        <span><strong>{name}</strong><small>{item.count} object{item.count === 1 ? "" : "s"} · {item.widthInches} × {item.heightInches} in{fits ? "" : ` · wider than the ${rollWidth} in roll`}</small></span>
                      </li>
                    );
                  })}
                </ul> : <p className="formNote">No visible artwork.</p>}
              </div>
            </>}

            {dockTop === "history" && <div className="historyList">
              {[...history.past, history.present, ...history.future].map((state, index) => {
                const current = index === history.past.length;
                return (
                  <button className={`historyItem ${current ? "current" : ""} ${index > history.past.length ? "undone" : ""}`} key={index} onClick={() => setHistory((value) => goToStep(value, index))} type="button">
                    <span>{index === 0 ? "Start" : `Step ${index}`}</span><small>{state.length} object{state.length === 1 ? "" : "s"}{current ? " · now" : ""}</small>
                  </button>
                );
              }).reverse()}
              <p className="formNote">Click a step to go back to it. The last {HISTORY_LIMIT} steps are kept.</p>
            </div>}

            {dockTop === "object" && <>
              {multi && <div className="pathTools">
                <p className="eyebrow">{selectedObjects.length} objects selected</p>
                <div className="buttonGrid">
                  <button onClick={() => combine("weld")} title="Join into one outline" type="button">Weld</button>
                  <button onClick={() => combine("cutout")} title="Cut the upper objects out of the bottom one" type="button">Cut out</button>
                  <button onClick={() => combine("intersect")} title="Keep only where they overlap" type="button">Overlap</button>
                  <button onClick={() => combineSelected(false)} title="One object, shapes unchanged" type="button">Combine</button>
                  <button disabled={!hasOpenPaths} onClick={() => combineSelected(true)} title="Connect the nearest ends of open lines" type="button">Join lines</button>
                </div>
                <p className="formNote">Weld joins overlapping letters and shapes into one cut line. Cut out removes the upper objects from the bottom one. The result takes the bottom object&apos;s color. Undo brings the originals back.</p>
              </div>}
              {selected ? <div className="propertyForm">
                <p className="deskObjectName"><strong>{selected.name}</strong><small>{selected.type === "shape" ? selected.shape : selected.type}{selected.locked ? " · locked" : ""}</small></p>
                {selected.type === "text" && <>
                  <label className="fieldLabel">Text<input value={selected.text} onChange={(event) => updateObject(selected.id, { text: event.target.value, name: event.target.value || "Text" }, "text")} /></label>
                  <label className="fieldLabel">Font<select value={selected.fontFamily} onChange={(event) => updateObject(selected.id, { fontFamily: event.target.value })}>{Object.entries(FONTS).map(([name, info]) => <option key={name} value={name}>{name} (like {info.similarTo})</option>)}</select></label>
                  <NumberField label="Font size (in)" min={0.1} max={50} step={0.25} value={selected.fontSize / UNITS_PER_INCH} onChange={(value) => updateObject(selected.id, { fontSize: fmt(value * UNITS_PER_INCH, 2) }, "fontSize")} />
                </>}
                <div className="twoFieldGrid">
                  <NumberField label="Center X (in)" min={0} max={product.width} value={(selected.x / 100) * product.width} onChange={(value) => updateObject(selected.id, { x: fmt((value / product.width) * 100, 3) }, "x")} />
                  <NumberField label="Center Y (in)" min={0} max={product.height} value={(selected.y / 100) * product.height} onChange={(value) => updateObject(selected.id, { y: fmt((value / product.height) * 100, 3) }, "y")} />
                </div>
                {selected.type === "text"
                  ? <p className="formNote">Size on the sign: {selectedBox ? `${inch2(selectedBox.w)} × ${inch2(selectedBox.h)} in` : "measuring…"} (letter box). Drag a corner to scale.</p>
                  : <div className="twoFieldGrid">
                    <NumberField label="Width (in)" min={0.25} max={product.width * 2} value={(selected.width / 100) * product.width} onChange={(value) => selected.type === "path" ? replaceObject(selected.id, (object) => scalePath(object, { width: (value / product.width) * 100, height: object.height })) : updateObject(selected.id, { width: fmt((value / product.width) * 100, 3) }, "width")} />
                    <NumberField label="Height (in)" min={0.25} max={product.height * 2} value={(selected.height / 100) * product.height} onChange={(value) => selected.type === "path" ? replaceObject(selected.id, (object) => scalePath(object, { width: object.width, height: (value / product.height) * 100 })) : updateObject(selected.id, { height: fmt((value / product.height) * 100, 3) }, "height")} />
                  </div>}
                <NumberField label="Rotation (°)" min={-180} max={180} step={1} value={selected.rotation || 0} onChange={(value) => updateObject(selected.id, { rotation: value }, "rotation")} />
                {selected.type === "path"
                  ? <div className="pathTools">
                    <button aria-pressed={nodeMode} className={`button ${nodeMode ? "primary" : "secondary"} smallButton`} disabled={selected.locked} onClick={() => { setEditNodes((value) => !value); setActiveNode(null); }} type="button">{nodeMode ? "Done editing nodes" : "Edit nodes"}</button>
                    {!nodeMode && <div className="buttonGrid four">
                      <button disabled={selected.locked || selected.subpaths.length < 2} onClick={breakSelectedApart} title="One object per piece; letter holes stay with their letter" type="button">Break apart</button>
                      <button disabled={selected.locked || !selected.subpaths.some((subpath) => !subpath.closed)} onClick={joinSelectedEnds} title="Close an open line, or connect the nearest ends" type="button">Join ends</button>
                    </div>}
                    {nodeMode && <>
                      <p className="formNote">{activeNode ? "Drag the node or its orange handles. Delete removes the node." : "Click a node to select it. Square = corner, diamond = smooth."}</p>
                      <div className="buttonGrid">
                        <button disabled={!activeNode} onClick={() => editActiveNode(toggleSmooth)} type="button">{activeNode && selected.subpaths[activeNode.subpath]?.nodes[activeNode.index]?.smooth ? "Make corner" : "Make smooth"}</button>
                        <button disabled={!activeNode} onClick={() => editActiveNode(insertNodeAfter)} type="button">Add node</button>
                        <button disabled={!activeNode} onClick={deleteActiveNode} type="button">Delete node</button>
                        <button disabled={!activeNode} onClick={breakActiveNode} title="Open the path at this node" type="button">Break here</button>
                      </div>
                    </>}
                  </div>
                  : <button className="button secondary smallButton" disabled={selected.locked} onClick={convertSelected} title="Turn into an editable outline" type="button">Convert to curves</button>}
                <div className="buttonGrid" aria-label="Align to sign">
                  {[["left", "⇤ Left"], ["center", "↔ Center"], ["right", "Right ⇥"], ["top", "⤒ Top"], ["middle", "↕ Middle"], ["bottom", "Bottom ⤓"]].map(([how, label]) => (
                    <button disabled={selected.locked} key={how} onClick={() => align(how)} type="button">{label}</button>
                  ))}
                </div>
                <div className="buttonGrid four" aria-label="Arrange">
                  <button onClick={() => order("front")} title="Shift+]" type="button">To front</button>
                  <button onClick={() => order("forward")} title="]" type="button">Forward</button>
                  <button onClick={() => order("backward")} title="[" type="button">Backward</button>
                  <button onClick={() => order("back")} title="Shift+[" type="button">To back</button>
                </div>
              </div> : !multi && <p className="formNote">Click an object on the sign, or a layer, to edit it. Shift-click to select several.</p>}
            </>}
          </TabbedPanel>

          <TabbedPanel active={dockMid} label="Color, effects and shop" onChange={setDockMid} tabs={[["color", "Color"], ["effects", "Effects"], ["shop", "Shop"]]}>
            {dockMid === "color" && <div className="colorTab">
              <div className="colorCurrent">
                <i style={{ background: selected?.color || "transparent" }} />
                <span><strong>{selected ? selectedColorName : "Nothing selected"}</strong><small>{selected ? "Vinyl color of the selection" : "Select artwork to color it"}</small></span>
              </div>
              <div className="colorList" role="radiogroup" aria-label="Vinyl color">
                {VINYL_COLORS.map((color) => (
                  <button aria-checked={selected?.color === color.value} className={selected?.color === color.value ? "active" : ""} disabled={!selectedIds.length} key={color.value} onClick={() => applyColor(color.value)} role="radio" type="button">
                    <i style={{ background: color.value }} /><span>{color.name}</span>
                  </button>
                ))}
              </div>
              <p className="eyebrow">Sign blank</p>
              <div className="swatchRow" role="radiogroup" aria-label="Sign blank color">
                {SUBSTRATES.map((item) => (
                  <button aria-checked={substrate === item.value} aria-label={`Sign blank ${item.name}`} className={`swatch ${substrate === item.value ? "swatchActive" : ""}`} key={item.value} onClick={() => setSubstrate(item.value)} role="radio" style={{ background: item.value }} title={item.name} type="button" />
                ))}
              </div>
              <p className="formNote">Each vinyl color is cut as its own job. Print colors (CMYK, spot, gradients) come with print and cut in phase D4.</p>
            </div>}

            {dockMid === "effects" && <section className="effectPanel">
              <div className="segmented" role="radiogroup" aria-label="Effect">
                {Object.entries(EFFECTS).map(([key, spec]) => (
                  <button aria-checked={effect.type === key} className={effect.type === key ? "segmentActive" : ""} key={key} onClick={() => setEffectType(key)} role="radio" type="button">{spec.label}</button>
                ))}
              </div>
              <div className="twoFieldGrid">
                <NumberField label="Distance (in)" min={0.01} max={6} step={0.0625} value={effect.distance} onChange={(value) => setEffect((current) => ({ ...current, distance: value }))} />
                {EFFECTS[effect.type].kind === "contour"
                  ? <label className="fieldLabel">Corners<select value={effect.join} onChange={(event) => setEffect((current) => ({ ...current, join: event.target.value }))}><option value="round">Round</option><option value="miter">Sharp</option><option value="square">Clipped</option></select></label>
                  : <NumberField label="Angle (°)" min={-180} max={360} step={15} value={effect.angle} onChange={(value) => setEffect((current) => ({ ...current, angle: value }))} />}
              </div>
              <label className="checkField"><input checked={effect.knockout} onChange={(event) => setEffect((current) => ({ ...current, knockout: event.target.checked }))} type="checkbox" /> {effect.type === "inline" ? "Inline as a band (hollow center)" : "Knock out under the artwork"}</label>
              {EFFECTS[effect.type].kind === "shadow" && effect.knockout && <NumberField label="Gap from the letters (in)" min={0} max={1} step={0.0625} value={effect.gap} onChange={(value) => setEffect((current) => ({ ...current, gap: value }))} />}
              <label className="fieldLabel">Effect color
                <div className="swatchRow" role="radiogroup" aria-label="Effect color">
                  {VINYL_COLORS.map((color) => (
                    <button aria-checked={effect.color === color.value} aria-label={`Effect color ${color.name}`} className={`swatch ${effect.color === color.value ? "swatchActive" : ""}`} key={color.value} onClick={() => setEffect((current) => ({ ...current, color: color.value }))} role="radio" style={{ background: color.value }} title={color.name} type="button" />
                  ))}
                </div>
              </label>
              <button className="button primary smallButton" disabled={!selectedObjects.length || nodeMode || tool === "pen"} onClick={addEffect} type="button">Add {EFFECTS[effect.type].label.toLowerCase()}{selectedObjects.length > 1 ? ` to ${selectedObjects.length} objects` : ""}</button>
              <p className="formNote">{selectedObjects.length ? (effect.knockout ? "Knock out saves vinyl and leaves no layer under the letters." : "A full layer behind the letters is easier to line up when applying.") : "Select the artwork to outline or shadow first."}</p>
            </section>}

            {dockMid === "shop" && <section className="shopPanel">
              {cloud.approval && <p className={`notice ${approvalBrokenNow ? "warn" : "ok"}`}>
                {approvalBrokenNow
                  ? `Changed since ${cloud.approval.by} approved v${cloud.approval.version}. Jobs exported now are not approved; send a new proof.`
                  : `Approved by ${cloud.approval.by} (proof v${cloud.approval.version}${cloud.approval.orderNumber ? `, ${cloud.approval.orderNumber}` : ""}). Ready for production export.`}
              </p>}
              {cloud.enabled ? <div className="propertyForm">
                <label className="fieldLabel">Design name<input maxLength={200} value={designName} onChange={(event) => setDesignName(event.target.value)} /></label>
                <label className="fieldLabel">Order
                  <select value={orderId} onChange={(event) => setOrderId(event.target.value)}>
                    <option value="">Not linked to an order</option>
                    {orderChoices.map((order) => <option key={order.id} value={order.id}>{order.label}</option>)}
                  </select>
                </label>
                <div className="buttonGrid four">
                  <button disabled={saving} onClick={saveToShop} type="button">{designId ? "Save" : "Save to shop"}</button>
                  <button disabled={saving || !orderId} onClick={sendProofToCustomer} title={orderId ? "Save, then create a proof link for the customer" : "Link an order first"} type="button">Send proof</button>
                </div>
                {proofLink && <div className="proofLinkBox">
                  <input aria-label="Proof link" onFocus={(event) => event.target.select()} readOnly value={proofLink} />
                  <div className="buttonGrid four">
                    <button onClick={copyProofLink} type="button">Copy link</button>
                    <a className="linkLikeButton" href={proofLink} rel="noreferrer" target="_blank">Open proof</a>
                  </div>
                </div>}
                {cloud.designs?.length > 0 && <label className="fieldLabel">Open a saved design
                  <select onChange={(event) => { if (event.target.value) window.location.href = `/design?design=${event.target.value}`; }} ref={openSelectRef} value="">
                    <option value="">Choose…</option>
                    {cloud.designs.map((design) => <option key={design.id} value={design.id}>{design.name}</option>)}
                  </select>
                </label>}
                <p className="formNote">Saving keeps the design with the order. Send proof gives you a link for the customer to approve.</p>
              </div> : <p className="formNote">{cloud.reason === "signed-out"
                ? <><a href="/login?next=/design">Sign in</a> to save designs to your shop and send proofs to customers.</>
                : SIGNED_OUT_REASONS[cloud.reason] || SIGNED_OUT_REASONS["not-configured"]}</p>}
            </section>}
          </TabbedPanel>

          <section className="deskPanel productionExport" aria-label="Production">
            <div className="deskPanelTitle"><Icon name="cutter" size={16} /><h2>Production</h2></div>
            <div className="deskPanelBody">
              {usedColors.length ? <div className="propertyForm deskProduction">
                <label className="deskRow">Output<select disabled value="cutter"><option value="cutter">Vinyl cutter</option></select></label>
                <label className="deskRow">Device<select value={productionTarget} onChange={(event) => setProductionTarget(event.target.value)}>
                  {productionTargets.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  {!realCutters.length && <option disabled value="gs24">{cloud.enabled ? "Your cutter: add it in Settings, Cutters" : "Your cutter: sign in to your shop"}</option>}
                </select></label>
                <label className="deskRow">Vinyl<select value={activeCutColor} onChange={(event) => setCutColor(event.target.value)}>{usedColors.map((color) => <option key={color.value} value={color.value}>{color.name}</option>)}</select></label>
                <label className="deskRow">Roll<select value={rollWidth} onChange={(event) => setRollWidth(Number(event.target.value))}><option value="12">12 in</option><option value="15">15 in</option><option value="24">24 in</option></select></label>
                <label className="deskRow">Copies<input min="1" max="100" type="number" value={copies} onChange={(event) => setCopies(clamp(Number(event.target.value) || 1, 1, 100))} /></label>
                <label className="checkField"><input checked={weedBorder} onChange={(event) => setWeedBorder(event.target.checked)} type="checkbox" /> Weed border (¼ in)</label>
                <label className="checkField"><input checked disabled type="checkbox" /> Cut only</label>
                <label className="checkField" title="Print and cut with registration marks: phase D4"><input disabled type="checkbox" /> Print and cut (with marks)</label>
                <label className="fieldLabel">Customer<input placeholder="Customer or business name" value={customerName} onChange={(event) => setCustomerName(event.target.value)} /></label>
                <label className="checkField"><input checked={customerApproved} onChange={(event) => setCustomerApproved(event.target.checked)} type="checkbox" /> Customer approved this artwork</label>
                {customerApproved && <label className="fieldLabel">Approved by<input placeholder="Name of the person who approved" value={approvedBy} onChange={(event) => setApprovedBy(event.target.value)} /></label>}
                <button className="deskSend" disabled={exporting} onClick={() => exportProductionJob(productionTarget)} type="button"><Icon name="play" size={18} />Send to production</button>
                <p className="formNote">Text is converted to outlines and each job cuts one vinyl color. {mirrored ? "Mirror is on, so the cut will be mirrored. " : ""}Unapproved jobs can be previewed but the engine will not run them.</p>
              </div> : <p className="formNote">Make at least one object visible to send a cut job.</p>}
            </div>
          </section>
        </aside>
      </div>

      <footer className="deskStatusbar">
        <span>Selection: {selectedObjects.length ? `${selectedObjects.length} object${selectedObjects.length === 1 ? "" : "s"}` : "none"}</span>
        <span>W: {selectedBox ? `${inch2(selectedBox.w)} in` : "—"}</span>
        <span>H: {selectedBox ? `${inch2(selectedBox.h)} in` : "—"}</span>
        <span title="Center of the selection">X: {selectedBox ? `${inch2(selectedBox.cx)} in` : "—"}</span>
        <span title="Center of the selection">Y: {selectedBox ? `${inch2(selectedBox.cy)} in` : "—"}</span>
        <span className="deskCursor">{cursor ? `Cursor ${inch2(cursor.x)}, ${inch2(cursor.y)} in` : "Cursor —"}</span>
        {mirrored && <span className="warnText">Mirrored</span>}
        <span className="deskSpacer" />
        <span>{product.width} × {product.height} in · Vinyl</span>
        <span className="deskZoom">
          <button aria-label="Zoom out" onClick={() => zoomBy(0.8)} type="button">−</button>
          <input aria-label="Zoom" max={MAX_ZOOM} min={MIN_ZOOM} onChange={(event) => setZoom(Number(event.target.value))} type="range" value={zoom} />
          <button aria-label="Zoom in" onClick={() => zoomBy(1.25)} type="button">+</button>
          <output>{zoom}%</output>
        </span>
      </footer>

      {showShortcuts && <div className="deskDialogBackdrop" onClick={() => setShowShortcuts(false)}>
        <section aria-label="Keyboard shortcuts" aria-modal="true" className="deskDialog productionCheck shortcuts" onClick={(event) => event.stopPropagation()} role="dialog">
          <h2>Keyboard shortcuts</h2>
          <ul>
            <li><kbd>V</kbd> select · <kbd>P</kbd> pen · <kbd>Enter</kbd> finish line · <kbd>Esc</kbd> cancel</li>
            <li><kbd>Arrows</kbd> nudge ⅛ in (<kbd>Shift</kbd> 1 in)</li>
            <li><kbd>Ctrl Z</kbd> undo · <kbd>Ctrl Shift Z</kbd> redo · <kbd>Ctrl S</kbd> save</li>
            <li><kbd>Ctrl D</kbd> duplicate · <kbd>Del</kbd> delete · <kbd>Ctrl A</kbd> select all</li>
            <li><kbd>Ctrl +</kbd> / <kbd>Ctrl −</kbd> zoom · <kbd>Ctrl 0</kbd> fit</li>
            <li><kbd>[</kbd> <kbd>]</kbd> back / forward (<kbd>Shift</kbd> to back / front)</li>
            <li><kbd>Shift</kbd> drag: keep proportions, rotate in 15° steps · <kbd>Alt</kbd> drag: no snapping</li>
            <li><kbd>Shift</kbd> click: select several (for Weld) · double-click a path to edit its nodes</li>
          </ul>
          <button className="button secondary smallButton" onClick={() => setShowShortcuts(false)} type="button">Close</button>
        </section>
      </div>}
    </main>
  );
}
