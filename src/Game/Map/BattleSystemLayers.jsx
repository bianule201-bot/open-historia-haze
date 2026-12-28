/*! Open Historia — Battle System: army markers on the map © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Draws the Battle System's armies over the map. Zoomed in, an army is a block
// formation: solid infantry, half-slashed cavalry, a small gun mark for
// artillery, in its owner's colour, with its count, morale bar and marching or
// retreating state. Zoomed out, it is a simple badge. The markers only read
// world.battleSystem; there is nothing to draw while no army exists, so an OFF
// or old game is unchanged. The player's own armies show their exact count and
// supply state; foreign armies show only the scouting band from the reports.
//
// Positions are DOM elements over the map, moved with the map's own view
// (useMapScreen), so the block drawing stays crisp and no MapLibre layer has to
// be added or removed. Army markers take no pointer events: the map underneath
// stays the map. A battle already fought also leaves a small pin; clicking it
// opens a card with its result and "See on map", which opens the replay
// (GameUI/BattleReplay.jsx).

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { useMap } from "react-map-gl/maplibre";
import { formatGameDateReadable } from "../../runtime/gameDates.js";
import { getNationColors } from "../../runtime/assets.js";
import { uiString } from "../../runtime/translator.js";
import { normalizeBattleSystemState } from "../../runtime/battleSystem/state.js";
import { battleSystemMapZooms, battleSystemMarkers } from "../../runtime/battleSystem/markers.js";
import { battleReplayPins } from "../../runtime/battleSystem/replay.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { useWorldState } from "./useWorldState.js";
import { useMapScreen } from "./mapScreen.js";
import { createOwnerRgbResolver, ownerDisplayCss } from "./ownerColors.js";
import { cachedBattleRegions, loadBattleRegions } from "./battleRegionLookup.js";
import { openBattleReplay } from "../GameUI/battleReplayStore.js";
import "./battleSystemLayers.css";

const NO_ARMIES = Object.freeze([]);
const NO_BATTLES = Object.freeze([]);
const UNOWNED = "rgb(120, 120, 120)";
const selectCountry = (game) => String(game?.country ?? "");
const selectDate = (game) => String(game?.gameDate || game?.startDate || "");
const SUPPLY_TEXT = { short: "Short", starving: "Starving", cutOff: "Cut off" };

const BattleSystemLayers = () => {
  const { current: mapRef } = useMap();
  const map = mapRef?.getMap?.() ?? mapRef ?? null;
  const { battleSystem, polityOverrides } = useWorldState();
  const warSettings = useRuntimeState("world", (value) => value?.warSettings ?? null);
  const worldWars = useRuntimeState("world", (value) => value?.wars ?? null);
  const player = useRuntimeState("game", selectCountry);
  const date = useRuntimeState("game", selectDate);
  const state = useMemo(() => normalizeBattleSystemState(battleSystem), [battleSystem]);
  const armies = state?.armies ?? NO_ARMIES;
  const battles = state?.battles ?? NO_BATTLES;
  const [regions, setRegions] = useState(cachedBattleRegions);
  const points = regions.points;
  const [pickedBattle, setPickedBattle] = useState("");
  const [colors, setColors] = useState({});

  useEffect(() => {
    let cancelled = false;
    if (cachedBattleRegions().points.size > 0) return undefined;
    loadBattleRegions().then((next) => {
      if (!cancelled && next && next.points.size > 0) setRegions(next);
    });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let generation = 0;
    const refresh = () => {
      const current = ++generation;
      getNationColors()
        .then((next) => {
          if (!cancelled && current === generation) setColors(next && typeof next === "object" ? next : {});
        })
        .catch(() => {});
    };
    refresh();
    const onRefresh = () => refresh();
    window.addEventListener("oh:colors-updated", onRefresh);
    window.addEventListener("oh:active-game-changed", onRefresh);
    return () => {
      cancelled = true;
      window.removeEventListener("oh:colors-updated", onRefresh);
      window.removeEventListener("oh:active-game-changed", onRefresh);
    };
  }, []);

  const resolveOwnerRgb = useMemo(
    () => createOwnerRgbResolver(colors, polityOverrides),
    [colors, polityOverrides],
  );
  const screen = useMapScreen(map, armies.length > 0 || battles.length > 0);
  const zoomedIn = Boolean(map?.getZoom && map.getZoom() >= battleSystemMapZooms().zoomedInFromZoom);
  const markers = useMemo(
    () => battleSystemMarkers(state, points, { zoomedIn, viewer: player, date, world: { warSettings, wars: worldWars } }),
    [state, points, zoomedIn, player, date, warSettings, worldWars],
  );
  const pins = useMemo(
    () => battleReplayPins(battles, points, { most: 24 }),
    [battles, points],
  );
  const container = map?.getContainer?.() ?? null;
  if (!container || !screen || (markers.length === 0 && pins.length === 0)) return null;
  const picked = pins.find((pin) => pin.id === pickedBattle) ?? null;

  return createPortal(
    <div className="oh-bs-markers" data-oh-no-motion="">
      {markers.map((marker) => {
        const [x, y] = screen(marker.at);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
        const color = ownerDisplayCss(resolveOwnerRgb, marker.owner, UNOWNED);
        const stateLabel = marker.retreating
          ? uiString("Retreating")
          : marker.marching ? uiString("Marching") : "";
        const supplyKey = marker.own && marker.supply !== "fed" ? SUPPLY_TEXT[marker.supply] : "";
        const supplyLabel = supplyKey ? uiString(supplyKey) : "";
        const classes = [
          "oh-bs-marker",
          marker.zoomedIn ? "is-blocks" : "is-badge",
          marker.own ? "is-own" : "is-foreign",
          marker.marching ? "is-marching" : "",
          marker.retreating ? "is-retreating" : "",
          marker.own && marker.supply ? `is-supply-${String(marker.supply).toLowerCase()}` : "",
          marker.era ? `is-era-${marker.era}` : "",
        ].filter(Boolean).join(" ");
        return (
          <div
            key={marker.id}
            className={classes}
            style={{ left: `${x}px`, top: `${y}px`, "--oh-bs-color": color }}
            aria-hidden="true"
            data-oh-battle-system-army={marker.id}
            data-army-status={marker.status}
            data-marker-style={marker.zoomedIn ? "blocks" : "badge"}
            data-intel-source={marker.intelSource}
            data-supply={marker.own ? marker.supply : "hidden"}
            data-era={marker.era}
          >
            {marker.zoomedIn ? (
              <>
                <div className="oh-bs-blocks" data-blocks="">
                  {marker.arms.infantry && <i className="oh-bs-block oh-bs-infantry" data-arm="infantry" />}
                  {marker.arms.cavalry && <i className="oh-bs-block oh-bs-cavalry" data-arm="cavalry" />}
                  {marker.arms.artillery && (
                    marker.era === "medieval" ? (
                      <span className="oh-bs-gun oh-bs-siege" data-arm="artillery">
                        <svg viewBox="0 0 14 9" aria-hidden="true">
                          <path d="M1 8h12M4 8L6 2.5l3 2.5M9 8V5M3 8l1-2.5M10 8l1-2.5" />
                        </svg>
                      </span>
                    ) : marker.era === "modern" ? (
                      <span className="oh-bs-gun oh-bs-vehicle" data-arm="artillery">
                        <svg viewBox="0 0 14 9" aria-hidden="true">
                          <path d="M1 6h12v2H1zM2 6V4h6v2M8 4l4-1v3M4 8v1M11 8v1" />
                        </svg>
                      </span>
                    ) : (
                      <span className="oh-bs-gun" data-arm="artillery">
                        <svg viewBox="0 0 14 9" aria-hidden="true">
                          <path d="M1 4.5h7M2 2.5h3.5M2 6.5h3.5M8.5 4.5l3-2v4z" />
                        </svg>
                      </span>
                    )
                  )}
                </div>
                <div className="oh-bs-count">{marker.count}</div>
                <div className="oh-bs-morale" role="presentation">
                  <i style={{ width: `${marker.morale}%` }} />
                </div>
                {stateLabel && <div className="oh-bs-state">{stateLabel}</div>}
                {supplyLabel && <div className="oh-bs-supply">{supplyLabel}</div>}
              </>
            ) : (
              <>
                <div className="oh-bs-badge">
                  <i className="oh-bs-badge-dot" />
                  <span>{marker.count}</span>
                </div>
                {stateLabel && <div className="oh-bs-state oh-bs-state-compact">{stateLabel}</div>}
                {supplyLabel && <div className="oh-bs-supply oh-bs-state-compact">{supplyLabel}</div>}
              </>
            )}
          </div>
        );
      })}
      {pins.map((pin) => {
        const [x, y] = screen(pin.at);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
        const title = uiString("Battle of {{region}}", { region: pin.regionName });
        return (
          <button
            key={pin.id}
            type="button"
            className={`oh-bs-battle-pin${picked?.id === pin.id ? " is-picked" : ""}`}
            style={{ left: `${x}px`, top: `${y}px` }}
            data-oh-battle-system-battle={pin.id}
            aria-label={title}
            aria-pressed={picked?.id === pin.id}
            onClick={() => setPickedBattle((current) => (current === pin.id ? "" : pin.id))}
          >
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M4 3l12 14M16 3L4 17M2 5l3-3M18 5l-3-3M2 15l3 3M18 15l-3 3" />
            </svg>
          </button>
        );
      })}
      {picked && (() => {
        const [x, y] = screen(picked.at);
        if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
        const title = uiString("Battle of {{region}}", { region: picked.regionName });
        const dateText = formatGameDateReadable(picked.date, "D MMMM YYYY") || picked.date;
        const winner = picked.winnerOwner || (picked.winnerSide === "attacker" ? uiString("Attacker") : uiString("Defender"));
        const compact = container.clientWidth > 0 && container.clientWidth < 560;
        const nearRight = container.clientWidth > 0 && x > container.clientWidth - 300;
        const cardY = compact ? y : Math.max(110, Math.min(y, (container.clientHeight || 900) - 110));
        return (
          <div
            className={`oh-bs-battle-card${nearRight ? " is-left" : ""}${compact ? " is-compact" : ""}`}
            style={compact ? { left: "12px", right: "12px", bottom: "84px" } : { left: `${x}px`, top: `${cardY}px` }}
            role="dialog"
            aria-label={title}
            data-oh-battle-system-battle-card={picked.id}
          >
            <div className="oh-bs-battle-head">
              <div className="oh-bs-battle-title">{title}</div>
              <button
                type="button"
                className="oh-bs-battle-close"
                aria-label={uiString("Close")}
                onClick={() => setPickedBattle("")}
              >×</button>
            </div>
            {dateText && <div className="oh-bs-battle-date">{dateText}</div>}
            <div className="oh-bs-battle-result">{uiString("{{winner}} wins", { winner })}</div>
            <button
              type="button"
              className="oh-bs-battle-see"
              onClick={() => {
                openBattleReplay(picked.id);
                setPickedBattle("");
              }}
            >{uiString("See on map")}</button>
          </div>
        );
      })()}
    </div>,
    container,
  );
};

export default BattleSystemLayers;
