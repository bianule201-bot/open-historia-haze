/*! Open Historia — Battle System: the war panel © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Opens when a Battle System war begins for the player, and from its button
// while the war is on. Shows the war's goal, support, allies, the player's
// armies and orders, and manpower: limit, mobilised, arriving and available.
// A call-up takes a number, a mix and a city, shows its cost and arrival, and
// can be cancelled; a live army can be given a new order or disbanded. Wars
// are ended through the game's own peace system in diplomacy, so the panel
// keeps no war points and no peace table. Every write goes through
// battleSystemWrites.js; a turn being resolved locks it.

import React, { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { uiString } from "../../runtime/translator.js";
import { useActiveFeatures } from "../../runtime/gameFeatures.js";
import { useRuntimeState } from "../../runtime/useRuntimeState.js";
import { normalizeBattleSystemState } from "../../runtime/battleSystem/state.js";
import { buildRegionGraph } from "../../runtime/battleSystem/graph.js";
import { warPanelModel } from "../../runtime/battleSystem/panel.js";
import { isSimulationBusy } from "../AI/simulationStatus.js";
import {
  battleSystemPanelRegions,
  loadBattleSystemCities,
  loadBattleSystemMap,
  sendBattleSystemOp,
} from "./battleSystemWrites.js";
import "./battleSystemWarPanel.css";

const NO_REGIONS = Object.freeze([]);
const RATES = ["professional", "conscription", "massLevy"];
const STANCES = ["cautious", "normal", "allOut"];
const FORMATIONS = ["spread", "massed"];
const RATE_TEXT = { professional: "Professional", conscription: "Conscription", massLevy: "Mass levy" };
const STANCE_TEXT = { cautious: "Cautious", normal: "Normal", allOut: "All-out" };
const FORMATION_TEXT = { spread: "Spread", massed: "Massed" };
const STATUS_TEXT = { arriving: "Arriving", done: "Done", cancelled: "Cancelled" };
const ARMY_STATUS_TEXT = {
  ready: "Ready",
  marching: "Marching",
  retreating: "Retreating",
  fighting: "Fighting",
  resting: "Resting",
  destroyed: "Destroyed",
  disbanded: "Disbanded",
  surrendered: "Surrendered",
};
const COMMITMENT_TEXT = { full: "Full", limited: "Limited", wavering: "Wavering" };
const ALLY_STATUS_TEXT = { joined: "Joined", holding: "Holding", refused: "Refused" };
const errorText = (code) => {
  switch (code) {
    case "enemyAlly": return uiString("That country fights on the other side.");
    case "alreadyAlly": return uiString("That country is already on your side.");
    case "alreadyAsked": return uiString("That country has already answered this war's call.");
    case "notYourArmy": return uiString("That is not your army.");
    case "armyMissing": return uiString("That army no longer exists.");
    case "orderMissing": return uiString("That call-up no longer exists.");
    case "notYourOrder": return uiString("That is not your call-up.");
    case "noPause": return uiString("Nothing is paused.");
    default: return uiString("That order was refused.");
  }
};

const pauseReasonText = (reason) => {
  const region = reason.regionName || reason.regionId || "—";
  const country = reason.from || reason.owner || "—";
  switch (reason.type) {
    case "aboutToEngage":
      return uiString("Your army at {{region}} is about to meet the enemy.", { region });
    case "siege":
      return uiString("A siege has started at {{region}}.", { region });
    case "cutOff":
      return uiString("Your army at {{region}} is cut off from supply.", { region });
    case "surrounded":
      return uiString("Your army at {{region}} is surrounded.", { region });
    case "newWar":
      return uiString("{{country}} declared war on you.", { country });
    case "allyCall":
      return reason.kind === "peace"
        ? uiString("{{country}} seeks peace terms.", { country })
        : uiString("{{country}} calls for your help.", { country });
    default:
      return uiString("A threat paused your skip.");
  }
};

const grouped = (value) => String(Math.max(0, Math.round(Number(value) || 0))).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const nameOf = (regions, id) => regions.find((row) => row.id === id)?.name || id;
const seenKeyOf = (gameId) => `oh:bs-war-seen:${gameId || "game"}`;
const readSeen = (key) => {
  try {
    const parsed = JSON.parse(window.localStorage?.getItem(key) || "[]");
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};
const rememberSeen = (key, warId) => {
  if (!warId) return;
  try {
    const seen = readSeen(key);
    if (!seen.includes(warId)) window.localStorage?.setItem(key, JSON.stringify([...seen, warId].slice(-40)));
  } catch {
    // A browser without storage still opens and closes the panel.
  }
};

const ArmyRow = ({ army, regions, busy, onOp }) => {
  const [targetId, setTargetId] = useState(army.targetId || "");
  const [stance, setStance] = useState(army.stance || "normal");
  const [formation, setFormation] = useState(army.formation || "spread");
  return (
    <div className="oh-bw-army" data-oh-bw-army={army.id}>
      <div className="oh-bw-army-head">
        <strong>{army.name}</strong>
        <span>{grouped(army.men)} {uiString("men")}</span>
      </div>
      <div className="oh-bw-army-meta">
        {uiString("At {{region}}", { region: nameOf(regions, army.locationId) })}
        {army.status !== "ready" ? ` · ${uiString(ARMY_STATUS_TEXT[army.status] || "Ready")}` : ""}
      </div>
      <div className="oh-bw-row">
        <label>
          {uiString("Target region")}
          <select value={targetId} onChange={(event) => setTargetId(event.target.value)} disabled={busy}>
            <option value="">{uiString("Hold")}</option>
            {regions.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
          </select>
        </label>
        <label>
          {uiString("Stance")}
          <select value={stance} onChange={(event) => setStance(event.target.value)} disabled={busy}>
            {STANCES.map((value) => <option key={value} value={value}>{uiString(STANCE_TEXT[value])}</option>)}
          </select>
        </label>
        <label>
          {uiString("Formation")}
          <select value={formation} onChange={(event) => setFormation(event.target.value)} disabled={busy}>
            {FORMATIONS.map((value) => <option key={value} value={value}>{uiString(FORMATION_TEXT[value])}</option>)}
          </select>
        </label>
      </div>
      <div className="oh-bw-row oh-bw-actions">
        <button type="button" disabled={busy} onClick={() => onOp({ op: "armyOrder", armyId: army.id, targetId, stance, formation })}>
          {uiString("Send order")}
        </button>
        <button type="button" disabled={busy} onClick={() => onOp({ op: "disbandArmy", armyId: army.id })}>
          {uiString("Disband")}
        </button>
      </div>
    </div>
  );
};

const BattleSystemWarPanel = () => {
  const active = useActiveFeatures();
  const battleOn = active?.battleSystem?.enabled === true;
  const gameId = useRuntimeState("game", (game) => game?.id ?? "");
  const country = useRuntimeState("game", (game) => game?.country ?? "");
  const date = useRuntimeState("game", (game) => game?.gameDate || game?.startDate || "");
  const world = useRuntimeState("world", (value) => value);
  const [open, setOpen] = useState(false);
  const [source, setSource] = useState(null);
  const [cities, setCities] = useState(null);
  const [regions, setRegions] = useState(NO_REGIONS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [errorDetail, setErrorDetail] = useState("");
  const [notice, setNotice] = useState("");
  const [rate, setRate] = useState("professional");
  const [mix, setMix] = useState({ infantry: 75, cavalry: 15, artillery: 10 });
  const [men, setMen] = useState("");
  const [cityId, setCityId] = useState("");
  const [inviteCountry, setInviteCountry] = useState("");

  useEffect(() => {
    if (!battleOn || !country) return undefined;
    let live = true;
    Promise.all([loadBattleSystemMap(), loadBattleSystemCities(), battleSystemPanelRegions()]).then(([mapSource, citySource, list]) => {
      if (!live) return;
      setSource(mapSource || null);
      setCities(citySource || null);
      setRegions(list);
      setCityId((current) => (current && list.some((row) => row.id === current) ? current : ""));
    });
    return () => { live = false; };
  }, [battleOn, country]);

  const graph = useMemo(() => (source
    ? buildRegionGraph(source, {
      regionTypes: world?.regionTypes,
      ground: world?.battleSystem?.ground,
      owners: world?.regionOwnershipOverrides,
      cities,
    })
    : null), [source, world?.regionTypes, world?.battleSystem?.ground, world?.regionOwnershipOverrides, cities]);

  const names = useMemo(() => new Map(regions.map((row) => [row.id, row.name])), [regions]);
  const shares = useMemo(() => ({ infantry: mix.infantry / 100, cavalry: mix.cavalry / 100, artillery: mix.artillery / 100 }), [mix]);
  const state = useMemo(() => normalizeBattleSystemState(world?.battleSystem), [world?.battleSystem]);
  const model = useMemo(() => (battleOn && country && world
    ? warPanelModel({ world, state, player: country, date, graph, names, rate, mix: shares })
    : null), [battleOn, country, world, state, date, graph, names, rate, shares]);
  const warId = model?.warId || "";
  const pauseId = state?.pendingSkip?.skipId || "";
  const seenKey = useMemo(() => seenKeyOf(gameId), [gameId]);

  useEffect(() => {
    if (!warId) return;
    if (!readSeen(seenKey).includes(warId)) setOpen(true);
  }, [warId, seenKey]);

  useEffect(() => {
    if (pauseId) setOpen(true);
  }, [pauseId]);

  useEffect(() => {
    setInviteCountry("");
  }, [warId]);

  useEffect(() => {
    const options = model?.inviteOptions ?? [];

    if (inviteCountry && !options.includes(inviteCountry)) setInviteCountry("");
  }, [model?.inviteOptions, inviteCountry]);

  const ownedRegions = useMemo(() => regions.filter((row) => {
    const owner = world?.regionOwnershipOverrides?.[row.id] || graph?.regionOf?.(row.id)?.owner || row.owner;
    return String(owner).trim().toLowerCase() === String(country).trim().toLowerCase();
  }), [regions, world?.regionOwnershipOverrides, graph, country]);
  // The capital comes first, then the other owned regions by name. This keeps
  // a new call-up at home instead of at whichever foreign region sorts first.
  const cityChoices = useMemo(() => {
    const base = ownedRegions.length > 0 ? ownedRegions : regions;
    return [...base].sort((one, other) => {
      const capOne = graph?.regionOf?.(one.id)?.capital === true ? 0 : 1;
      const capOther = graph?.regionOf?.(other.id)?.capital === true ? 0 : 1;
      return capOne - capOther || String(one.name).localeCompare(String(other.name));
    });
  }, [ownedRegions, regions, graph]);

  const close = () => {
    rememberSeen(seenKey, warId);
    setOpen(false);
    setError("");
    setErrorDetail("");
    setNotice("");
  };

  const run = async (op) => {
    setBusy(true);
    setError("");
    setErrorDetail("");
    setNotice("");
    try {
      const result = await sendBattleSystemOp(op, { turnRunning: isSimulationBusy });
      if ((op?.op === "callAlly" || op?.op === "inviteAlly") && Array.isArray(result?.responses)) {
        const lines = result.responses
          .filter((row) => row && !row.repeated)
          .map((row) => {
            const slots = { ally: row.owner, trust: Math.round(Number(row.trustAfter) || 0) };
            if (row.decision === "join") return uiString("{{ally}} joins. Trust: {{trust}}.", slots);
            if (row.decision === "hold") return uiString("{{ally}} holds. Trust: {{trust}}.", slots);
            return uiString("{{ally}} refuses. Trust: {{trust}}.", slots);
          });
        if (lines.length > 0) setNotice(lines.join(" "));
      }
      if (op?.op === "resumeSkip" && result && !result.paused) setNotice(uiString("Skip resumed."));
    } catch (failure) {
      setError(String(failure?.code || failure?.message || failure || ""));
    } finally {
      setBusy(false);
    }
  };

  if (!battleOn || !country || !world || !model || typeof document === "undefined") return null;
  if (!model.hasWar) return null;
  const plan = model.plan;
  const pause = model.pause;
  const allCalled = model.alliesInfo.length > 0 && model.alliesInfo.every((ally) => ally.called);
  const chosenCity = cityChoices.some((row) => row.id === cityId) ? cityId : (cityChoices[0]?.id || "");
  const requestedMen = Math.max(0, Math.round(Number(men) || 0));
  const cost = plan.raiseCostForMen(requestedMen);
  const costPercent = plan.monthlyIncome > 0 ? (cost / plan.monthlyIncome) * 100 : 0;
  const costPercentText = costPercent > 0 && costPercent < 1 ? String(Number(costPercent.toFixed(3))) : String(Math.round(costPercent));
  const canOrder = !busy && requestedMen > 0 && requestedMen <= plan.available && Boolean(chosenCity);
  const closeButton = (
    <>
      {open && (
        <div className="oh-bw-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
          <div className="oh-bw-dialog" role="dialog" aria-label={uiString("War panel")} data-oh-bw-panel={model.warId}>
            <div className="oh-bw-head">
              <div>
                <div className="oh-bw-kicker">{uiString("War panel")}</div>
                <h2>{model.title || uiString("War")}</h2>
                <div className="oh-bw-meta">{model.startedDate}</div>
              </div>
              <button type="button" className="oh-bw-close" onClick={close} disabled={busy}>{uiString("Close")}</button>
            </div>
            <div className="oh-bw-body">
              <section className="oh-bw-brief">
                <div><span>{uiString("Goal")}</span><strong>{model.goalNames.length > 0 ? model.goalNames.join(", ") : uiString("No stated goal")}</strong></div>
                <div><span>{uiString("War support")}</span><strong>{Math.round(model.support)}%</strong></div>
                <div><span>{uiString("Allies")}</span><strong>{model.alliesInfo.length > 0 ? model.alliesInfo.map((ally) => ally.owner).join(", ") : uiString("None")}</strong></div>
              </section>

              {pause && (
                <section className="oh-bw-pause" data-oh-bw-pause={pause.skipId}>
                  <h3>{uiString("Skip paused")}</h3>
                  <p>{uiString("Paused on {{date}}. Days left: {{days}}.", { date: pause.pausedDate, days: pause.daysRemaining })}</p>
                  {pause.reasons.length > 0 ? (
                    <ul>
                      {pause.reasons.map((reason) => <li key={reason.key}>{pauseReasonText(reason)}</li>)}
                    </ul>
                  ) : <p>{uiString("A threat paused your skip.")}</p>}
                  <p className="oh-bw-note">
                    {pause.surrounded
                      ? uiString("Change army orders below, then choose how to continue.")
                      : uiString("Change army orders below, then resume.")}
                  </p>
                  <div className="oh-bw-row oh-bw-actions">
                    {pause.surrounded ? (
                      <>
                        <button
                          type="button"
                          className="oh-bw-primary"
                          disabled={busy}
                          onClick={() => run({
                            op: "resumeSkip",
                            choices: Object.fromEntries(pause.choices.map((key) => [key, "fight"])),
                          })}
                        >
                          {uiString("Fight")}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => run({
                            op: "resumeSkip",
                            choices: Object.fromEntries(pause.choices.map((key) => [key, "surrender"])),
                          })}
                        >
                          {uiString("Surrender")}
                        </button>
                      </>
                    ) : (
                      <button type="button" className="oh-bw-primary" disabled={busy} onClick={() => run({ op: "resumeSkip" })}>
                        {uiString("Resume skip")}
                      </button>
                    )}
                  </div>
                </section>
              )}

              {error && (
                <div className="oh-bw-error" role="alert">
                  {errorText(error)}{errorDetail ? ` ${errorDetail}` : ""}
                </div>
              )}
              {notice && <div className="oh-bw-notice" role="status">{notice}</div>}

              <section className="oh-bw-allies">
                <h3>{uiString("Allies")}</h3>
                {model.alliesInfo.length === 0 && <p className="oh-bw-empty">{uiString("None")}</p>}
                {model.alliesInfo.map((ally) => (
                  <div key={ally.owner} className="oh-bw-ally" data-oh-bw-ally={ally.owner}>
                    <strong>{ally.owner}</strong>
                    <span>{uiString(COMMITMENT_TEXT[ally.commitment] || "Limited")}</span>
                    <span>{uiString("Trust")} {Math.round(ally.trust)}</span>
                    <span>{uiString(ALLY_STATUS_TEXT[ally.status] || "Joined")}</span>
                    {ally.sharedTargetName && <span>{uiString("Shared target")}: {ally.sharedTargetName}</span>}
                  </div>
                ))}
                {model.alliesInfo.length > 0 && (
                  <button type="button" disabled={busy || allCalled} onClick={() => run({ op: "callAlly", warId: model.warId })}>
                    {allCalled ? uiString("Allies called") : uiString("Call allies")}
                  </button>
                )}
                {model.inviteOptions.length > 0 && (
                  <div className="oh-bw-row oh-bw-actions oh-bw-invite" data-oh-bw-invite>
                    <label>
                      {uiString("Invite another country")}
                      <select value={inviteCountry} onChange={(event) => setInviteCountry(event.target.value)} disabled={busy}>
                        <option value="">{uiString("Choose a country")}</option>
                        {model.inviteOptions.map((name) => <option key={name} value={name}>{name}</option>)}
                      </select>
                    </label>
                    <button
                      type="button"
                      disabled={busy || !inviteCountry}
                      onClick={() => run({ op: "inviteAlly", warId: model.warId, country: inviteCountry })}
                    >
                      {uiString("Invite ally")}
                    </button>
                  </div>
                )}
              </section>

              <section>
                <h3>{uiString("Armies")}</h3>
                {model.armies.length === 0 && <p className="oh-bw-empty">{uiString("No armies yet.")}</p>}
                {model.armies.map((army) => (
                  <ArmyRow key={`${army.id}:${army.targetId}:${army.stance}:${army.formation}`} army={army} regions={regions} busy={busy} onOp={run} />
                ))}
              </section>

              <section className="oh-bw-manpower">
                <h3>{uiString("Manpower")}</h3>
                <div className="oh-bw-stats">
                  <div><span>{uiString("Limit")}</span><strong>{grouped(plan.limit)}</strong></div>
                  <div><span>{uiString("Mobilised")}</span><strong>{grouped(plan.mobilised)}</strong></div>
                  <div><span>{uiString("Arriving")}</span><strong>{grouped(plan.arriving)}</strong></div>
                  <div><span>{uiString("Available")}</span><strong>{grouped(plan.available)}</strong></div>
                </div>
                <div className="oh-bw-stats is-small">
                  <div><span>{uiString("Monthly income")}</span><strong>{grouped(plan.monthlyIncome)}</strong></div>
                  <div><span>{uiString("Recruit population")}</span><strong>{grouped(plan.population)}</strong></div>
                </div>
                <div className="oh-bw-form">
                  <label>
                    {uiString("Recruit rate")}
                    <select value={rate} onChange={(event) => setRate(event.target.value)} disabled={busy}>
                      {RATES.map((value) => <option key={value} value={value}>{uiString(RATE_TEXT[value])}</option>)}
                    </select>
                  </label>
                  <label>
                    {uiString("City")}
                    <select value={chosenCity} onChange={(event) => setCityId(event.target.value)} disabled={busy}>
                      {cityChoices.map((row) => <option key={row.id} value={row.id}>{row.name}</option>)}
                    </select>
                  </label>
                  <label>
                    {uiString("Number of men")}
                    <input type="number" min="0" max={plan.available} value={men} onChange={(event) => setMen(event.target.value)} disabled={busy} />
                  </label>
                  <fieldset>
                    <legend>{uiString("Mix")}</legend>
                    {["infantry", "cavalry", "artillery"].map((kind) => (
                      <label key={kind}>
                        {uiString(kind === "infantry" ? "Infantry" : kind === "cavalry" ? "Cavalry" : "Artillery")}
                        <input
                          type="number"
                          min="0"
                          max="100"
                          value={mix[kind]}
                          onChange={(event) => setMix((current) => ({ ...current, [kind]: Math.max(0, Math.min(100, Number(event.target.value) || 0)) }))}
                          disabled={busy}
                        />
                        <span>%</span>
                      </label>
                    ))}
                  </fieldset>
                </div>
                <div className="oh-bw-cost">
                  <span>{uiString("Cost")}: {uiString("{{amount}} of one month's income", { amount: costPercentText + "%" })}</span>
                  <span>{uiString("Arrival")}: {uiString("20% every 30 days")}</span>
                </div>
                <button type="button" className="oh-bw-primary" disabled={!canOrder} onClick={() => run({ op: "mobilise", men: requestedMen, rate, mix: shares, cityId: chosenCity })}>
                  {uiString("Order call-up")}
                </button>
              </section>

              <section>
                <h3>{uiString("Call-up orders")}</h3>
                {model.mobilisations.length === 0 && <p className="oh-bw-empty">{uiString("No call-up orders.")}</p>}
                {model.mobilisations.map((order) => (
                  <div key={order.id} className="oh-bw-order" data-oh-bw-order={order.id}>
                    <span>{grouped(order.arrivedMen)} / {grouped(order.orderedMen)} · {nameOf(regions, order.cityId)}</span>
                    <span>{uiString(STATUS_TEXT[order.status] || "Arriving")}</span>
                    {order.status === "arriving" && (
                      <button type="button" disabled={busy} onClick={() => run({ op: "cancelMobilisation", orderId: order.id })}>
                        {uiString("Cancel")}
                      </button>
                    )}
                  </div>
                ))}
              </section>
            </div>
          </div>
        </div>
      )}
      {!open && (
        <button type="button" className={`oh-bw-toggle${model.pause ? " is-paused" : ""}`} onClick={() => setOpen(true)}>
          {uiString("War panel")}{model.pause ? ` · ${uiString("Paused")}` : ""}
        </button>
      )}
    </>
  );

  return createPortal(closeButton, document.body);
};

export default BattleSystemWarPanel;
