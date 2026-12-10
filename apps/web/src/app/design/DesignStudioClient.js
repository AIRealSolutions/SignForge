"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { DEFAULT_FONT, FONTS, loadFonts, normalizeFont } from "../../lib/fonts";
import { buildProductionJob, VIRTUAL_CUTTER_HANDOFF_KEY } from "../../lib/productionJob";
import {
  BIG_NUDGE_INCHES,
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
  rulerTicks,
  scaleFontSize,
  undo,
} from "../../lib/studio";

const PRODUCT_SIZES = {
  "18x24": { label: "18 × 24 Yard Sign", width: 24, height: 18 },
  "6x24": { label: "6 × 24 Rider", width: 24, height: 6 },
  "24x36": { label: "24 × 36 Business Sign", width: 36, height: 24 },
};

const DRAFT_KEY = "signforge-design-draft";
const AUTOSAVE_KEY = "signforge-design-autosave";
const ZOOMS = [50, 75, 100, 150, 200];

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

export default function DesignStudioClient() {
  const [history, setHistory] = useState(() => createHistory(initialObjects));
  const objects = history.present;
  const [selectedId, setSelectedId] = useState("headline");
  const [productKey, setProductKey] = useState("18x24");
  const [substrate, setSubstrate] = useState(SUBSTRATES[0].value);
  const [zoom, setZoom] = useState(100);
  const [mirrored, setMirrored] = useState(false);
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
  const [customerName, setCustomerName] = useState("");
  const [customerApproved, setCustomerApproved] = useState(false);
  const [approvedBy, setApprovedBy] = useState("");
  const [exporting, setExporting] = useState(false);
  const svgRef = useRef(null);
  const textRefs = useRef(new Map());
  const interaction = useRef(null);
  const lastEdit = useRef({ key: null, at: 0 });
  const restored = useRef(false);
  const keyHandler = useRef(null);

  const product = PRODUCT_SIZES[productKey];
  const W = product.width * UNITS_PER_INCH;
  const H = product.height * UNITS_PER_INCH;
  const R = Math.max(W, H) * 0.035; // ruler thickness in units
  const k = 1 / pxPerUnit; // units per screen pixel
  const selected = objects.find((object) => object.id === selectedId) || null;
  const selectedBox = selected ? boxUnits(selected, product, measured[selected.id]) : null;

  const usedColors = [...new Set(objects.filter((object) => object.visible).map((object) => object.color))]
    .map((value) => VINYL_COLORS.find((color) => color.value === value) || { name: value, value });
  const activeCutColor = usedColors.some((color) => color.value === cutColor) ? cutColor : usedColors[0]?.value || "";
  const usage = colorUsage(objects, product, measured);
  const weedMargin = weedBorder ? 0.5 : 0;

  // ---- state changes -------------------------------------------------------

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
    if (!selected) return;
    setObjects((current) => current.filter((object) => object.id !== selected.id));
    setSelectedId(null);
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
    event.preventDefault();
    event.stopPropagation();
    setSelectedId(object.id);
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
    };
    svgRef.current?.setPointerCapture?.(event.pointerId);
  }

  function onPointerMove(event) {
    const point = svgPoint(event);
    if (!point) return;
    setCursor(point.x >= 0 && point.y >= 0 && point.x <= W && point.y <= H ? point : null);
    const active = interaction.current;
    if (!active) return;
    const object = objects.find((item) => item.id === active.id);
    if (!object) return;

    let patch;
    if (active.mode === "move") {
      const result = movePatch(product, { x: point.x - active.offset.x, y: point.y - active.offset.y }, { snap: snap && !event.altKey });
      patch = result.patch;
      setGuides(result.guides);
    } else if (active.mode === "resize") {
      patch = object.type === "text"
        ? { fontSize: scaleFontSize(active.startFontSize, active.startDistance, Math.hypot(point.x - active.center.x, point.y - active.center.y)) }
        : resizeShapePatch(object, product, point, { keepAspect: event.shiftKey });
    } else {
      patch = { rotation: rotationFromPointer(active.center, point, { snapDegrees: event.shiftKey ? 15 : 0 }) };
    }

    const first = !active.moved;
    active.moved = true;
    setHistory((current) => {
      const base = first ? checkpoint(current) : current;
      return replacePresent(base, base.present.map((item) => item.id === active.id ? { ...item, ...patch } : item));
    });
  }

  function endInteraction() {
    interaction.current = null;
    lastEdit.current = { key: null, at: 0 };
    setGuides({ vertical: false, horizontal: false });
  }

  // ---- effects --------------------------------------------------------------

  // Restore the last session once, then autosave every change.
  useEffect(() => {
    if (!restored.current) {
      restored.current = true;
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

  // Keyboard shortcuts. The handler is refreshed every render so it sees current state.
  keyHandler.current = (event) => {
    if (isTyping(event.target)) return;
    const mod = event.ctrlKey || event.metaKey;
    const step = event.shiftKey ? BIG_NUDGE_INCHES : NUDGE_INCHES;
    const key = event.key.toLowerCase();
    if (mod && key === "z") { event.preventDefault(); if (event.shiftKey) doRedo(); else doUndo(); }
    else if (mod && key === "y") { event.preventDefault(); doRedo(); }
    else if (mod && key === "d") { event.preventDefault(); duplicateSelected(); }
    else if (event.key === "Delete" || event.key === "Backspace") { if (selected) { event.preventDefault(); deleteSelected(); } }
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
    window.setTimeout(() => setStatus("Ready"), 2200);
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
        approvedBy: customerApproved ? approvedBy : "",
        copies,
        mirror: mirrored,
        weedBorder,
        rollWidthInches: rollWidth,
      });
      const json = JSON.stringify(job, null, 2);
      if (destination === "cutter") {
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
      setStatus(`${job.jobId} exported (${job.approval.status === "approved" ? "approved" : "awaiting approval"})`);
    } catch (error) {
      setStatus(`Export failed: ${error.message}`);
    } finally {
      setExporting(false);
    }
  }

  // ---- rendering --------------------------------------------------------------

  function renderObject(object) {
    if (!object.visible) return null;
    const box = boxUnits(object, product, measured[object.id]);
    const transform = object.rotation ? `rotate(${object.rotation} ${box.cx} ${box.cy})` : undefined;
    const onPointerDown = (event) => startInteraction(event, object, "move");
    const cursorStyle = { cursor: object.locked ? "default" : "move" };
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

  function renderSelection() {
    if (!selected?.visible || !selectedBox) return null;
    const { cx, cy, w, h } = selectedBox;
    const pad = 4 * k;
    const left = cx - w / 2 - pad;
    const top = cy - h / 2 - pad;
    const right = cx + w / 2 + pad;
    const bottom = cy + h / 2 + pad;
    const size = 10 * k;
    const transform = selected.rotation ? `rotate(${selected.rotation} ${cx} ${cy})` : undefined;
    const corners = [[left, top], [right, top], [right, bottom], [left, bottom]];
    return (
      <g transform={transform} className="selectionOverlay">
        <rect x={left} y={top} width={right - left} height={bottom - top} fill="none" stroke="#60a5fa" strokeWidth={1.5} strokeDasharray={selected.locked ? "6 4" : undefined} vectorEffect="non-scaling-stroke" pointerEvents="none" />
        {!selected.locked && <>
          {corners.map(([x, y], index) => (
            <rect key={index} x={x - size / 2} y={y - size / 2} width={size} height={size} fill="#2563eb" stroke="#fff" strokeWidth={1.5} vectorEffect="non-scaling-stroke" style={{ cursor: index % 2 ? "nesw-resize" : "nwse-resize" }} onPointerDown={(event) => startInteraction(event, selected, "resize")} data-handle="resize" />
          ))}
          <line x1={cx} y1={top} x2={cx} y2={top - 22 * k} stroke="#60a5fa" strokeWidth={1.5} vectorEffect="non-scaling-stroke" pointerEvents="none" />
          <circle cx={cx} cy={top - 22 * k} r={6 * k} fill="#fff" stroke="#2563eb" strokeWidth={2} vectorEffect="non-scaling-stroke" style={{ cursor: "grab" }} onPointerDown={(event) => startInteraction(event, selected, "rotate")} data-handle="rotate" />
        </>}
      </g>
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

  return (
    <main className="studioPage">
      <section className="studioTopbar">
        <div>
          <p className="eyebrow">Sign layout</p>
          <h1 className="studioTitle">Design Studio</h1>
          <p className="studioStatus" role="status">{status}</p>
        </div>
        <div className="studioActions">
          <button className="button secondary" onClick={startOver} type="button">Start over</button>
          <button className="button secondary" onClick={loadDraft} type="button">Load draft</button>
          <button className="button secondary" onClick={saveDraft} type="button">Save draft</button>
          <button className="button primary" onClick={exportSvg} type="button">Export SVG</button>
        </div>
      </section>

      <section className="studioShell phaseOneStudio">
        <aside className="toolRail" aria-label="Design tools">
          <button className="toolButton" onClick={addText} type="button"><span>T</span>Text</button>
          <button className="toolButton" onClick={() => addShape("rectangle")} type="button"><span>▭</span>Rectangle</button>
          <button className="toolButton" onClick={() => addShape("arrow")} type="button"><span>➜</span>Arrow</button>
          <button className="toolButton" disabled={!selected} onClick={duplicateSelected} title="Ctrl+D" type="button"><span>⧉</span>Duplicate</button>
          <button className="toolButton dangerTool" disabled={!selected} onClick={deleteSelected} title="Delete" type="button"><span>×</span>Delete</button>
          <button className="toolButton" disabled={!history.past.length} onClick={doUndo} title="Ctrl+Z" type="button"><span>↶</span>Undo</button>
          <button className="toolButton" disabled={!history.future.length} onClick={doRedo} title="Ctrl+Shift+Z" type="button"><span>↷</span>Redo</button>
        </aside>

        <section className="workspacePanel">
          <div className="workspaceToolbar">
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
              <label>Zoom
                <select value={zoom} onChange={(event) => setZoom(Number(event.target.value))}>
                  {ZOOMS.map((value) => <option key={value} value={value}>{value}%</option>)}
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

          <div className="canvasStage svgStage">
            <svg
              ref={svgRef}
              className="studioSvg"
              viewBox={`${-R} ${-R} ${W + R} ${H + R}`}
              style={{ width: `${zoom}%` }}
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
              </g>
            </svg>
          </div>

          <div className="canvasFooter">
            <span>{product.width} × {product.height} in (W × H)</span>
            <span>Objects: {objects.length}</span>
            <span>{cursor ? `Cursor ${toInches(cursor.x).toFixed(2)}, ${toInches(cursor.y).toFixed(2)} in` : "Cursor —"}</span>
            {mirrored && <span className="warnText">Mirrored</span>}
          </div>
        </section>

        <aside className="propertiesPanel">
          <section>
            <div className="panelHeading small"><div><p className="eyebrow">Selected object</p><h2>{selected?.name || "Nothing selected"}</h2></div></div>
            {selected ? <div className="propertyForm">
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
                ? <p className="formNote">Size on the sign: {selectedBox ? `${toInches(selectedBox.w).toFixed(2)} × ${toInches(selectedBox.h).toFixed(2)} in` : "measuring…"} (letter box). Drag a corner to scale.</p>
                : <div className="twoFieldGrid">
                  <NumberField label="Width (in)" min={0.25} max={product.width * 2} value={(selected.width / 100) * product.width} onChange={(value) => updateObject(selected.id, { width: fmt((value / product.width) * 100, 3) }, "width")} />
                  <NumberField label="Height (in)" min={0.25} max={product.height * 2} value={(selected.height / 100) * product.height} onChange={(value) => updateObject(selected.id, { height: fmt((value / product.height) * 100, 3) }, "height")} />
                </div>}
              <NumberField label="Rotation (°)" min={-180} max={180} step={1} value={selected.rotation || 0} onChange={(value) => updateObject(selected.id, { rotation: value }, "rotation")} />
              <label className="fieldLabel">Vinyl color
                <div className="swatchRow" role="radiogroup" aria-label="Vinyl color">
                  {VINYL_COLORS.map((color) => (
                    <button aria-checked={selected.color === color.value} aria-label={color.name} className={`swatch ${selected.color === color.value ? "swatchActive" : ""}`} key={color.value} onClick={() => updateObject(selected.id, { color: color.value })} role="radio" style={{ background: color.value }} title={color.name} type="button" />
                  ))}
                </div>
              </label>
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
            </div> : <p className="formNote">Click an object on the sign, or a layer below, to edit it.</p>}
          </section>

          <section className="layersSection">
            <div className="panelHeading small"><div><p className="eyebrow">Artwork</p><h2>Layers</h2></div></div>
            <div className="layerList">
              {[...objects].reverse().map((object) => (
                <div className={`layerItem layerButton ${selectedId === object.id ? "selectedLayer" : ""}`} key={object.id}>
                  <button aria-label={object.visible ? `Hide ${object.name}` : `Show ${object.name}`} className="iconButton" onClick={() => updateObject(object.id, { visible: !object.visible })} type="button">{object.visible ? "◉" : "○"}</button>
                  <button className="layerName" onClick={() => setSelectedId(object.id)} type="button">
                    <i className="layerSwatch" style={{ background: object.color }} />
                    <span><strong>{object.name}</strong><small>{object.type === "text" ? "text" : object.shape}</small></span>
                  </button>
                  <button aria-label={object.locked ? `Unlock ${object.name}` : `Lock ${object.name}`} className="iconButton" onClick={() => updateObject(object.id, { locked: !object.locked })} title={object.locked ? "Locked" : "Unlocked"} type="button">{object.locked ? "🔒" : "🔓"}</button>
                </div>
              ))}
            </div>
          </section>

          <section className="vinylUsage">
            <div className="panelHeading small"><div><p className="eyebrow">Material</p><h2>Vinyl by color</h2></div></div>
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
            <p className="formNote">Sizes are the outer box of each color, before the weed border.</p>
          </section>

          <section className="productionExport">
            <div className="panelHeading small"><div><p className="eyebrow">Vinyl cutting</p><h2>Production export</h2></div></div>
            {usedColors.length ? <div className="propertyForm">
              <label className="fieldLabel">Vinyl color to cut<select value={activeCutColor} onChange={(event) => setCutColor(event.target.value)}>{usedColors.map((color) => <option key={color.value} value={color.value}>{color.name}</option>)}</select></label>
              <div className="twoFieldGrid">
                <label className="fieldLabel">Copies<input min="1" max="100" type="number" value={copies} onChange={(event) => setCopies(clamp(Number(event.target.value) || 1, 1, 100))} /></label>
                <label className="fieldLabel">Roll width<select value={rollWidth} onChange={(event) => setRollWidth(Number(event.target.value))}><option value="12">12 in</option><option value="15">15 in</option><option value="24">24 in</option></select></label>
              </div>
              <label className="checkField"><input checked={weedBorder} onChange={(event) => setWeedBorder(event.target.checked)} type="checkbox" /> Weed border (¼ in)</label>
              <label className="fieldLabel">Customer<input placeholder="Customer or business name" value={customerName} onChange={(event) => setCustomerName(event.target.value)} /></label>
              <label className="checkField"><input checked={customerApproved} onChange={(event) => setCustomerApproved(event.target.checked)} type="checkbox" /> Customer approved this artwork</label>
              {customerApproved && <label className="fieldLabel">Approved by<input placeholder="Name of the person who approved" value={approvedBy} onChange={(event) => setApprovedBy(event.target.value)} /></label>}
              <p className="formNote">Text is converted to outlines. Each job cuts one vinyl color. {mirrored ? "Mirror is on, so the cut will be mirrored. " : ""}Unapproved jobs can be previewed but the engine will not run them.</p>
              <div className="exportButtons">
                <button className="button secondary" disabled={exporting} onClick={() => exportProductionJob("download")} type="button">Download job</button>
                <button className="button primary" disabled={exporting} onClick={() => exportProductionJob("cutter")} type="button">Send to Virtual Cutter</button>
              </div>
            </div> : <p className="formNote">Make at least one object visible to export a cut job.</p>}
          </section>

          <section className="productionCheck shortcuts">
            <p className="eyebrow">Shortcuts</p>
            <ul>
              <li><kbd>Arrows</kbd> nudge ⅛ in (<kbd>Shift</kbd> 1 in)</li>
              <li><kbd>Ctrl Z</kbd> undo · <kbd>Ctrl Shift Z</kbd> redo</li>
              <li><kbd>Ctrl D</kbd> duplicate · <kbd>Del</kbd> delete</li>
              <li><kbd>[</kbd> <kbd>]</kbd> back / forward</li>
              <li><kbd>Shift</kbd> drag: keep shape proportions, rotate in 15° steps</li>
              <li><kbd>Alt</kbd> drag: move without snapping</li>
            </ul>
          </section>
        </aside>
      </section>
    </main>
  );
}
