/*! Open Historia — the account of a war, written by the AI when the war ends © 2026 Nicholas Krol, AGPL-3.0-or-later (see LICENSE). */
// One small AI request of the "army" war style: when a war ends, its record
// (runtime/warSummary.js) is given to the model, which writes two to four
// short paragraphs on how the war went and may give the finest generals a
// short title (like "Hero of the Rhine"). Called from the war summary screen
// (GameUI/warSummary.jsx) once per summary; the text is saved in the summary's
// record, so it stays the same when the summary is read again. If no AI
// answers, the facts of the summary stand on their own and no text is saved.
//
// Goes through callAI (Game/AI/main.jsx) like the rest of the game's requests,
// so the player's AI settings, request count and language apply. No world or
// game document is written here.

const clean = (value, most = 4000) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, most);
const number = (value) => Math.round(Number(value) || 0).toLocaleString("en-US");
const list = (value) => (Array.isArray(value) ? value : []);

// The war's record in lines the model can read: its numbers, its places and
// its best generals.
export const warStoryBrief = (summary) => {
  if (!summary || typeof summary !== "object") return "";
  const lines = [];
  const dates = [clean(summary.startedDate, 40), clean(summary.date, 40)].filter(Boolean);
  lines.push(`War: ${clean(summary.title, 160) || "The war"}${dates.length ? ` (${dates.join(" to ")})` : ""}${Number(summary.durationDays) > 0 ? `, lasting about ${number(summary.durationDays)} days` : ""}`);
  lines.push(`Sides: ${list(summary.sides?.[0]).join(", ")} against ${list(summary.sides?.[1]).join(", ")}`);
  for (const row of list(summary.rows)) {
    lines.push([
      `Side ${Number(row.side) === 1 ? "B" : "A"} (${list(row.members).join(", ")}):`,
      `mobilised ${number(row.mobilised)} men`,
      `lost ${number(row.casualties)} men`,
      `still under arms at the end ${number(row.menLeft)}`,
      `battles won ${number(row.battlesWon)}, lost ${number(row.battlesLost)}`,
      ...(row.captured?.length ? [`places taken: ${list(row.captured).join(", ")}`] : ["took no place"]),
      ...(row.capitalsTaken?.length ? [`capitals taken: ${list(row.capitalsTaken).join(", ")}`] : []),
      ...(Number(row.weariness) > 0 ? [`war weariness at the end ${number(row.weariness)} of 100`] : []),
    ].join(" "));
  }
  if (summary.biggestBattle) {
    const battle = summary.biggestBattle;
    lines.push(`Biggest battle: ${clean(battle.name, 120)}${battle.date ? ` (${clean(battle.date, 40)})` : ""}${battle.place ? ` at ${clean(battle.place, 120)}` : ""}, about ${number(battle.men)} men engaged`);
  }
  if (summary.bloodiestDay) lines.push(`Bloodiest day: ${clean(summary.bloodiestDay.date, 40)}, ${number(summary.bloodiestDay.men)} men lost`);
  if (summary.longestSiege) lines.push(`Longest siege: ${clean(summary.longestSiege.city, 120)}${summary.longestSiege.days ? `, ${number(summary.longestSiege.days)} days` : ""}`);
  if (summary.territory === "restored") lines.push("Peace terms: the old borders were restored, every place went back to its owner.");
  else if (summary.territory === "as held") lines.push("Peace terms: the peace kept the ground each side held.");
  else lines.push("Peace terms: no land terms were made.");
  const generals = list(summary.generals);
  if (generals.length) {
    lines.push("Generals (best of each side):");
    for (const general of generals) {
      lines.push(`- ${clean(general.name, 80)} of ${clean(general.country, 80)}${general.armyName ? ` (${clean(general.armyName, 120)})` : ""}: ${number(general.battles)} battles, ${number(general.wins)} won, ${number(general.losses)} lost, ${number(general.menCommanded)} men commanded, caused ${number(general.enemyLost)} enemy losses, its own losses ${number(general.ownLost)}${Number(general.placesTaken) > 0 ? `, took ${number(general.placesTaken)} places` : ""}${general.title ? `; already titled ${clean(general.title, 80)}` : ""}`);
    }
  }
  return lines.join("\n");
};

export const buildWarStorySystemPrompt = ({ language = "" } = {}) => [
  "You write the short history of a war that has just ended, as a careful historian of that age would, for the player's war summary screen.",
  "Write two to four short paragraphs of plain, measured prose telling how the war went: how it began, the fighting on land, where the advantage turned, how it cost each side, and how it ended on the given peace terms.",
  "Use only the facts in the war's record: the sides, the dates, the numbers, the places, the battles, the siege and the generals listed. Do not invent battles, places, causes, battles at sea, rulers or numbers that are not given. Do not change the given numbers.",
  "Name the best generals where they matter and say what they did, using their real records (battles won, losses caused, places taken).",
  "You may also give up to three of the listed generals a short, fitting title of two to five words, like a name history would remember them by (for example, a general who saved a homeland or won a great victory). Only title generals in the list, using their exact name as given; leave out any you have no title for.",
  "Never use game terms or mention rules. Do not call the summary a game, a record or a file: tell it as history.",
  language ? `Write the account and the titles in this language: ${clean(language, 60)}.` : "",
].filter(Boolean).join("\n");

// The output function for the war's account: one flat object.
export const WAR_STORY_TOOL = Object.freeze({
  name: "submit_war_account",
  description: "Submit the short history of how the war went and any titles for its finest generals.",
  schema: {
    type: "object",
    properties: {
      story: { type: "string", description: "Two to four short paragraphs telling how the war went, from the given facts only." },
      titles: {
        type: "array",
        description: "Up to three short titles for generals listed in the record, by their exact name as given.",
        items: {
          type: "object",
          properties: {
            name: { type: "string", description: "The general's exact name as given." },
            title: { type: "string", description: "A short title of two to five words." },
          },
          required: ["name", "title"],
        },
      },
    },
    required: ["story"],
  },
});

// Reads the answer: the story text and the titles that match a general listed
// in the record.
export const readWarStoryAnswer = (answer, summary = null) => {
  if (!answer || typeof answer !== "object") return { text: "", titles: [] };
  const text = clean(answer.story, 6000);
  const known = new Map();
  for (const general of list(summary?.generals)) {
    const name = clean(general?.name, 80);
    if (name) known.set(name.toLowerCase(), name);
  }
  const titles = [];
  const seen = new Set();
  for (const entry of list(answer.titles)) {
    const asked = clean(entry?.name, 80);
    const title = clean(entry?.title, 80);
    const name = known.size ? known.get(asked.toLowerCase()) : asked;
    if (!name || !title || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    titles.push({ name, title });
    if (titles.length >= 3) break;
  }
  return { text, titles };
};

const replyText = (response) => {
  if (typeof response === "string") return response;
  const raw = response?.rawText ?? response?.text ?? "";
  return typeof raw === "string" ? raw : "";
};

// Writes the account of the war. Resolves to { text, titles }; throws when the
// AI cannot answer.
export const generateWarStory = async (summary, { language = "", signal } = {}) => {
  const brief = warStoryBrief(summary);
  if (!brief) throw new Error("There is no war record to write from.");
  const [{ callAI }, { extractJsonPayload, unwrapMimickedToolCall }] = await Promise.all([
    import("./main.jsx"),
    import("./jsonSalvage.js"),
  ]);
  const response = await callAI(
    buildWarStorySystemPrompt({ language }),
    [{ role: "user", parts: [{ text: brief }] }],
    {
      maxTokens: 1400,
      languageMode: "none",
      logLabel: "war story",
      taskKey: "advisor",
      agentKind: "advisor",
      tool: WAR_STORY_TOOL,
      ...(signal ? { signal } : {}),
    },
  );
  const rawText = replyText(response);
  const answer = response?.toolInput ?? unwrapMimickedToolCall(extractJsonPayload(rawText), WAR_STORY_TOOL.name);
  return readWarStoryAnswer(answer, summary);
};
