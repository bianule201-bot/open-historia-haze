/*! Open Historia — the army commander's talk and battle verdicts, asked of the AI © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// Two small AI requests of the "army" war style:
//
//   generateArmyCommanderReply  what an army's commander answers the player in
//                               the army card (Selection/Armies.jsx). Its army's
//                               real state (men, divisions, order, experience,
//                               last battle) goes in the prompt; the reply is
//                               plain text, a few words in character.
//   decideArmyBattleVerdicts    the verdict of a battle, picked by the AI from
//                               six: Decisive victory, Victory, Pyrrhic victory,
//                               Stalemate, Defeat, Decisive defeat, with one
//                               short line and a summary of how the battle took
//                               place. Called once for new battles after a time
//                               skip; the numbers give a first answer
//                               (runtime/armies.js verdictForNumbers and
//                               battleSummaryFor) until it lands, and if no AI
//                               answers.
//
// Both go through callAI (Game/AI/main.jsx) like the rest of the game's
// requests, so the player's AI settings, request count and language apply. No
// world or game document is written here.

import { VERDICT_LABELS, armyLevel, armyDivisionSummary, armyMen, commanderBonusOf } from "../../runtime/armies.js";

const clean = (value, most = 2000) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);

const DIVISION_WORDS = {
  infantry: "infantry",
  cavalry: "cavalry",
  artillery: "artillery",
  armor: "armour",
  engineer: "engineers",
  support: "support",
};

// What the army is, in lines the model can read: its numbers and state.
const armyBrief = (army) => {
  if (!army || typeof army !== "object") return "";
  const level = armyLevel(army);
  const summary = armyDivisionSummary(army);
  const divisions = Object.entries(summary)
    .map(([type, men]) => `${Number(men).toLocaleString("en-US")} ${DIVISION_WORDS[type] || type}`)
    .join(", ");
  const men = armyMen(army);
  const lines = [
    `Army: ${clean(army.name, 120)}`,
    `Country: ${clean(army.owner, 80)}`,
    `Commander: ${clean(army.commander, 80) || "unnamed"} (experience ${Number(army.commanderXp) || 0} points, +${Math.round((commanderBonusOf(army) - 1) * 100)}% strength)`,
    `Men: ${men.toLocaleString("en-US")} (${divisions || "no divisions"})`,
    ...(army.authorizedMen > men ? [`Mustering: ${men.toLocaleString("en-US")} of ${Number(army.authorizedMen).toLocaleString("en-US")} men raised so far`] : []),
    `Experience: ${level.name} (${level.xp} points)`,
    `Order: ${clean(army.order, 30) || "none"}`,
    `Objective: ${clean(army.objective, 200) || "none set"}`,
    clean(army.status) === "routed"
      ? `Status: routed (the army has just lost a battle, is falling back${clean(army.marchToName) ? ` toward ${clean(army.marchToName)}` : ""} to regroup, and cannot fight or take ground until it recovers)`
      : `Status: ${clean(army.status, 30) || "ready"}`,
  ];
  if (clean(army.regionName)) lines.push(`At: ${clean(army.regionName, 120)}`);
  return lines.join("\n");
};

const buildCommanderSystemPrompt = ({ army, language = "" } = {}) => [
  `You are ${clean(army?.commander, 80) || "the commander"} of the ${clean(army?.name, 120) || "army"} in the service of ${clean(army?.owner, 80) || "your country"}.`,
  "Answer the player, your head of state, as a military commander of this army: proud, practical and brief.",
  "The army's state right now:",
  armyBrief(army),
  "Rules: answer in one to three short sentences, in character. Do not invent numbers or battles not in this state. Do not claim an order has been given unless it is in the state; the player gives orders on the army card. Never use game terms or mention rules.",
  language ? `Write in this language: ${clean(language, 60)}.` : "",
].filter(Boolean).join("\n");

// Pulls the reply text out of what callAI hands back (a string or { rawText }).
const replyText = (response) => {
  if (typeof response === "string") return response;
  const raw = response?.rawText ?? response?.text ?? "";
  return typeof raw === "string" ? raw : "";
};

// The commander's answer to a message. `history` is the earlier talk, oldest
// first: [{ role: "you" | "commander", text }]. Resolves to the reply text;
// throws when the AI cannot answer.
export const generateArmyCommanderReply = async ({ army, message, history = [], language = "", signal } = {}) => {
  const said = clean(message, 1000);
  if (!said) throw new Error("There is nothing to say to the commander.");
  const { callAI } = await import("./main.jsx");
  const turns = (Array.isArray(history) ? history : [])
    .filter((entry) => entry && clean(entry.text))
    .slice(-8)
    .map((entry) => ({
      role: entry.role === "you" ? "user" : "model",
      parts: [{ text: clean(entry.text, 600) }],
    }));
  const response = await callAI(
    buildCommanderSystemPrompt({ army, language }),
    [...turns, { role: "user", parts: [{ text: said }] }],
    {
      maxTokens: 320,
      languageMode: "chat",
      logLabel: "army commander",
      taskKey: "advisor",
      agentKind: "advisor",
      ...(signal ? { signal } : {}),
    },
  );
  const answer = clean(replyText(response), 600);
  if (!answer) throw new Error("The commander gave no answer.");
  return answer;
};

// The output function for battle verdicts: one flat list, one entry a battle
// (no array bounds or made-up keys, which some providers refuse).
const ARMY_VERDICT_TOOL = Object.freeze({
  name: "submit_verdicts",
  description: "Submit the verdict, one short line and a summary of how it went for every battle listed.",
  schema: {
    type: "object",
    properties: {
      verdicts: {
        type: "array",
        description: "One entry per battle, with the battle's id as given.",
        items: {
          type: "object",
          properties: {
            id: { type: "string", description: "The battle's id, as given." },
            label: { type: "string", description: "One of: Decisive victory, Victory, Pyrrhic victory, Stalemate." },
            line: { type: "string", description: "One short line of about 20 words or fewer." },
            summary: { type: "string", description: "A vivid story of how the battle played out, four to six sentences: the opening moves, how the fighting went, the turning point, why the winner won, and what it cost." },
          },
          required: ["id", "label", "line", "summary"],
        },
      },
    },
    required: ["verdicts"],
  },
});

const VICTORY_LABELS = VERDICT_LABELS.filter((label) => !["Defeat", "Decisive defeat"].includes(label));

const sideText = (side, role) => {
  const divisions = (Array.isArray(side?.divisions) ? side.divisions : [])
    .map((division) => `${clean(division.type, 20)} ${Number(division.menBefore) || 0}->${Number(division.menAfter) || 0} (lost ${Number(division.menLost) || 0})`)
    .join(", ");
  return `${role}: ${clean(side?.armyName, 120)} (${clean(side?.country, 60)})${clean(side?.commander, 80) ? `, commander ${clean(side.commander, 80)}` : ""}, ${Number(side?.menBefore) || 0} men before, ${Number(side?.menLost) || 0} lost, ${Number(side?.menAfter) || 0} left${divisions ? `; divisions: ${divisions}` : ""}`;
};

const sharePct = (lost, before) => (Number(before) > 0 ? Math.round(((Number(lost) || 0) / Number(before)) * 100) : 0);

const battleLine = (battle) => {
  const sides = battle?.sides ?? {};
  const a = sides.attacker ?? {};
  const d = sides.defender ?? {};
  const winner = battle?.winner === "defender" ? d : a;
  const loser = battle?.winner === "defender" ? a : d;
  const place = clean(battle?.location?.regionName, 120);
  const ground = clean(battle?.location?.owner, 80);
  const powerRatio = Number(loser?.power) > 0 && Number(winner?.power) > 0 ? Number(winner.power) / Number(loser.power) : null;
  return [
    `id: ${clean(battle?.id, 80)}`,
    `Battle: ${clean(battle?.name, 120)}${battle?.date ? ` (${clean(battle.date, 30)})` : ""}${place ? ` at ${place}` : ""}`,
    sideText(a, "Attacker"),
    sideText(d, "Defender"),
    sideText(winner, "Winner"),
    sideText(loser, "Loser"),
    `Losses: winner ${clean(winner.country, 60)} lost ${Number(winner.menLost) || 0} of ${Number(winner.menBefore) || 0} men (${sharePct(winner.menLost, winner.menBefore)}%); loser ${clean(loser.country, 60)} lost ${Number(loser.menLost) || 0} of ${Number(loser.menBefore) || 0} men (${sharePct(loser.menLost, loser.menBefore)}%)`,
    `Ground: ${ground || "not known"}; defender on its own ground: ${ground && clean(d.country, 60).toLowerCase() === ground.toLowerCase() ? "yes" : "no"}; attacker on its own ground: ${ground && clean(a.country, 60).toLowerCase() === ground.toLowerCase() ? "yes" : "no"}`,
    `Numbers check: the winner lost ${sharePct(winner.menLost, winner.menBefore)}% of its own men; the loser lost ${sharePct(loser.menLost, loser.menBefore)}% of its men${powerRatio != null ? `; the winner's battle power was ${powerRatio.toFixed(2)} times the loser's` : ""}`,
  ].join(" | ");
};

const buildVerdictSystemPrompt = ({ language = "" } = {}) => [
  "You judge how a battle ended from its numbers and report the verdict.",
  "For each battle pick exactly one label for the winner's side, and make it agree with the battle's real losses and ground as given in its line:",
  "- Decisive victory: the enemy was broken and the winner paid little: only when the winner's battle power was at least 1.55 times the loser's and the winner lost 16% of its men or less.",
  "- Victory: a clear win, the enemy gave way.",
  "- Pyrrhic victory: the winner held the field but paid very heavily for its own army: only when the winner lost at least 25% of its own men, or lost at least as many men in number as the loser AND at least 15% of its own men.",
  "- Stalemate: both sides were worn down and neither gained: only when the winner's battle power was at most 1.12 times the loser's, the loser lost over 20% of its men, and the loser did not lose much more men than the winner (its loss share was no more than 12 points higher). A beaten side that lost far more of its men than the winner gave way, so that fight is a Victory, not a Stalemate.",
  "A big army that loses more men in number than a tiny beaten army, but only a small share of its own men (16% or less), has won a Decisive victory or a Victory, not a Pyrrhic victory.",
  "Never call a costly win a Decisive victory or a Victory; never call a plain or overwhelming win a Pyrrhic victory.",
  "Then write the verdict's line: one short line for the players, in plain words, about 20 words or fewer. Never call a battle a defeat for the winner.",
  "For each battle also write summary: a vivid account of how the battle played out, four to six sentences, told as a story and not as a list of losses. Tell how it opened (guns, horse, foot), how the fighting went back and forth, where the line held or broke, the turning point, how the winning commander used his men, why the winner won (numbers, training, experience, commander, ground) and what it cost.",
  "Follow the battle's own facts exactly. A side fights on its own ground only when the Ground line says so for it: do not say a side fought on its own ground, defended its homeland or had the ground's advantage unless the Ground line confirms it. Quote only the losses in the Losses line and the numbers in the side lines; do not change them or make up others.",
  "Make each battle's summary fresh and different in wording from the others. Use only the battle's own numbers, names, commanders, divisions, place, ground and whether a side had more men, better troops or more experience; do not invent units, events or numbers.",
  language ? `Write the lines in this language: ${clean(language, 60)}.` : "",
].filter(Boolean).join("\n");

// Reads the verdict answer: { [battleId]: { label, line } } for valid entries.
const readVerdictAnswer = (answer) => {
  const out = {};
  const entries = Array.isArray(answer?.verdicts) ? answer.verdicts : [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const id = clean(entry.id, 80);
    const label = VICTORY_LABELS.includes(clean(entry.label, 40)) ? clean(entry.label, 40) : "";
    const line = clean(entry.line, 240);
    const summary = clean(entry.summary, 900);
    if (!id || !label) continue;
    out[id] = { label, line, summary, by: "ai" };
  }
  return out;
};

// Asks the AI for the verdict of each battle. Resolves to { [battleId]: { label,
// line } }; throws when the AI cannot answer.
export const decideArmyBattleVerdicts = async (battles, { language = "", signal } = {}) => {
  const list = (Array.isArray(battles) ? battles : []).filter((battle) => clean(battle?.id));
  if (!list.length) return {};
  const [{ callAI }, { extractJsonPayload, unwrapMimickedToolCall }] = await Promise.all([
    import("./main.jsx"),
    import("./jsonSalvage.js"),
  ]);
  const response = await callAI(
    buildVerdictSystemPrompt({ language }),
    [{ role: "user", parts: [{ text: list.map(battleLine).join("\n") }] }],
    {
      maxTokens: 1800,
      languageMode: "none",
      logLabel: "army battle verdicts",
      taskKey: "advisor",
      agentKind: "advisor",
      tool: ARMY_VERDICT_TOOL,
      ...(signal ? { signal } : {}),
    },
  );
  const rawText = replyText(response);
  const answer = response?.toolInput ?? unwrapMimickedToolCall(extractJsonPayload(rawText), ARMY_VERDICT_TOOL.name);
  return readVerdictAnswer(answer);
};
