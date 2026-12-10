"use client";

import { useEffect, useRef, useState } from "react";

// Simple line icons drawn for SignForge (24 x 24, stroked with the text color).
const ICONS = {
  select: ["M6 3l12 9-5.5 1.2L10 19z"],
  pen: ["M12 3l6 9-6 9-6-9z", "M12 12v-9", "M10.5 12a1.5 1.5 0 103 0 1.5 1.5 0 00-3 0"],
  text: ["M5 7V4h14v3", "M12 4v16", "M9 20h6"],
  rectangle: ["M4 6h16v12H4z"],
  arrow: ["M3 12h15", "M13 6l6 6-6 6"],
  duplicate: ["M8 8h12v12H8z", "M4 16V4h12"],
  trash: ["M4 7h16", "M9 7V4h6v3", "M6 7l1 13h10l1-13"],
  undo: ["M9 14L4 9l5-5", "M4 9h10a6 6 0 010 12h-3"],
  redo: ["M15 14l5-5-5-5", "M20 9H10a6 6 0 000 12h3"],
  zoomIn: ["M10.5 4a6.5 6.5 0 100 13 6.5 6.5 0 000-13z", "M15.5 15.5L21 21", "M10.5 7.5v6", "M7.5 10.5h6"],
  zoomOut: ["M10.5 4a6.5 6.5 0 100 13 6.5 6.5 0 000-13z", "M15.5 15.5L21 21", "M7.5 10.5h6"],
  fit: ["M4 9V4h5", "M20 9V4h-5", "M4 15v5h5", "M20 15v5h-5"],
  newFile: ["M6 3h8l4 4v14H6z", "M14 3v4h4", "M12 11v6", "M9 14h6"],
  open: ["M3 7h7l2 2h9v10H3z"],
  save: ["M5 4h11l3 3v13H5z", "M8 4v5h7V4", "M8 20v-6h8v6"],
  import: ["M12 3v11", "M8 10l4 4 4-4", "M4 15v5h16v-5"],
  export: ["M12 14V3", "M8 7l4-4 4 4", "M4 15v5h16v-5"],
  weld: ["M9 6a6 6 0 100 12 6 6 0 000-12z", "M15 6a6 6 0 100 12 6 6 0 000-12z"],
  contour: ["M8 8h8v8H8z", "M4 7a3 3 0 013-3h10a3 3 0 013 3v10a3 3 0 01-3 3H7a3 3 0 01-3-3z"],
  trace: ["M4 5h16v14H4z", "M4 16l5-5 4 4 3-3 4 4", "M15 9h.01"],
  bleed: ["M7 7h10v10H7z", "M3 3h4", "M3 3v4", "M21 3h-4", "M21 3v4", "M3 21h4", "M3 21v-4", "M21 21h-4", "M21 21v-4"],
  nesting: ["M4 4h7v7H4z", "M13 4h7v4h-7z", "M13 10h7v10h-7z", "M4 13h7v7H4z"],
  check: ["M12 3a9 9 0 100 18 9 9 0 000-18z", "M8 12l3 3 5-6"],
  cutter: ["M3 8h18v8H3z", "M7 16v4", "M17 16v4", "M10 12h4"],
  play: ["M7 4l13 8-13 8z"],
  plus: ["M12 5v14", "M5 12h14"],
  eye: ["M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z", "M12 9a3 3 0 100 6 3 3 0 000-6z"],
  eyeOff: ["M3 3l18 18", "M10.6 6.1A10 10 0 0112 6c6 0 10 6 10 6a17 17 0 01-3.2 3.8", "M6.6 6.6A17 17 0 002 12s4 6 10 6a9.6 9.6 0 004.2-1"],
  lock: ["M6 11h12v9H6z", "M8 11V8a4 4 0 018 0v3"],
  unlock: ["M6 11h12v9H6z", "M8 11V8a4 4 0 017.7-1.5"],
};

export function Icon({ name, size = 18 }) {
  return (
    <svg aria-hidden="true" className="deskIcon" fill="none" height={size} stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.7} viewBox="0 0 24 24" width={size}>
      {(ICONS[name] || []).map((d) => <path d={d} key={d} />)}
    </svg>
  );
}

/**
 * Desktop-style menu bar. `menus` is [{ label, items: [{ label, shortcut, onSelect,
 * disabled, checked, href } | { separator: true }] }].
 */
export function MenuBar({ menus }) {
  const [open, setOpen] = useState(null);
  const ref = useRef(null);

  useEffect(() => {
    if (open === null) return undefined;
    const onDown = (event) => { if (!ref.current?.contains(event.target)) setOpen(null); };
    const onKey = (event) => { if (event.key === "Escape") setOpen(null); };
    document.addEventListener("pointerdown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <nav aria-label="Design Studio menus" className="deskMenus" ref={ref}>
      {menus.map((menu, index) => (
        <div className="deskMenu" key={menu.label}>
          <button
            aria-expanded={open === index}
            aria-haspopup="menu"
            className={open === index ? "open" : ""}
            onClick={() => setOpen(open === index ? null : index)}
            onPointerEnter={() => { if (open !== null) setOpen(index); }}
            type="button"
          >{menu.label}</button>
          {open === index && <div className="deskMenuList" role="menu">
            {menu.items.map((item, i) => item.separator
              ? <hr key={`s${i}`} />
              : item.href
                ? <a className="deskMenuItem" href={item.href} key={item.label} role="menuitem"><span>{item.label}</span></a>
                : <button
                  aria-checked={item.checked === undefined ? undefined : item.checked}
                  className="deskMenuItem"
                  disabled={item.disabled}
                  key={item.label}
                  onClick={() => { setOpen(null); item.onSelect?.(); }}
                  role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
                  title={item.title}
                  type="button"
                >
                  <span className="deskMenuCheck">{item.checked ? "✓" : ""}</span>
                  <span>{item.label}</span>
                  {item.shortcut && <kbd>{item.shortcut}</kbd>}
                </button>)}
          </div>}
        </div>
      ))}
    </nav>
  );
}

/** A panel with tabs along its top, as in the right-hand dock. */
export function TabbedPanel({ tabs, active, onChange, label, children }) {
  return (
    <section className="deskPanel" aria-label={label}>
      <div className="deskTabs" role="tablist">
        {tabs.map(([key, title]) => (
          <button aria-selected={active === key} className={active === key ? "active" : ""} key={key} onClick={() => onChange(key)} role="tab" type="button">{title}</button>
        ))}
      </div>
      <div className="deskPanelBody" role="tabpanel">{children}</div>
    </section>
  );
}
