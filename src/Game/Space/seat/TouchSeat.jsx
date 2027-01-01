/*! Open Historia — the controls of flying and walking, for a touch screen © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// On a phone: a stick at the lower left moves him (or turns the ship towards where he points), a pad or stick at the lower right looks or steers,
// and a few buttons do what the keys do. The button at the top minimises everything over the picture, and brings it back.
import React, { useCallback, useEffect, useRef, useState } from "react";
import "./touchSeat.css";

const clamp = (v) => Math.max(-1, Math.min(1, v)), STICK = 34, HELD = ["ahead", "back", "left", "right", "fast", "jump", "fire", "power", "boost", "aim"];

const Stick = ({ label, onMove, className = "" }) => {
  const from = useRef(null), [knob, setKnob] = useState({ x: 0, y: 0 });
  const put = (x, y) => { setKnob({ x, y }); onMove(x, y); };
  const down = (event) => { event.preventDefault(); event.stopPropagation(); event.currentTarget.setPointerCapture?.(event.pointerId); const box = event.currentTarget.getBoundingClientRect(); from.current = { id: event.pointerId, cx: box.left + box.width / 2, cy: box.top + box.height / 2, r: Math.max(1, box.width / 2) }; move(event); };
  const up = (event) => { if (from.current?.id !== event.pointerId) return; from.current = null; put(0, 0); };
  function move(event) { const it = from.current; if (!it || it.id !== event.pointerId) return; event.stopPropagation(); put(clamp((event.clientX - it.cx) / (it.r * 0.7)), clamp((event.clientY - it.cy) / (it.r * 0.7))); }
  return <div className={`oh-touch-stick ${className}`} role="application" aria-label={label} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}><i style={{ transform: `translate(${knob.x * STICK}px, ${knob.y * STICK}px)` }} /></div>;
};

const LookPad = ({ look }) => {
  const last = useRef(null);
  const down = (event) => { event.preventDefault(); event.stopPropagation(); event.currentTarget.setPointerCapture?.(event.pointerId); last.current = { id: event.pointerId, x: event.clientX, y: event.clientY }; };
  const move = (event) => { const it = last.current; if (!it || it.id !== event.pointerId) return; event.stopPropagation(); const dx = event.clientX - it.x, dy = event.clientY - it.y; if (dx || dy) { last.current = { id: it.id, x: event.clientX, y: event.clientY }; look(dx, dy); } };
  const up = (event) => { if (last.current?.id === event.pointerId) last.current = null; };
  return <div className="oh-touch-look" role="application" aria-label="Look" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}><span>Look</span></div>;
};

const Hold = ({ holds, what, className = "", children }) => {
  const stop = (event) => { event.preventDefault(); event.stopPropagation(); holds(what, false); delete event.currentTarget.dataset.on; };
  return <button type="button" className={className} onPointerDown={(event) => { event.preventDefault(); event.stopPropagation(); event.currentTarget.setPointerCapture?.(event.pointerId); event.currentTarget.dataset.on = ""; holds(what, true); }} onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop}>{children}</button>;
};
const Tap = ({ onTap, className = "", children }) => <button type="button" className={className} onPointerDown={(event) => { event.preventDefault(); event.stopPropagation(); onTap(); }}>{children}</button>;

export default function TouchSeat({ holds, steer = null, look = null, fireKey = "", boost = false, fast = false, jumpKey = "", hyperdrive = null, use = null, cutter = null, simple = false, onSimple = null }) {
  const keep = useRef(holds), steerNow = useRef(steer); keep.current = holds; steerNow.current = steer;
  const setHold = useCallback((what, on) => { keep.current(what, on); }, []);
  useEffect(() => () => { for (const what of HELD) keep.current(what, false); }, []);
  const move = useCallback((x, y) => { setHold("ahead", y < -0.35); setHold("back", y > 0.35); setHold("left", x < -0.35); setHold("right", x > 0.35); }, [setHold]);
  const toSteer = useCallback((x, y) => { steerNow.current?.(x, -y); }, []);
  const toLook = useCallback((dx, dy) => { look?.(dx, dy); }, [look]);
  return <div className="oh-touch" data-simple={simple ? "" : undefined}>
    {onSimple && (simple ? <button type="button" className="oh-touch-min" onPointerDown={(event) => { event.preventDefault(); event.stopPropagation(); onSimple(false); }}>Controls</button> : <button type="button" className="oh-touch-min" onPointerDown={(event) => { event.preventDefault(); event.stopPropagation(); onSimple(true); }}>Minimise</button>)}
    {!simple && <>
      <Stick label="Move" onMove={move} />
      {steer ? <Stick label="Steer" onMove={toSteer} className="oh-touch-steer" /> : <LookPad look={toLook} />}
      <div className="oh-touch-buttons">
        {use && <Tap onTap={use.onTap}>{use.label}</Tap>}
        {cutter && <Tap onTap={cutter}>{cutter.label || "Cutter"}</Tap>}
        {fast && <Hold holds={setHold} what="fast">Run</Hold>}
        {jumpKey && <Hold holds={setHold} what={jumpKey}>Jump</Hold>}
        {hyperdrive && <Tap onTap={hyperdrive}>Hyperdrive</Tap>}
        {boost && <Hold holds={setHold} what="boost">Faster</Hold>}
        {fireKey && <Hold holds={setHold} what={fireKey} className="oh-touch-fire">Fire</Hold>}
      </div>
    </>}
  </div>;
}
