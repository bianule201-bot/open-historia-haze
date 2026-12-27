/*! Open Historia — the War overview panel: the live picture of a war in progress © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Opened from the War button in the bottom dock. It reads the world the map
// shows (runtime/warOverview.js): each side's armies, men, losses, battles,
// occupied provinces and war weariness, the sieges under way and the recent
// battles. A click on an army opens its card and moves the map to it; a click
// on a battle opens its report. At peace it says so.
import React, { useEffect, useMemo, useState } from "react";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { useIsMobile } from "../../runtime/useIsMobile.js";
import { APP_HEIGHT, SAFE_BOTTOM, SAFE_LEFT, SAFE_RIGHT, SAFE_TOP } from "../../runtime/mobileUi.js";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import { warOverviewsFor } from "../../runtime/warOverview.js";
import { homeWaterFor } from "../../runtime/naval/armyBlockade.js";
import { enemiesOf, fleetsOf } from "../../runtime/naval/fleetOps.js";
import { sendFleetOp } from "../../runtime/warRoomWrites.js";
import { onArmySelected, openArmyBattle } from "../Selection/Armies.jsx";

const INK = "#f4f4f5";
const INK_SOFT = "rgba(244,244,245,0.68)";
const INK_FAINT = "rgba(244,244,245,0.48)";
const LINE = "rgba(255,255,255,0.09)";
const SIDE_COLOURS = ["#fcd34d", "#f87171"];

const num = (value) => Math.max(0, Math.round(Number(value) || 0)).toLocaleString("en-US");
const clean = (value) => String(value ?? "").replace(/\s+/g, " ").trim();
const dateText = (raw) => {
  const value = clean(raw);
  if (!value) return "";
  return formatGameDateReadable(value) || value;
};

const STATUS_LABEL = Object.freeze({
  ready: "Ready",
  marching: "Marching",
  routed: "Routed",
  resting: "Resting",
});
const statusLabel = (value) => STATUS_LABEL[String(value || "").toLowerCase()] || clean(value) || "Ready";

const POSTURE_LABEL = Object.freeze({
  patrol: "Patrolling",
  blockade: "On blockade",
  holding: "Holding",
  withdrawing: "Withdrawing",
  transit: "Escorting",
});
const postureLabel = (value) => POSTURE_LABEL[String(value || "").toLowerCase()] || clean(value) || "Ready";

const StatRow = ({ label, a, b }) => (
  <div style={{ alignItems: "baseline", borderTop: `1px solid ${LINE}`, display: "grid", gap: "0.4rem", gridTemplateColumns: "1fr minmax(4rem, auto) 1fr", padding: "0.28rem 0" }}>
    <span data-no-translate style={{ color: INK, fontVariantNumeric: "tabular-nums", fontSize: "0.74rem", fontWeight: 700, textAlign: "left" }}>{a}</span>
    <span style={{ color: INK_FAINT, fontSize: "0.62rem", fontWeight: 700, letterSpacing: "0.04em", textAlign: "center", textTransform: "uppercase" }}>{label}</span>
    <span data-no-translate style={{ color: INK, fontVariantNumeric: "tabular-nums", fontSize: "0.74rem", fontWeight: 700, textAlign: "right" }}>{b}</span>
  </div>
);

const Section = ({ title, count = 0, children }) => (
  <section style={{ marginTop: "0.85rem" }}>
    <div style={{ alignItems: "baseline", display: "flex", gap: "0.4rem", marginBottom: "0.3rem" }}>
      <h3 style={{ color: INK, fontFamily: "inherit", fontSize: "0.66rem", fontWeight: 800, letterSpacing: "0.08em", margin: 0, textTransform: "uppercase" }}>{title}</h3>
      {count > 0 ? <span data-no-translate style={{ color: INK_FAINT, fontSize: "0.64rem", fontVariantNumeric: "tabular-nums" }}>{count}</span> : null}
    </div>
    {children}
  </section>
);

const Empty = ({ children }) => (
  <div style={{ color: INK_FAINT, fontSize: "0.7rem", padding: "0.2rem 0" }}>{children}</div>
);

const SideHeading = ({ row }) => (
  <div style={{ alignItems: "center", display: "flex", gap: "0.4rem", minWidth: 0 }}>
    <span aria-hidden="true" style={{ background: SIDE_COLOURS[row.side] || "#94a3b8", borderRadius: "2px", flexShrink: 0, height: "0.85rem", width: "3px" }} />
    <span data-no-translate style={{ color: INK, fontSize: "0.74rem", fontWeight: 800, lineHeight: 1.25, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
      {row.countries.join(", ")}
    </span>
  </div>
);

export const WarOverviewPanel = ({ mapRef = null, open = false, onToggle = null, country = "", onOpenForces = null }) => {
  const isMobile = useIsMobile();
  const world = useRuntimeState("world");
  const date = useRuntimeState("game", (game) => String(game?.gameDate || game?.startDate || ""));
  const views = useMemo(() => warOverviewsFor(world, country, { date }), [world, country, date]);
  const [pickedId, setPickedId] = useState("");
  const [collapsed, setCollapsed] = useState(false);
  const [places, setPlaces] = useState([]);
  const [grid, setGrid] = useState(null);
  const [orderNote, setOrderNote] = useState("");
  const [fleetTarget, setFleetTarget] = useState({});
  const view = views.find((entry) => entry.id === pickedId) ?? views[0] ?? null;

  // The land grid and the places name the enemy coast a blockading fleet sails to.
  useEffect(() => {
    if (!open) return undefined;
    let off = false;
    import("../../runtime/assets.js").then((module) => module.loadRegionCatalog()).then((rows) => { if (!off) setPlaces(Array.isArray(rows) ? rows : []); }).catch(() => {});
    import("../../runtime/armyLand.js").then((module) => module.loadLandGrid()).then((value) => { if (!off) setGrid(value || null); }).catch(() => {});
    return () => { off = true; };
  }, [open]);

  const enemyNames = useMemo(() => enemiesOf(world, country), [world, country]);
  const fleets = useMemo(() => fleetsOf(world, country), [world, country]);
  const canBlockade = Boolean(grid && places.length);

  const runFleetOp = async (op, enemy = "", note = "Order sent.") => {
    const ownership = world?.regionOwnershipOverrides && typeof world.regionOwnershipOverrides === "object" ? world.regionOwnershipOverrides : {};
    const chart = {
      coastOff: (name) => {
        const point = homeWaterFor(name || enemy, { places, ownership, grid });
        return point ? [point.lng, point.lat] : null;
      },
    };
    try {
      await sendFleetOp(op, { readChart: async () => chart });
      setOrderNote(note);
    } catch (error) {
      setOrderNote(clean(error?.message) || "The order was refused.");
    }
  };

  const selectArmy = (army) => {
    onArmySelected({ id: army.id, lng: army.lng, lat: army.lat });
    const map = mapRef?.current;
    if (map && Number.isFinite(army.lng) && Number.isFinite(army.lat)) {
      try {
        const zoom = Number(map.getZoom?.() ?? 4);
        map.flyTo({ center: [army.lng, army.lat], duration: 800, zoom: Math.max(zoom, 5) });
      } catch {
        // The map may not be ready: the card still opens.
      }
    }
  };

  if (!open) return null;

  const panelStyle = isMobile
    ? {
      background: "rgba(11, 11, 13, 0.98)",
      border: "1px solid rgba(255,255,255,0.1)",
      borderRadius: "16px",
      bottom: `calc(0.5rem + ${SAFE_BOTTOM})`,
      boxShadow: "0 12px 40px rgba(0,0,0,0.55)",
      boxSizing: "border-box",
      color: INK,
      display: "flex",
      flexDirection: "column",
      fontFamily: "sans-serif",
      left: `calc(0.5rem + ${SAFE_LEFT})`,
      overflow: "hidden",
      position: "fixed",
      right: `calc(0.5rem + ${SAFE_RIGHT})`,
      top: `calc(4.5rem + ${SAFE_TOP})`,
      zIndex: 9998,
    }
    : {
      background: "rgba(11, 11, 13, 0.97)",
      border: "1px solid rgba(255,255,255,0.1)",
      borderRadius: "16px",
      bottom: `calc(4.75rem + ${SAFE_BOTTOM})`,
      boxShadow: "-4px 0 24px rgba(0,0,0,0.4), inset 0 1px 0 rgba(255,255,255,0.06)",
      boxSizing: "border-box",
      color: INK,
      display: "flex",
      flexDirection: "column",
      fontFamily: "sans-serif",
      left: `calc(0.5rem + ${SAFE_LEFT})`,
      maxHeight: `calc(${APP_HEIGHT} - 9rem)`,
      minHeight: collapsed ? "0" : "16rem",
      overflow: "hidden",
      position: "fixed",
      width: "23rem",
      zIndex: 9998,
    };

  const pair = view ? view.rows : null;
  // The player's side is always on the left and listed first.
  const sideOrder = view?.playerSide === 1 ? [1, 0] : [0, 1];
  const firstRow = pair ? pair[sideOrder[0]] : null;
  const secondRow = pair ? pair[sideOrder[1]] : null;

  return (
    <div role="dialog" aria-label="War overview" data-oh-war-overview="" style={panelStyle}>
      <div style={{ alignItems: "center", borderBottom: `1px solid ${LINE}`, display: "flex", flexShrink: 0, gap: "0.5rem", padding: "0.7rem 0.85rem 0.6rem" }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ color: INK, fontSize: "0.98rem", fontWeight: 800, letterSpacing: "0.02em", lineHeight: 1.15 }}>War</div>
          <div style={{ color: INK_FAINT, fontSize: "0.64rem", marginTop: "0.12rem" }}>{view ? "The war as it stands" : "The war overview"}</div>
        </div>
        {!isMobile ? (
          <button
            type="button"
            className="oh-tap"
            onClick={() => setCollapsed((value) => !value)}
            aria-label={collapsed ? "Expand war overview" : "Collapse war overview"}
            style={{ background: "none", border: `1px solid ${LINE}`, borderRadius: "8px", color: INK_SOFT, cursor: "pointer", fontSize: "0.7rem", fontWeight: 700, height: "1.9rem", padding: "0 0.55rem" }}
          >
            {collapsed ? "Expand" : "Collapse"}
          </button>
        ) : null}
        <button
          type="button"
          className="oh-tap"
          onClick={() => onToggle?.()}
          aria-label="Close war overview"
          style={{ alignItems: "center", background: "none", border: `1px solid ${LINE}`, borderRadius: "999px", color: INK_SOFT, cursor: "pointer", display: "inline-flex", fontSize: "0.82rem", height: "1.9rem", justifyContent: "center", padding: 0, width: "1.9rem" }}
        >
          ✕
        </button>
      </div>

      {!collapsed && (
        <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: isMobile ? "0.75rem 0.85rem 4.75rem" : "0.75rem 0.85rem 0.9rem" }}>
          {typeof onOpenForces === "function" ? (
            <button
              type="button"
              className="oh-tap-row"
              onClick={() => onOpenForces()}
              style={{ alignItems: "center", background: "rgba(192,57,43,0.26)", border: "1px solid rgba(255,255,255,0.14)", borderRadius: "10px", color: INK, cursor: "pointer", display: "flex", fontFamily: "inherit", gap: "0.5rem", marginBottom: "0.7rem", padding: "0.5rem 0.6rem", textAlign: "left", width: "100%" }}
            >
              <span aria-hidden="true" style={{ fontSize: "1rem", lineHeight: 1 }}>⚔</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <span style={{ display: "block", fontSize: "0.78rem", fontWeight: 800 }}>Forces and mobilisation</span>
                <span style={{ color: INK_SOFT, display: "block", fontSize: "0.64rem", lineHeight: 1.35, marginTop: "0.06rem" }}>Your army limit, the men you can raise, and a new army</span>
              </span>
              <span aria-hidden="true" style={{ color: INK_SOFT, flexShrink: 0, fontSize: "0.8rem" }}>›</span>
            </button>
          ) : null}
          {!view ? (
            <div style={{ color: INK_SOFT, fontSize: "0.78rem", lineHeight: 1.5 }}>
              <div style={{ color: INK, fontSize: "0.86rem", fontWeight: 700, marginBottom: "0.25rem" }}>Your country is at peace.</div>
              {views.length === 0 && Array.isArray(world?.wars) && world.wars.some((war) => String(war?.status || "active").toLowerCase() === "active")
                ? "Other countries are at war. This panel shows the wars your country fights."
                : "No war is being fought by your country. The panel fills with armies, sieges and battles when one starts."}
            </div>
          ) : (
            <>
              {views.length > 1 ? (
                <div style={{ marginBottom: "0.6rem" }}>
                  <select
                    aria-label="Choose a war"
                    className="oh-tap-row"
                    value={view.id}
                    onChange={(event) => setPickedId(event.target.value)}
                    style={{ background: "rgba(255,255,255,0.05)", border: `1px solid ${LINE}`, borderRadius: "8px", color: INK, fontSize: "0.74rem", padding: "0.38rem 0.45rem", width: "100%" }}
                  >
                    {views.map((entry) => (
                      <option key={entry.id} value={entry.id} style={{ color: "#000" }}>{entry.title}</option>
                    ))}
                  </select>
                </div>
              ) : null}

              <div data-no-translate style={{ color: INK, fontSize: "0.92rem", fontWeight: 800, lineHeight: 1.25 }}>{view.title}</div>
              <div style={{ color: INK_SOFT, fontSize: "0.68rem", lineHeight: 1.45, marginTop: "0.18rem" }}>
                {dateText(view.startedDate) ? <>Since <span data-no-translate>{dateText(view.startedDate)}</span> · </> : null}
                <span data-no-translate>{num(view.daysAtWar)}</span> {view.daysAtWar === 1 ? "day" : "days"} at war
              </div>
              <div style={{ display: "grid", gap: "0.2rem", gridTemplateColumns: "1fr 1fr", marginTop: "0.5rem" }}>
                {sideOrder.map((side) => {
                  const row = pair[side];
                  const mine = view.playerSide === side;
                  return (
                    <div key={row.side} style={{ background: "rgba(255,255,255,0.03)", border: `1px solid ${LINE}`, borderLeft: `3px solid ${SIDE_COLOURS[row.side]}`, borderRadius: "8px", minWidth: 0, padding: "0.4rem 0.5rem" }}>
                      <SideHeading row={row} />
                      <div style={{ color: mine ? SIDE_COLOURS[row.side] : INK_FAINT, fontSize: "0.58rem", fontWeight: 800, letterSpacing: "0.05em", marginTop: "0.15rem", textTransform: "uppercase" }}>{mine ? "Your side" : "Enemy"}</div>
                    </div>
                  );
                })}
              </div>

              <div style={{ background: "rgba(255,255,255,0.03)", border: `1px solid ${LINE}`, borderRadius: "10px", marginTop: "0.5rem", padding: "0.3rem 0.55rem 0.4rem" }}>
                <StatRow label="Armies" a={num(firstRow.armyCount)} b={num(secondRow.armyCount)} />
                <StatRow label="Men in the field" a={num(firstRow.men)} b={num(secondRow.men)} />
                <StatRow label="Losses" a={num(firstRow.losses)} b={num(secondRow.losses)} />
                <StatRow label="Battles won" a={num(firstRow.battlesWon)} b={num(secondRow.battlesWon)} />
                <StatRow label="Battles lost" a={num(firstRow.battlesLost)} b={num(secondRow.battlesLost)} />
                <StatRow label="Provinces held" a={num(view.occupations.filter((row) => row.side === sideOrder[0]).length)} b={num(view.occupations.filter((row) => row.side === sideOrder[1]).length)} />
                <StatRow label="Blockade" a={firstRow.blockadePressure > 0 ? `${num(firstRow.blockadePressure * 100)}%` : "—"} b={secondRow.blockadePressure > 0 ? `${num(secondRow.blockadePressure * 100)}%` : "—"} />
                <div style={{ borderTop: `1px solid ${LINE}`, marginTop: "0.2rem", paddingTop: "0.4rem" }}>
                  <div style={{ alignItems: "baseline", display: "flex", justifyContent: "space-between", marginBottom: "0.22rem" }}>
                    <span style={{ color: INK_FAINT, fontSize: "0.62rem", fontWeight: 700, letterSpacing: "0.04em", textTransform: "uppercase" }}>War weariness</span>
                  </div>
                  {[sideOrder[0], sideOrder[1]].map((side) => {
                    const row = pair[side];
                    return (
                    <div key={row.side} style={{ alignItems: "center", display: "flex", gap: "0.4rem", marginTop: "0.2rem" }}>
                      <span style={{ background: "rgba(255,255,255,0.08)", borderRadius: "2px", flex: 1, height: "5px", overflow: "hidden" }}>
                        <span style={{ background: SIDE_COLOURS[row.side], display: "block", height: "100%", width: `${Math.min(100, Math.max(0, row.weariness))}%` }} />
                      </span>
                      <span data-no-translate style={{ color: INK_SOFT, fontSize: "0.64rem", fontVariantNumeric: "tabular-nums", minWidth: "2.4rem", textAlign: "right" }}>{num(row.weariness)}%</span>
                    </div>
                    );
                  })}
                </div>
              </div>

              <Section title="Armies" count={view.armies[0].length + view.armies[1].length}>
                {[sideOrder[0], sideOrder[1]].map((side) => (
                  <div key={side} style={{ marginTop: side === 0 ? 0 : "0.5rem" }}>
                    <SideHeading row={pair[side]} />
                    {view.armies[side].length === 0 ? <Empty>No armies in the field.</Empty> : (
                      <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem", marginTop: "0.25rem" }}>
                        {view.armies[side].map((army) => {
                          const rise = army.mustering && army.authorizedMen > 0 ? Math.min(100, Math.round((army.men / army.authorizedMen) * 100)) : 100;
                          return (
                            <button
                              key={army.id}
                              type="button"
                              className="oh-tap-row"
                              onClick={() => selectArmy(army)}
                              style={{ background: "rgba(255,255,255,0.03)", border: `1px solid ${LINE}`, borderLeft: `3px solid ${SIDE_COLOURS[side]}`, borderRadius: "8px", color: INK, cursor: "pointer", display: "block", fontFamily: "inherit", padding: "0.38rem 0.5rem", textAlign: "left", width: "100%" }}
                            >
                              <div style={{ alignItems: "baseline", display: "flex", gap: "0.4rem", justifyContent: "space-between" }}>
                                <span data-no-translate style={{ fontSize: "0.74rem", fontWeight: 800, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{army.name}</span>
                                <span data-no-translate style={{ color: INK, flexShrink: 0, fontSize: "0.7rem", fontVariantNumeric: "tabular-nums", fontWeight: 700 }}>{num(army.men)}</span>
                              </div>
                              <div style={{ color: INK_SOFT, fontSize: "0.64rem", marginTop: "0.12rem" }}>
                                {[clean(army.commander), statusLabel(army.status)].filter(Boolean).join(" · ")}
                              </div>
                              <div style={{ color: INK_FAINT, fontSize: "0.64rem", marginTop: "0.08rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                                {army.siegeCity
                                  ? <>Besieging <span data-no-translate>{army.siegeCity}</span></>
                                  : army.place
                                    ? <><span data-no-translate>{army.place}</span>{army.target ? <> → <span data-no-translate>{army.target}</span></> : null}</>
                                    : army.target
                                      ? <>Heading to <span data-no-translate>{army.target}</span></>
                                      : "No orders"}
                              </div>
                              {army.mustering ? (
                                <div style={{ alignItems: "center", display: "flex", gap: "0.4rem", marginTop: "0.3rem" }}>
                                  <span style={{ background: "rgba(255,255,255,0.08)", borderRadius: "2px", flex: 1, height: "4px", overflow: "hidden" }}>
                                    <span style={{ background: "#86efac", display: "block", height: "100%", width: `${rise}%` }} />
                                  </span>
                                  <span data-no-translate style={{ color: INK_FAINT, fontSize: "0.58rem", fontVariantNumeric: "tabular-nums" }}>{num(army.men)} / {num(army.authorizedMen)}</span>
                                </div>
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </Section>

              <Section title="Fleets" count={fleets.length}>
                {fleets.length === 0 ? <Empty>No fleet yet. A country at war with a coast and a navy gets a Home Fleet on the next turn.</Empty> : (
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
                    {fleets.map((fleet) => {
                      const target = fleetTarget[fleet.id] || enemyNames[0] || "";
                      const canOrder = !fleet.committed && enemyNames.length > 0;
                      return (
                        <div key={fleet.id} style={{ background: "rgba(255,255,255,0.03)", border: `1px solid ${LINE}`, borderRadius: "8px", padding: "0.38rem 0.5rem" }}>
                          <div style={{ alignItems: "baseline", display: "flex", gap: "0.4rem", justifyContent: "space-between" }}>
                            <span data-no-translate style={{ fontSize: "0.74rem", fontWeight: 800, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{fleet.name}</span>
                            <span data-no-translate style={{ color: INK, flexShrink: 0, fontSize: "0.7rem", fontVariantNumeric: "tabular-nums", fontWeight: 700 }}>{fleet.strength}%</span>
                          </div>
                          <div style={{ color: INK_SOFT, fontSize: "0.64rem", marginTop: "0.1rem" }}>
                            {postureLabel(fleet.posture)}{fleet.order?.targetLabel ? <> · <span data-no-translate>{fleet.order.targetLabel}</span></> : null}{fleet.committed ? " · committed" : ""}
                          </div>
                          {canOrder ? (
                            <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem", marginTop: "0.3rem" }}>
                              <div style={{ display: "flex", gap: "0.25rem" }}>
                                <select aria-label="The country to blockade" data-no-translate value={target} onChange={(event) => setFleetTarget((current) => ({ ...current, [fleet.id]: event.target.value }))} style={{ background: "rgba(255,255,255,0.05)", border: `1px solid ${LINE}`, borderRadius: "6px", color: INK, flex: 1, fontSize: "0.66rem", minWidth: 0, padding: "0.28rem 0.35rem" }}>
                                  {enemyNames.map((name) => <option key={name} value={name} style={{ color: "#000" }}>{name}</option>)}
                                </select>
                                <button type="button" className="oh-tap-row" disabled={!canBlockade || !target} onClick={() => runFleetOp({ op: "blockade", unit: fleet.id, country: target }, target, "Your order is sent. The fleet sails for the enemy coast.")} style={{ background: "rgba(255,255,255,0.06)", border: `1px solid ${LINE}`, borderRadius: "6px", color: canBlockade && target ? INK : INK_FAINT, cursor: canBlockade && target ? "pointer" : "default", fontFamily: "inherit", fontSize: "0.66rem", fontWeight: 700, padding: "0.28rem 0.45rem" }}>Blockade</button>
                              </div>
                              <div style={{ display: "flex", gap: "0.25rem" }}>
                                {[["patrol", "Patrol"], ["holding", "Hold"], ["withdrawing", "Withdraw"]].map(([posture, label]) => (
                                  <button key={posture} type="button" className="oh-tap-row" onClick={() => runFleetOp({ op: "posture", unit: fleet.id, posture })} style={{ background: "rgba(255,255,255,0.05)", border: `1px solid ${LINE}`, borderRadius: "6px", color: INK_SOFT, cursor: "pointer", flex: 1, fontFamily: "inherit", fontSize: "0.64rem", fontWeight: 700, padding: "0.26rem 0.3rem" }}>{label}</button>
                                ))}
                              </div>
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                    {orderNote ? <div style={{ color: INK_SOFT, fontSize: "0.62rem", marginTop: "0.15rem" }}>{orderNote}</div> : null}
                  </div>
                )}
              </Section>

              <Section title="Sieges" count={view.sieges.length}>
                {view.sieges.length === 0 ? <Empty>No city is under siege.</Empty> : (
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
                    {view.sieges.map((siege) => {
                      const names = siege.armies.map((row) => row.armyName).filter(Boolean);
                      return (
                        <div key={siege.id} style={{ background: "rgba(255,255,255,0.03)", border: `1px solid ${LINE}`, borderRadius: "8px", padding: "0.38rem 0.5rem" }}>
                          <div style={{ alignItems: "baseline", display: "flex", gap: "0.4rem", justifyContent: "space-between" }}>
                            <span data-no-translate style={{ fontSize: "0.74rem", fontWeight: 800, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              {siege.city}{siege.capital ? <span style={{ color: INK_FAINT, fontSize: "0.6rem", fontWeight: 700 }}> · capital</span> : null}
                            </span>
                            <span data-no-translate style={{ color: siege.captured ? "#86efac" : "#fcd34d", flexShrink: 0, fontSize: "0.68rem", fontVariantNumeric: "tabular-nums", fontWeight: 800 }}>
                              {siege.captured ? "Taken" : `${siege.progress}%`}
                            </span>
                          </div>
                          <div data-no-translate style={{ color: INK_SOFT, fontSize: "0.64rem", marginTop: "0.1rem" }}>
                            {siege.besieger} besieges {siege.owner ? `${siege.owner}'s ` : ""}{siege.capital ? "capital" : "city"}
                          </div>
                          <div style={{ alignItems: "center", display: "flex", gap: "0.4rem", marginTop: "0.28rem" }}>
                            <span style={{ background: "rgba(255,255,255,0.08)", borderRadius: "2px", flex: 1, height: "5px", overflow: "hidden" }}>
                              <span style={{ background: siege.captured ? "#86efac" : "#fcd34d", display: "block", height: "100%", width: `${siege.progress}%` }} />
                            </span>
                          </div>
                          {names.length ? <div data-no-translate style={{ color: INK_FAINT, fontSize: "0.62rem", marginTop: "0.16rem" }}>{names.join(", ")}</div> : null}
                        </div>
                      );
                    })}
                  </div>
                )}
              </Section>

              <Section title="Blockades" count={view.blockades.length}>
                {view.blockades.length === 0 ? <Empty>No country is under blockade.</Empty> : (
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
                    {view.blockades.map((row) => (
                      <div key={row.country} style={{ background: "rgba(255,255,255,0.03)", border: `1px solid ${LINE}`, borderLeft: `3px solid ${SIDE_COLOURS[1 - row.side]}`, borderRadius: "8px", padding: "0.38rem 0.5rem" }}>
                        <div style={{ alignItems: "baseline", display: "flex", gap: "0.4rem", justifyContent: "space-between" }}>
                          <span data-no-translate style={{ fontSize: "0.74rem", fontWeight: 800, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.country}</span>
                          <span data-no-translate style={{ color: "#f87171", flexShrink: 0, fontSize: "0.68rem", fontVariantNumeric: "tabular-nums", fontWeight: 800 }}>{num(row.pressure * 100)}%</span>
                        </div>
                        <div data-no-translate style={{ color: INK_SOFT, fontSize: "0.64rem", marginTop: "0.1rem" }}>
                          Blockaded by {row.by.length ? row.by.join(", ") : "its enemies"} · {num(row.pressure * 100)}% of sea trade cut · day {num(row.days)}
                        </div>
                        <div style={{ color: INK_FAINT, fontSize: "0.62rem", marginTop: "0.08rem" }}>
                          Its economy falls and its armies lose men · shortage <span data-no-translate>{num(row.shortage * 100)}%</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Section>

              <Section title="Occupied provinces" count={view.occupations.length}>
                {view.occupations.length === 0 ? <Empty>No enemy province is occupied.</Empty> : (
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.2rem" }}>
                    {view.occupations.map((row) => (
                      <div key={`${row.regionId}-${row.occupier}`} style={{ alignItems: "baseline", background: "rgba(255,255,255,0.03)", border: `1px solid ${LINE}`, borderLeft: `3px solid ${SIDE_COLOURS[row.side]}`, borderRadius: "8px", display: "flex", gap: "0.4rem", justifyContent: "space-between", padding: "0.32rem 0.5rem" }}>
                        <div style={{ minWidth: 0 }}>
                          <div data-no-translate style={{ color: INK, fontSize: "0.72rem", fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.regionName}</div>
                          <div data-no-translate style={{ color: INK_FAINT, fontSize: "0.62rem" }}>{row.occupier} holds it from {row.previousOwner}{row.armyName ? ` · ${row.armyName}` : ""}</div>
                        </div>
                        {row.since ? <span data-no-translate style={{ color: INK_FAINT, flexShrink: 0, fontSize: "0.6rem", whiteSpace: "nowrap" }}>{dateText(row.since)}</span> : null}
                      </div>
                    ))}
                  </div>
                )}
              </Section>

              <Section title="Recent battles" count={view.totalBattles}>
                {view.battles.length === 0 ? <Empty>No battle has been fought yet.</Empty> : (
                  <div style={{ display: "flex", flexDirection: "column", gap: "0.25rem" }}>
                    {view.battles.slice(0, 10).map((battle) => (
                      <button
                        key={battle.id}
                        type="button"
                        className="oh-tap-row"
                        onClick={() => openArmyBattle(battle.id)}
                        style={{ background: "rgba(255,255,255,0.03)", border: `1px solid ${LINE}`, borderRadius: "8px", color: INK, cursor: "pointer", display: "block", fontFamily: "inherit", padding: "0.36rem 0.5rem", textAlign: "left", width: "100%" }}
                      >
                        <div style={{ alignItems: "baseline", display: "flex", gap: "0.4rem", justifyContent: "space-between" }}>
                          <span data-no-translate style={{ fontSize: "0.72rem", fontWeight: 800, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{battle.name}</span>
                          {(() => {
                            const label = view.playerSide >= 0
                              ? (battle.winnerSide === view.playerSide ? (battle.verdict || "Victory") : (battle.loserLabel || "Defeat"))
                              : battle.verdict;
                            if (!label) return null;
                            const tone = view.playerSide < 0
                              ? (SIDE_COLOURS[battle.winnerSide] || INK_SOFT)
                              : (battle.winnerSide === view.playerSide ? "#86efac" : "#f87171");
                            return <span style={{ border: `1px solid ${tone}66`, borderRadius: "999px", color: tone, flexShrink: 0, fontSize: "0.56rem", fontWeight: 800, letterSpacing: "0.03em", padding: "0.08rem 0.35rem", textTransform: "uppercase", whiteSpace: "nowrap" }}>{label}</span>;
                          })()}
                        </div>
                        <div style={{ color: INK_SOFT, fontSize: "0.64rem", marginTop: "0.1rem" }}>
                          {[dateText(battle.date), battle.place].filter(Boolean).join(" · ")}
                        </div>
                        <div data-no-translate style={{ color: INK_FAINT, fontSize: "0.62rem", marginTop: "0.06rem", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {battle.winner} beat {battle.loser} · Open report
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </Section>
            </>
          )}
        </div>
      )}
    </div>
  );
};

export default WarOverviewPanel;
