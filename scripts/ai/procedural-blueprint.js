import { THEMES } from "../constants.js";
import { inferThemeFromPrompt, validateAndRepairBlueprint } from "../engine/blueprint-validator.js";

function createSeededRng(seed) {
  let s = (seed >>> 0) || 42;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Offline procedural battle map generator (works without an API key and as fallback).
 */
export function generateProceduralBlueprint(prompt = "", options = {}) {
  const gridCols = Number(options.gridCols) || 24;
  const gridRows = Number(options.gridRows) || 20;
  const seed = options.seed ?? Date.now();
  const rng = createSeededRng(seed);
  const theme = options.theme && options.theme !== THEMES.AUTO
    ? options.theme
    : inferThemeFromPrompt(prompt);

  let raw;
  if (theme === THEMES.INTERIOR) {
    raw = buildInteriorLayout(gridCols, gridRows, rng, prompt);
  } else if (theme === THEMES.OUTDOOR_CITY) {
    raw = buildOutdoorCityLayout(gridCols, gridRows, rng, prompt);
  } else if (theme === THEMES.FOREST) {
    raw = buildForestCampLayout(gridCols, gridRows, rng, prompt);
  } else {
    raw = buildDungeonOrCryptLayout(gridCols, gridRows, rng, theme, prompt);
  }

  return validateAndRepairBlueprint(raw, {
    gridCols,
    gridRows,
    theme,
    prompt,
    maxLights: options.maxLights ?? 12,
    darknessOverride: options.darknessOverride
  });
}

function buildInteriorLayout(cols, rows, rng, prompt) {
  const pad = 2;
  const mainW = Math.max(8, Math.floor((cols - pad * 2) * 0.62));
  const mainH = Math.max(8, Math.floor((rows - pad * 2) * 0.68));
  const sideW = Math.max(4, cols - pad * 2 - mainW);
  const topSideH = Math.max(4, Math.floor(mainH / 2));
  const botSideH = Math.max(4, mainH - topSideH);

  const zones = [
    { id: "main_hall", name: "Main Hall", x: pad, y: pad, w: mainW, h: mainH, kind: "room", floor: "wood", enclosed: true },
    { id: "kitchen", name: "Kitchen", x: pad + mainW, y: pad, w: sideW, h: topSideH, kind: "room", floor: "flagstone", enclosed: true },
    { id: "storage", name: "Storage", x: pad + mainW, y: pad + topSideH, w: sideW, h: botSideH, kind: "room", floor: "wood_dark", enclosed: true },
    { id: "courtyard", name: "Courtyard", x: 0, y: pad + mainH, w: cols, h: Math.max(2, rows - (pad + mainH)), kind: "outdoor", floor: "cobble", enclosed: false }
  ];

  const doorMainY = pad + mainH;
  const openings = [
    { x1: pad + Math.floor(mainW / 2) - 1, y1: doorMainY, x2: pad + Math.floor(mainW / 2) + 1, y2: doorMainY, type: "door", locked: false },
    { x1: pad + mainW, y1: pad + 1, x2: pad + mainW, y2: pad + 2, type: "door", locked: false },
    { x1: pad + mainW, y1: pad + topSideH + 1, x2: pad + mainW, y2: pad + topSideH + 2, type: "door", locked: true },
    { x1: pad + 2, y1: pad, x2: pad + 4, y2: pad, type: "window" },
    { x1: pad + mainW - 4, y1: pad, x2: pad + mainW - 2, y2: pad, type: "window" }
  ];

  const props = [
    { type: "bar_counter", x: pad + 1, y: pad + 1, w: Math.min(4, mainW - 3), h: 1, rotation: 0 },
    { type: "hearth", x: pad + 1, y: pad + mainH - 2, w: 2, h: 1.5, rotation: 0 },
    { type: "rug", x: pad + Math.floor(mainW / 2) - 2, y: pad + Math.floor(mainH / 2) - 1, w: 4, h: 3, rotation: 0 },
    { type: "table_round", x: pad + 2, y: pad + 4, w: 2, h: 2, rotation: 0 },
    { type: "table_rect", x: pad + mainW - 4, y: pad + 3, w: 2, h: 1.5, rotation: 0 },
    { type: "barrel", x: pad + mainW + 1, y: pad + topSideH + 1, w: 1, h: 1, rotation: 0 },
    { type: "crate", x: pad + mainW + 2, y: pad + topSideH + 1, w: 1, h: 1, rotation: 10 },
    { type: "well", x: cols - 5, y: pad + mainH + 1, w: 2, h: 2, rotation: 0 }
  ];

  if (rng() > 0.35) {
    props.push({ type: "cart", x: 2, y: pad + mainH + 1, w: 3, h: 2, rotation: 0 });
  }

  const lights = [
    { x: pad + mainW / 2, y: pad + mainH / 2, bright: 4, dim: 7, color: "#ffaf59", kind: "chandelier" },
    { x: pad + mainW + sideW / 2, y: pad + topSideH / 2, bright: 2.5, dim: 5, color: "#ff9b42", kind: "hearth" }
  ];

  return {
    title: prompt ? prompt.slice(0, 48) : "Tavern & Courtyard",
    theme: THEMES.INTERIOR,
    darkness: 0.35,
    gridCols: cols,
    gridRows: rows,
    ambientFloor: "wood",
    exteriorFill: "cobble",
    zones,
    openings,
    props,
    lights,
    water: []
  };
}

function buildOutdoorCityLayout(cols, rows, rng, prompt) {
  const b1W = Math.max(5, Math.floor(cols * 0.28));
  const b1H = Math.max(5, Math.floor(rows * 0.35));
  const b2W = Math.max(5, Math.floor(cols * 0.28));
  const b2H = Math.max(5, Math.floor(rows * 0.35));

  const zones = [
    { id: "street", name: "Main Square", x: 0, y: 0, w: cols, h: rows, kind: "outdoor", floor: "cobble", enclosed: false },
    { id: "shop_west", name: "Merchant House", x: 1, y: 1, w: b1W, h: b1H, kind: "room", floor: "wood", enclosed: true },
    { id: "guardhouse", name: "Watch Post", x: cols - b2W - 1, y: rows - b2H - 1, w: b2W, h: b2H, kind: "room", floor: "stone", enclosed: true }
  ];

  const openings = [
    { x1: 1 + Math.floor(b1W / 2), y1: 1 + b1H, x2: 2 + Math.floor(b1W / 2), y2: 1 + b1H, type: "door", locked: false },
    { x1: 1 + b1W, y1: 2, x2: 1 + b1W, y2: 4, type: "window" },
    { x1: cols - b2W - 1, y1: rows - b2H + 1, x2: cols - b2W - 1, y2: rows - b2H + 2, type: "door", locked: false },
    { x1: cols - Math.floor(b2W / 2) - 1, y1: rows - b2H - 1, x2: cols - Math.floor(b2W / 2) + 1, y2: rows - b2H - 1, type: "window" }
  ];

  const midX = Math.floor(cols / 2);
  const midY = Math.floor(rows / 2);
  const props = [
    { type: "fountain", x: midX - 1, y: midY - 1, w: 2.5, h: 2.5, rotation: 0 },
    { type: "stall", x: midX - 5, y: midY - 3, w: 3, h: 2, rotation: 0 },
    { type: "stall", x: midX + 3, y: midY - 4, w: 3, h: 2, rotation: 90 },
    { type: "cart", x: midX - 4, y: midY + 3, w: 3, h: 1.8, rotation: 15 },
    { type: "crate", x: 2, y: rows - 4, w: 1, h: 1, rotation: 0 },
    { type: "barrel", x: 3.2, y: rows - 4, w: 1, h: 1, rotation: 0 },
    { type: "tree", x: cols - 5, y: 2, w: 2.5, h: 2.5, rotation: 0 },
    { type: "table_rect", x: 2, y: 2, w: 2, h: 1, rotation: 0 }
  ];

  if (rng() > 0.5) {
    props.push({ type: "tree", x: 2, y: rows - 7, w: 2.5, h: 2.5, rotation: 0 });
  }

  const lights = [
    { x: midX, y: midY, bright: 4, dim: 8, color: "#ffd896", kind: "lantern" },
    { x: 1 + b1W / 2, y: 1 + b1H / 2, bright: 3, dim: 5, color: "#ffae5c", kind: "lantern" },
    { x: cols - 1 - b2W / 2, y: rows - 1 - b2H / 2, bright: 3, dim: 5, color: "#ff9e44", kind: "torch" }
  ];

  return {
    title: prompt ? prompt.slice(0, 48) : "City Square Ambush",
    theme: THEMES.OUTDOOR_CITY,
    darkness: 0.2,
    gridCols: cols,
    gridRows: rows,
    ambientFloor: "cobble",
    exteriorFill: "cobble",
    zones,
    openings,
    props,
    lights,
    water: []
  };
}

function buildForestCampLayout(cols, rows, rng, prompt) {
  const cabinW = 5;
  const cabinH = 5;
  const midX = Math.floor(cols / 2);
  const midY = Math.floor(rows / 2);

  const zones = [
    { id: "clearing", name: "Forest Clearing", x: 0, y: 0, w: cols, h: rows, kind: "outdoor", floor: "grass", enclosed: false },
    { id: "road", name: "Dirt Trail", x: 0, y: midY - 1, w: cols, h: 3, kind: "outdoor", floor: "dirt", enclosed: false },
    { id: "cabin", name: "Bandit Cabin", x: 3, y: 2, w: cabinW, h: cabinH, kind: "room", floor: "wood", enclosed: true }
  ];

  const openings = [
    { x1: 5, y1: 2 + cabinH, x2: 6, y2: 2 + cabinH, type: "door", locked: false },
    { x1: 3 + cabinW, y1: 4, x2: 3 + cabinW, y2: 5, type: "window" }
  ];

  const props = [
    { type: "campfire", x: midX - 1, y: midY - 1, w: 2, h: 2, rotation: 0 },
    { type: "cart", x: midX + 3, y: midY - 1, w: 3, h: 1.8, rotation: -12 },
    { type: "crate", x: midX + 2, y: midY + 2, w: 1, h: 1, rotation: 0 },
    { type: "barrel", x: midX + 3.5, y: midY + 2, w: 1, h: 1, rotation: 0 },
    { type: "bed", x: 4, y: 3, w: 1.5, h: 2, rotation: 0 },
    { type: "chest", x: 6.5, y: 3, w: 1, h: 1, rotation: 0 }
  ];

  // Scatter cover trees and rocks around the perimeter
  const treeSpots = [
    [1, rows - 4], [cols - 4, 2], [cols - 5, rows - 5],
    [midX - 5, 2], [midX + 4, 2], [4, rows - 5], [cols - 3, midY + 3]
  ];
  for (const [tx, ty] of treeSpots) {
    if (tx + 2.5 < cols && ty + 2.5 < rows) {
      props.push({ type: rng() > 0.25 ? "tree" : "rock", x: tx, y: ty, w: 2.5, h: 2.5, rotation: Math.floor(rng() * 180) });
    }
  }

  return {
    title: prompt ? prompt.slice(0, 48) : "Forest Clearing Camp",
    theme: THEMES.FOREST,
    darkness: 0.3,
    gridCols: cols,
    gridRows: rows,
    ambientFloor: "grass",
    exteriorFill: "grass",
    zones,
    openings,
    props,
    lights: [
      { x: midX, y: midY, bright: 3.5, dim: 7, color: "#ff9033", kind: "campfire" },
      { x: 5.5, y: 4.5, bright: 2.5, dim: 5, color: "#ffb15c", kind: "lantern" }
    ],
    water: [{ x: cols - 6, y: Math.max(0, midY - 6), w: 5, h: 4 }]
  };
}

function buildDungeonOrCryptLayout(cols, rows, rng, theme, prompt) {
  const floor = theme === THEMES.CRYPT ? "flagstone" : "stone";
  const midY = Math.floor(rows / 2);
  const leftW = Math.max(5, Math.floor(cols * 0.26));
  const hallW = Math.max(6, Math.floor(cols * 0.34));
  const corrW = Math.max(2, cols - leftW - hallW - 4);
  const startX = 2;

  const zones = [
    {
      id: "entry_hall",
      name: "Entry Hall",
      x: startX,
      y: Math.max(2, midY - 4),
      w: leftW,
      h: Math.min(8, rows - 4),
      kind: "room",
      floor,
      enclosed: true
    },
    {
      id: "central_corridor",
      name: "Main Corridor",
      x: startX + leftW,
      y: Math.max(2, midY - 1),
      w: corrW,
      h: 3,
      kind: "corridor",
      floor,
      enclosed: true
    },
    {
      id: "sanctum",
      name: theme === THEMES.CRYPT ? "Ritual Crypt" : "Great Chamber",
      x: startX + leftW + corrW,
      y: 2,
      w: hallW,
      h: Math.max(6, rows - 4),
      kind: "room",
      floor: theme === THEMES.CRYPT ? "mosaic" : floor,
      enclosed: true
    }
  ];

  // Add side chamber north of corridor if space allows
  if (midY - 5 >= 2 && corrW >= 3) {
    zones.push({
      id: "side_chamber",
      name: theme === THEMES.CRYPT ? "Ossuary" : "Guard Room",
      x: startX + leftW,
      y: 2,
      w: corrW,
      h: midY - 3,
      kind: "room",
      floor,
      enclosed: true
    });
  }

  // Add secret chamber south of corridor if space allows
  const southY = midY + 2;
  const southH = rows - 2 - southY;
  const hasSecret = southH >= 4 && corrW >= 3;
  if (hasSecret) {
    zones.push({
      id: "secret_vault",
      name: "Secret Vault",
      x: startX + leftW,
      y: southY,
      w: corrW,
      h: southH,
      kind: "room",
      floor: "marble",
      enclosed: true
    });
  }

  const openings = [
    { x1: startX + leftW, y1: midY, x2: startX + leftW, y2: midY + 1, type: "door", locked: false },
    { x1: startX + leftW + corrW, y1: midY, x2: startX + leftW + corrW, y2: midY + 1, type: "door", locked: false }
  ];

  if (hasSecret) {
    openings.push({
      x1: startX + leftW + Math.floor(corrW / 2),
      y1: southY,
      x2: startX + leftW + Math.floor(corrW / 2) + 1,
      y2: southY,
      type: "secret",
      locked: false
    });
  }

  const sanctumX = startX + leftW + corrW;
  const props = [
    { type: "stairs_up", x: startX + 1, y: Math.max(3, midY - 3), w: 2, h: 2, rotation: 0 },
    { type: "brazier", x: startX + leftW - 2, y: midY - 2, w: 1, h: 1, rotation: 0 },
    { type: "pillar", x: sanctumX + 2, y: 4, w: 1.2, h: 1.2, rotation: 0 },
    { type: "pillar", x: sanctumX + 2, y: rows - 5, w: 1.2, h: 1.2, rotation: 0 },
    { type: theme === THEMES.CRYPT ? "altar" : "statue", x: sanctumX + hallW - 3, y: midY - 1, w: 2, h: 2, rotation: 0 }
  ];

  if (theme === THEMES.CRYPT) {
    props.push({ type: "sarcophagus", x: sanctumX + 1.5, y: midY - 1, w: 1.5, h: 2.2, rotation: 0 });
  } else if (rng() > 0.3) {
    props.push({ type: "table_rect", x: sanctumX + 2, y: midY - 1, w: 2.5, h: 1.5, rotation: 0 });
  }

  if (hasSecret) {
    props.push({ type: "chest", x: startX + leftW + 1, y: southY + 1, w: 1.2, h: 1, rotation: 0 });
  }

  const lights = [
    { x: startX + leftW / 2, y: midY + 0.5, bright: 3, dim: 6, color: "#ff9b42", kind: "brazier" },
    { x: sanctumX + hallW / 2, y: midY + 0.5, bright: 4, dim: 8, color: theme === THEMES.CRYPT ? "#63c5ff" : "#ff9b42", kind: "brazier" }
  ];

  return {
    title: prompt ? prompt.slice(0, 48) : (theme === THEMES.CRYPT ? "Ancient Crypt" : "Stone Dungeon"),
    theme,
    darkness: theme === THEMES.CRYPT ? 0.92 : 0.85,
    gridCols: cols,
    gridRows: rows,
    ambientFloor: floor,
    exteriorFill: "void",
    zones,
    openings,
    props,
    lights,
    water: []
  };
}
