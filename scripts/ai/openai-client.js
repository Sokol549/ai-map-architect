import { FLOOR_TYPES, PROP_TYPES, THEMES } from "../constants.js";
import { validateAndRepairBlueprint } from "../engine/blueprint-validator.js";

/**
 * Normalize an OpenAI-compatible base URL into a `/chat/completions` endpoint.
 */
export function resolveChatCompletionsUrl(baseUrl) {
  const clean = String(baseUrl || "https://api.openai.com/v1").trim().replace(/\/+$/, "");
  if (clean.endsWith("/chat/completions")) return clean;
  return `${clean}/chat/completions`;
}

/**
 * Extract a JSON object from an LLM response string (handles markdown fences).
 */
export function extractJsonObject(text) {
  if (!text || typeof text !== "string") {
    throw new Error("Empty response from AI provider.");
  }
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // Strip markdown fences if present
    const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
    if (fenceMatch) {
      return JSON.parse(fenceMatch[1].trim());
    }
    const firstBrace = trimmed.indexOf("{");
    const lastBrace = trimmed.lastIndexOf("}");
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    }
    throw new Error("AI response did not contain valid JSON.");
  }
}

function buildSystemPrompt(options) {
  const { gridCols, gridRows, theme, maxLights } = options;
  return [
    "You are an expert tabletop RPG battle map architect for Foundry VTT.",
    "Design a clean, tactically interesting, performance-optimized battle map on an integer grid.",
    "Return ONLY a single valid JSON object matching this exact schema (no prose):",
    "{",
    '  "title": string,',
    `  "theme": one of ${JSON.stringify(Object.values(THEMES).filter((t) => t !== "auto"))},`,
    '  "darkness": number between 0.0 (bright day) and 1.0 (pitch black),',
    `  "gridCols": ${gridCols},`,
    `  "gridRows": ${gridRows},`,
    `  "ambientFloor": one of ${JSON.stringify(FLOOR_TYPES)},`,
    `  "exteriorFill": "void" or one of ${JSON.stringify(FLOOR_TYPES)},`,
    '  "zones": [',
    '    { "id": string, "name": string, "x": int, "y": int, "w": int, "h": int, "kind": "room"|"corridor"|"outdoor"|"courtyard"|"cavern", "floor": floorType, "enclosed": boolean }',
    "  ],",
    '  "openings": [',
    '    { "x1": int, "y1": int, "x2": int, "y2": int, "type": "door"|"secret"|"window"|"archway", "locked": boolean }',
    "  ],",
    '  "lights": [',
    '    { "x": number, "y": number, "bright": number, "dim": number, "color": "#rrggbb", "kind": "torch"|"hearth"|"brazier"|"lantern"|"crystal" }',
    "  ],",
    '  "props": [',
    `    { "type": one of ${JSON.stringify(PROP_TYPES)}, "x": number, "y": number, "w": number, "h": number, "rotation": int }`,
    "  ],",
    '  "water": [ { "x": int, "y": int, "w": int, "h": int } ]',
    "}",
    "",
    "CRITICAL GEOMETRY & PERFORMANCE RULES:",
    `1. All zones must satisfy 0 <= x, 0 <= y, x + w <= ${gridCols}, y + h <= ${gridRows}.`,
    "2. Rooms should share edges cleanly with adjacent corridors or rooms (no awkward 1-cell gaps unless intentional alley).",
    "3. Every opening MUST lie strictly along a horizontal (y1 == y2) or vertical (x1 == x2) wall boundary, with length 1 or 2 grid cells.",
    "4. Every enclosed room MUST have at least one 'door', 'archway', or 'secret' connecting it so no room is unreachable.",
    "5. For outdoor/street/forest maps, set exteriorFill to 'cobble', 'dirt', or 'grass' and place buildings as enclosed 'room' zones with doors and windows; leave streets/clearings unenclosed.",
    "6. For dungeons/crypts, set exteriorFill to 'void' and carve connected 'room' and 'corridor' zones (enclosed: true).",
    `7. Place at most ${maxLights} strategic lights (in grid units: bright 2-4, dim 4-8). Never spam dozens of tiny lights.`,
    "8. Place 8-28 tactical props inside zones for cover, immersion, and combat variety (never blocking doorways).",
    theme && theme !== "auto" ? `9. Required theme: "${theme}".` : "9. Choose the best theme matching the user prompt."
  ].join("\n");
}

/**
 * Request a battle map blueprint from an OpenAI-compatible API.
 */
export async function generateBlueprintWithAI(prompt, config = {}) {
  const endpoint = resolveChatCompletionsUrl(config.apiBaseUrl);
  const apiKey = String(config.apiKey || "").trim();
  const model = String(config.model || "gpt-4o-mini").trim();
  const temperature = Number.isFinite(Number(config.temperature)) ? Number(config.temperature) : 0.7;
  const gridCols = Number(config.gridCols) || 24;
  const gridRows = Number(config.gridRows) || 20;
  const maxLights = Number.isFinite(Number(config.maxLights)) ? Number(config.maxLights) : 12;

  const headers = {
    "Content-Type": "application/json"
  };
  if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }

  const messages = [
    { role: "system", content: buildSystemPrompt({ gridCols, gridRows, theme: config.theme, maxLights }) },
    { role: "user", content: `Create a ${gridCols}x${gridRows} battle map for: ${prompt}` }
  ];

  const fetchImpl = config.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    throw new Error("Fetch API is not available.");
  }

  const makeRequest = async (useJsonFormat) => {
    const body = {
      model,
      messages,
      temperature
    };
    if (useJsonFormat) {
      body.response_format = { type: "json_object" };
    }

    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify(body)
    });

    const rawText = await res.text();
    if (!res.ok) {
      const err = new Error(`AI API error (${res.status}): ${rawText.slice(0, 300)}`);
      err.status = res.status;
      err.responseText = rawText;
      throw err;
    }

    const payload = JSON.parse(rawText);
    const content = payload?.choices?.[0]?.message?.content;
    return extractJsonObject(content);
  };

  let rawBlueprint;
  try {
    rawBlueprint = await makeRequest(true);
  } catch (err) {
    // Fallback for local/custom OpenAI-compatible backends that reject response_format
    if (err.status === 400 && /response_format/i.test(err.responseText || "")) {
      rawBlueprint = await makeRequest(false);
    } else {
      throw err;
    }
  }

  return validateAndRepairBlueprint(rawBlueprint, {
    gridCols,
    gridRows,
    theme: config.theme,
    prompt,
    maxLights,
    darknessOverride: config.darknessOverride
  });
}
