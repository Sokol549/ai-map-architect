import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { THEMES, IMAGE_API_MODES } from "../scripts/constants.js";
import { inferThemeFromPrompt, validateAndRepairBlueprint } from "../scripts/engine/blueprint-validator.js";
import { buildOptimizedWalls } from "../scripts/engine/wall-optimizer.js";
import { generateProceduralBlueprint } from "../scripts/ai/procedural-blueprint.js";
import {
  extractJsonObject,
  generateBlueprintWithAI,
  resolveChatCompletionsUrl
} from "../scripts/ai/openai-client.js";
import {
  buildStrictImagePrompt,
  extractImagePayload,
  generateMapImageWithAI,
  resolveEffectiveImageMode,
  resolveImageEndpoint,
  selectImageApiSize
} from "../scripts/ai/image-client.js";
import { buildFoundryLights } from "../scripts/engine/scene-builder.js";

test("inferThemeFromPrompt detects Russian and English biomes", () => {
  assert.equal(inferThemeFromPrompt("Мрачный склеп некроманта"), THEMES.CRYPT);
  assert.equal(inferThemeFromPrompt("Таверна у дороги с камином"), THEMES.INTERIOR);
  assert.equal(inferThemeFromPrompt("Уличная площадь города и рынок"), THEMES.OUTDOOR_CITY);
  assert.equal(inferThemeFromPrompt("Лесной лагерь разбойников"), THEMES.FOREST);
  assert.equal(inferThemeFromPrompt("Dark stone dungeon"), THEMES.DUNGEON);
});

test("validateAndRepairBlueprint connects adjacent enclosed rooms and caps lights", () => {
  const raw = {
    title: "Test Keep",
    theme: "dungeon",
    gridCols: 20,
    gridRows: 16,
    zones: [
      { id: "r1", x: 2, y: 2, w: 6, h: 6, kind: "room", enclosed: true },
      { id: "r2", x: 8, y: 2, w: 6, h: 6, kind: "room", enclosed: true }
    ],
    openings: [],
    lights: [
      { x: 4, y: 4, bright: 3, dim: 6 },
      { x: 4.5, y: 4.5, bright: 3, dim: 6 }, // too close -> deduplicated
      { x: 11, y: 5, bright: 3, dim: 6 },
      { x: 15, y: 12, bright: 3, dim: 6 }
    ],
    props: [{ type: "table_rect", x: 50, y: 50, w: 2, h: 2 }] // clamped inside grid
  };

  const bp = validateAndRepairBlueprint(raw, { maxLights: 2 });
  assert.equal(bp.openings.length >= 1, true, "Validator should insert a door between adjacent sealed rooms");
  assert.equal(bp.lights.length, 2, "Lights should be deduplicated and capped at maxLights=2");
  assert.ok(bp.props[0].x <= bp.gridCols - bp.props[0].w);
  assert.ok(bp.props[0].y <= bp.gridRows - bp.props[0].h);
});

test("buildOptimizedWalls merges collinear walls and avoids duplicates", () => {
  const bp = validateAndRepairBlueprint({
    title: "Single Room",
    theme: "dungeon",
    gridCols: 16,
    gridRows: 12,
    zones: [
      { id: "hall", x: 2, y: 2, w: 8, h: 6, kind: "room", enclosed: true }
    ],
    openings: [
      { x1: 5, y1: 8, x2: 6, y2: 8, type: "door" },
      { x1: 2, y1: 4, x2: 2, y2: 5, type: "window" }
    ],
    lights: []
  });

  const { foundryWalls, visualSegments } = buildOptimizedWalls(bp, 100);
  // Top (1) + Right (1) + Bottom split by door (2) + Left split by window (2) + Door (1) + Window (1) = 8 walls total!
  assert.equal(foundryWalls.length, 8);
  assert.equal(visualSegments.filter((s) => s.type === "door").length, 1);
  assert.equal(visualSegments.filter((s) => s.type === "window").length, 1);

  const doorWall = foundryWalls.find((w) => w.door === 1);
  assert.deepEqual(doorWall.c, [500, 800, 600, 800]);

  const windowWall = foundryWalls.find((w) => w.sight === 0 && w.light === 0 && w.move === 20);
  assert.deepEqual(windowWall.c, [200, 400, 200, 500]);
});

test("buildOptimizedWalls leaves archway openings passable without WallDocument", () => {
  const bp = validateAndRepairBlueprint({
    theme: "dungeon",
    gridCols: 16,
    gridRows: 12,
    zones: [
      { id: "a", x: 2, y: 2, w: 4, h: 4, kind: "room", enclosed: true },
      { id: "b", x: 6, y: 2, w: 4, h: 4, kind: "corridor", enclosed: true }
    ],
    openings: [
      { x1: 6, y1: 3, x2: 6, y2: 5, type: "archway" }
    ]
  });

  const { foundryWalls } = buildOptimizedWalls(bp, 100);
  // Shared vertical wall at x=6 (y=2..6) has archway at y=3..5 -> splits into [600,200,600,300] and [600,500,600,600], no door!
  const sharedArchWall = foundryWalls.some((w) => w.c[0] === 600 && w.c[2] === 600 && w.c[1] === 300 && w.c[3] === 500);
  assert.equal(sharedArchWall, false);
});

test("generateProceduralBlueprint produces valid maps for all themes", () => {
  for (const theme of [THEMES.DUNGEON, THEMES.INTERIOR, THEMES.CRYPT, THEMES.OUTDOOR_CITY, THEMES.FOREST]) {
    const bp = generateProceduralBlueprint("Test map", { theme, gridCols: 24, gridRows: 20, maxLights: 10, seed: 123 });
    const walls = buildOptimizedWalls(bp, 100);
    assert.ok(bp.zones.length >= 2);
    assert.ok(bp.lights.length <= 10);
    assert.ok(walls.foundryWalls.length > 0 && walls.foundryWalls.length < 80);
  }
});

test("openai-client URL resolution, JSON extraction, and response_format fallback", async () => {
  assert.equal(resolveChatCompletionsUrl("https://api.openai.com/v1/"), "https://api.openai.com/v1/chat/completions");
  assert.equal(resolveChatCompletionsUrl("http://localhost:11434/v1/chat/completions"), "http://localhost:11434/v1/chat/completions");

  const parsed = extractJsonObject("```json\n{\"title\":\"Crypt\"}\n```");
  assert.equal(parsed.title, "Crypt");

  let calls = 0;
  const mockFetch = async (_url, init) => {
    calls++;
    const reqBody = JSON.parse(init.body);
    if (calls === 1 && reqBody.response_format) {
      return {
        ok: false,
        status: 400,
        text: async () => "Unsupported parameter: response_format"
      };
    }
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({
              title: "AI Tavern",
              theme: "interior",
              gridCols: 20,
              gridRows: 16,
              zones: [{ id: "hall", x: 2, y: 2, w: 10, h: 8, kind: "room", floor: "wood", enclosed: true }],
              openings: [{ x1: 6, y1: 10, x2: 8, y2: 10, type: "door" }],
              lights: [{ x: 7, y: 6, bright: 3, dim: 6, color: "#ffaa44" }],
              props: [{ type: "bar_counter", x: 3, y: 3, w: 4, h: 1, rotation: 0 }]
            })
          }
        }]
      })
    };
  };

  const bp = await generateBlueprintWithAI("Cozy tavern", {
    apiBaseUrl: "http://localhost:11434/v1",
    model: "qwen2.5:14b",
    gridCols: 20,
    gridRows: 16,
    fetchImpl: mockFetch
  });

  assert.equal(calls, 2, "Should retry without response_format on 400 error");
  assert.equal(bp.title, "AI Tavern");
  assert.equal(bp.lights.length, 1);
});

test("buildFoundryLights scales radii by gridDistance and keeps animation off by default", () => {
  const lights = buildFoundryLights(
    { lights: [{ x: 5, y: 4, bright: 3, dim: 6, color: "#ff9933", alpha: 0.45 }] },
    100,
    5,
    { lightAnimation: false }
  );
  assert.equal(lights.length, 1);
  assert.equal(lights[0].x, 500);
  assert.equal(lights[0].y, 400);
  assert.equal(lights[0].config.bright, 15);
  assert.equal(lights[0].config.dim, 30);
  assert.equal(lights[0].config.animation.type, null);
});

test("module.json and localization JSON files are valid", () => {
  const root = path.resolve(import.meta.dirname, "..");
  const manifest = JSON.parse(fs.readFileSync(path.join(root, "module.json"), "utf8"));
  const ru = JSON.parse(fs.readFileSync(path.join(root, "lang", "ru.json"), "utf8"));
  const en = JSON.parse(fs.readFileSync(path.join(root, "lang", "en.json"), "utf8"));

  assert.equal(manifest.id, "ai-map-architect");
  assert.equal(manifest.compatibility.verified, "14");
  assert.ok(ru.AMA?.WindowTitle);
  assert.ok(en.AMA?.WindowTitle);
  assert.ok(ru.AMA?.Notice?.TwoModelPipeline);
  assert.ok(en.AMA?.Notice?.TwoModelPipeline);
});

test("image-client builds strict orthographic prompt and picks correct aspect ratio & endpoints", () => {
  assert.equal(selectImageApiSize(24, 24), "1024x1024");
  assert.equal(selectImageApiSize(30, 18), "1536x1024");
  assert.equal(selectImageApiSize(16, 28), "1024x1536");

  assert.equal(
    resolveImageEndpoint("https://api.openai.com/v1/", IMAGE_API_MODES.IMAGES_EDITS),
    "https://api.openai.com/v1/images/edits"
  );
  assert.equal(
    resolveImageEndpoint("https://openrouter.ai/api/v1", IMAGE_API_MODES.CHAT_MULTIMODAL),
    "https://openrouter.ai/api/v1/chat/completions"
  );
  assert.equal(
    resolveEffectiveImageMode(IMAGE_API_MODES.AUTO, "https://openrouter.ai/api/v1", "google/gemini-2.5-flash-image-preview"),
    IMAGE_API_MODES.CHAT_MULTIMODAL
  );
  assert.equal(
    resolveEffectiveImageMode(IMAGE_API_MODES.AUTO, "https://api.openai.com/v1", "gpt-image-1"),
    IMAGE_API_MODES.IMAGES_EDITS
  );

  const bp = generateProceduralBlueprint("Таверна", { theme: THEMES.INTERIOR, gridCols: 24, gridRows: 20, seed: 1 });
  const prompt = buildStrictImagePrompt(bp, "Таверна с камином", "Forgotten Adventures watercolor");
  assert.match(prompt, /90-degree flat orthographic top-down/i);
  assert.match(prompt, /PRESERVE EXACTLY/i);
  assert.match(prompt, /Forgotten Adventures watercolor/);
});

test("image-client supports OpenAI /images/edits and OpenRouter multimodal chat responses", async () => {
  const bp = generateProceduralBlueprint("Dungeon", { theme: THEMES.DUNGEON, gridCols: 20, gridRows: 20, seed: 2 });
  const refBlob = new Blob([new Uint8Array([137, 80, 78, 71])], { type: "image/png" });

  // 1. OpenAI /images/edits mock
  let capturedUrl = "";
  const editRes = await generateMapImageWithAI(bp, refBlob, {
    imageApiBaseUrl: "https://api.openai.com/v1",
    imageApiKey: "sk-test",
    imageModel: "gpt-image-1",
    fetchImpl: async (url, init) => {
      capturedUrl = url;
      assert.ok(init.body instanceof FormData);
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ data: [{ b64_json: "QUJDRA==" }] })
      };
    }
  });
  assert.equal(capturedUrl, "https://api.openai.com/v1/images/edits");
  assert.equal(editRes.kind, "base64");
  assert.equal(editRes.data, "QUJDRA==");

  // 2. OpenRouter multimodal /chat/completions mock
  const chatRes = await generateMapImageWithAI(bp, refBlob, {
    imageApiBaseUrl: "https://openrouter.ai/api/v1",
    imageApiKey: "or-test",
    imageModel: "google/gemini-2.5-flash-image-preview",
    fetchImpl: async (url, init) => {
      assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
      const body = JSON.parse(init.body);
      assert.deepEqual(body.modalities, ["image", "text"]);
      assert.equal(body.messages[0].content[1].type, "image_url");
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({
          choices: [{
            message: {
              images: [{ image_url: { url: "data:image/png;base64,WVlZWQ==" } }]
            }
          }]
        })
      };
    }
  });
  assert.equal(chatRes.kind, "dataUrl");
  assert.equal(chatRes.url, "data:image/png;base64,WVlZWQ==");

  // 3. Extract payload variants
  assert.equal(
    extractImagePayload({ choices: [{ message: { content: "![map](https://example.com/map.png)" } }] }).url,
    "https://example.com/map.png"
  );
});
