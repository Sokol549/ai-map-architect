import {
  FLOOR_TYPES,
  OPENING_TYPES,
  PROP_TYPES,
  THEME_DEFAULTS,
  THEMES
} from "../constants.js";

const VALID_THEMES = new Set([
  THEMES.DUNGEON,
  THEMES.INTERIOR,
  THEMES.CRYPT,
  THEMES.OUTDOOR_CITY,
  THEMES.FOREST
]);

function clampInt(val, min, max, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function clampFloat(val, min, max, fallback) {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

/**
 * Infer theme from prompt text when theme === "auto" or invalid.
 * @param {string} prompt
 * @returns {string}
 */
export function inferThemeFromPrompt(prompt = "") {
  const lower = String(prompt).toLowerCase();
  if (/(склеп|гробниц|катакомб|некромант|кладбищ|crypt|tomb|ossuary)/i.test(lower)) {
    return THEMES.CRYPT;
  }
  if (/(лес|поляна|лагерь|роща|тропа|хижина|forest|camp|woods|clearing)/i.test(lower)) {
    return THEMES.FOREST;
  }
  if (/(улиц|площад|город|рынок|засада|переулок|port|city|street|market|alley|town)/i.test(lower)) {
    return THEMES.OUTDOOR_CITY;
  }
  if (/(таверн|трактир|особняк|замок|дом|храм|библиотек|кузниц|интерьер|tavern|inn|manor|house|temple|shop)/i.test(lower)) {
    return THEMES.INTERIOR;
  }
  return THEMES.DUNGEON;
}

/**
 * Normalize and validate a raw AI or procedural map blueprint.
 * Repairs out-of-bounds shapes, merges/caps lights, and ensures room connectivity.
 *
 * @param {object} raw
 * @param {object} [options]
 * @param {number} [options.gridCols=24]
 * @param {number} [options.gridRows=20]
 * @param {string} [options.theme="auto"]
 * @param {string} [options.prompt=""]
 * @param {number} [options.maxLights=12]
 * @param {number|null} [options.darknessOverride=null]
 * @returns {object}
 */
export function validateAndRepairBlueprint(raw, options = {}) {
  const gridCols = clampInt(raw?.gridCols ?? options.gridCols, 10, 60, 24);
  const gridRows = clampInt(raw?.gridRows ?? options.gridRows, 10, 60, 20);

  let theme = raw?.theme;
  if (!VALID_THEMES.has(theme)) {
    theme = VALID_THEMES.has(options.theme)
      ? options.theme
      : inferThemeFromPrompt(options.prompt || raw?.title || "");
  }

  const themeCfg = THEME_DEFAULTS[theme] ?? THEME_DEFAULTS.dungeon;
  const title = typeof raw?.title === "string" && raw.title.trim()
    ? raw.title.trim().slice(0, 80)
    : "AI Generated Map";

  const darkness = options.darknessOverride !== null && options.darknessOverride !== undefined
    ? clampFloat(options.darknessOverride, 0, 1, themeCfg.defaultDarkness)
    : clampFloat(raw?.darkness, 0, 1, themeCfg.defaultDarkness);

  const exteriorFill = raw?.exteriorFill === "void" || FLOOR_TYPES.includes(raw?.exteriorFill)
    ? raw.exteriorFill
    : themeCfg.exteriorFill;

  const ambientFloor = FLOOR_TYPES.includes(raw?.ambientFloor)
    ? raw.ambientFloor
    : themeCfg.ambientFloor;

  const zones = normalizeZones(raw?.zones, gridCols, gridRows, theme, ambientFloor);
  const openings = normalizeOpenings(raw?.openings, gridCols, gridRows);
  ensureZoneConnectivity(zones, openings, gridCols, gridRows, theme);

  const water = normalizeWater(raw?.water, gridCols, gridRows);
  const props = normalizeProps(raw?.props, gridCols, gridRows);
  const maxLights = clampInt(options.maxLights, 0, 32, 12);
  const lights = optimizeLights(raw?.lights, zones, props, gridCols, gridRows, maxLights);

  return {
    title,
    theme,
    darkness,
    gridCols,
    gridRows,
    ambientFloor,
    exteriorFill,
    zones,
    openings,
    water,
    props,
    lights
  };
}

function normalizeZones(rawZones, gridCols, gridRows, theme, ambientFloor) {
  const list = Array.isArray(rawZones) ? rawZones : [];
  const zones = [];
  const seenIds = new Set();

  for (let i = 0; i < list.length; i++) {
    const z = list[i];
    if (!z || typeof z !== "object") continue;

    const minSize = z.kind === "corridor" ? 1 : 2;
    const x = clampInt(z.x, 0, gridCols - minSize, 0);
    const y = clampInt(z.y, 0, gridRows - minSize, 0);
    const w = clampInt(z.w, minSize, gridCols - x, minSize);
    const h = clampInt(z.h, minSize, gridRows - y, minSize);

    let id = typeof z.id === "string" && z.id.trim() ? z.id.trim() : `zone_${i + 1}`;
    while (seenIds.has(id)) id = `${id}_${i + 1}`;
    seenIds.add(id);

    const kind = ["room", "corridor", "outdoor", "courtyard", "cavern"].includes(z.kind)
      ? z.kind
      : "room";

    const isOpenAir = kind === "outdoor" || kind === "courtyard";
    const enclosed = typeof z.enclosed === "boolean" ? z.enclosed : !isOpenAir;
    const floor = FLOOR_TYPES.includes(z.floor) ? z.floor : ambientFloor;

    zones.push({
      id,
      name: typeof z.name === "string" && z.name.trim() ? z.name.trim() : id,
      x,
      y,
      w,
      h,
      kind,
      floor,
      enclosed
    });
  }

  if (zones.length === 0) {
    zones.push({
      id: "main_chamber",
      name: "Main Area",
      x: 2,
      y: 2,
      w: Math.max(4, gridCols - 4),
      h: Math.max(4, gridRows - 4),
      kind: theme === THEMES.FOREST || theme === THEMES.OUTDOOR_CITY ? "outdoor" : "room",
      floor: ambientFloor,
      enclosed: !(theme === THEMES.FOREST || theme === THEMES.OUTDOOR_CITY)
    });
  }

  return zones;
}

function normalizeOpenings(rawOpenings, gridCols, gridRows) {
  const list = Array.isArray(rawOpenings) ? rawOpenings : [];
  const openings = [];

  for (const op of list) {
    if (!op || typeof op !== "object") continue;
    let x1 = clampInt(op.x1, 0, gridCols, 0);
    let y1 = clampInt(op.y1, 0, gridRows, 0);
    let x2 = clampInt(op.x2, 0, gridCols, x1);
    let y2 = clampInt(op.y2, 0, gridRows, y1);

    // Snap diagonal openings to nearest axis-aligned grid edge
    if (x1 !== x2 && y1 !== y2) {
      if (Math.abs(x2 - x1) >= Math.abs(y2 - y1)) {
        y2 = y1;
      } else {
        x2 = x1;
      }
    }

    if (x1 === x2 && y1 === y2) continue;

    // Normalize direction and clamp length to max 3 grid squares
    if (y1 === y2) {
      if (x1 > x2) [x1, x2] = [x2, x1];
      x2 = Math.min(gridCols, x1 + Math.min(3, x2 - x1));
    } else {
      if (y1 > y2) [y1, y2] = [y2, y1];
      y2 = Math.min(gridRows, y1 + Math.min(3, y2 - y1));
    }

    const type = OPENING_TYPES.includes(op.type) ? op.type : "door";
    openings.push({
      x1,
      y1,
      x2,
      y2,
      type,
      locked: Boolean(op.locked)
    });
  }

  return openings;
}

/**
 * Find shared boundary segments between two axis-aligned rectangles.
 */
function findSharedBoundary(a, b) {
  // Vertical shared edge (a right == b left or vice versa)
  if (a.x + a.w === b.x || b.x + b.w === a.x) {
    const x = a.x + a.w === b.x ? b.x : a.x;
    const yStart = Math.max(a.y, b.y);
    const yEnd = Math.min(a.y + a.h, b.y + b.h);
    if (yEnd - yStart >= 1) {
      const mid = Math.floor((yStart + yEnd) / 2);
      return { x1: x, y1: mid, x2: x, y2: mid + 1 };
    }
  }
  // Horizontal shared edge
  if (a.y + a.h === b.y || b.y + b.h === a.y) {
    const y = a.y + a.h === b.y ? b.y : a.y;
    const xStart = Math.max(a.x, b.x);
    const xEnd = Math.min(a.x + a.w, b.x + b.w);
    if (xEnd - xStart >= 1) {
      const mid = Math.floor((xStart + xEnd) / 2);
      return { x1: mid, y1: y, x2: mid + 1, y2: y };
    }
  }
  return null;
}

function openingTouchesEdge(op, edge) {
  return !(op.x2 <= edge.x1 || op.x1 >= edge.x2) && op.y1 === op.y2 && edge.y1 === edge.y2 && op.y1 === edge.y1
    || !(op.y2 <= edge.y1 || op.y1 >= edge.y2) && op.x1 === op.x2 && edge.x1 === edge.x2 && op.x1 === edge.x1;
}

function hasOpeningBetween(a, b, openings) {
  // Vertical shared edge
  if (a.x + a.w === b.x || b.x + b.w === a.x) {
    const x = a.x + a.w === b.x ? b.x : a.x;
    const yStart = Math.max(a.y, b.y);
    const yEnd = Math.min(a.y + a.h, b.y + b.h);
    return openings.some((op) =>
      op.type !== "window" &&
      op.x1 === x && op.x2 === x &&
      Math.max(op.y1, yStart) < Math.min(op.y2, yEnd)
    );
  }
  // Horizontal shared edge
  if (a.y + a.h === b.y || b.y + b.h === a.y) {
    const y = a.y + a.h === b.y ? b.y : a.y;
    const xStart = Math.max(a.x, b.x);
    const xEnd = Math.min(a.x + a.w, b.x + b.w);
    return openings.some((op) =>
      op.type !== "window" &&
      op.y1 === y && op.y2 === y &&
      Math.max(op.x1, xStart) < Math.min(op.x2, xEnd)
    );
  }
  return false;
}

/**
 * Ensure enclosed rooms aren't sealed off when adjacent to another zone.
 * For open-air themes, ensure every enclosed room has at least one door/archway out.
 */
function ensureZoneConnectivity(zones, openings, gridCols, gridRows, theme) {
  const enclosedZones = zones.filter((z) => z.enclosed);
  if (enclosedZones.length === 0) return;

  // Build adjacency graph among all zones that touch
  const parent = new Map(zones.map((z) => [z.id, z.id]));
  const find = (id) => {
    while (parent.get(id) !== id) id = parent.get(id);
    return id;
  };
  const union = (a, b) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };

  for (let i = 0; i < zones.length; i++) {
    for (let j = i + 1; j < zones.length; j++) {
      const a = zones[i];
      const b = zones[j];
      if (!a.enclosed && !b.enclosed) {
        union(a.id, b.id);
        continue;
      }
      if (hasOpeningBetween(a, b, openings)) {
        union(a.id, b.id);
      }
    }
  }

  // Connect adjacent touching zones that aren't connected yet
  for (let i = 0; i < zones.length; i++) {
    for (let j = i + 1; j < zones.length; j++) {
      const a = zones[i];
      const b = zones[j];
      if (find(a.id) === find(b.id)) continue;
      const edge = findSharedBoundary(a, b);
      if (edge && !openings.some((op) => openingTouchesEdge(op, edge))) {
        const isCorridorLink = a.kind === "corridor" && b.kind === "corridor";
        openings.push({
          ...edge,
          type: isCorridorLink ? "archway" : "door",
          locked: false
        });
        union(a.id, b.id);
      }
    }
  }

  // In outdoor/interior maps, ensure isolated enclosed buildings have an exterior door
  if (theme === THEMES.INTERIOR || theme === THEMES.OUTDOOR_CITY || theme === THEMES.FOREST) {
    for (const z of enclosedZones) {
      const hasAnyDoor = openings.some((op) => {
        if (op.type === "window") return false;
        const onTopBottom = (op.y1 === z.y || op.y1 === z.y + z.h) && op.x1 >= z.x && op.x2 <= z.x + z.w;
        const onLeftRight = (op.x1 === z.x || op.x1 === z.x + z.w) && op.y1 >= z.y && op.y2 <= z.y + z.h;
        return onTopBottom || onLeftRight;
      });
      if (!hasAnyDoor) {
        const doorX = Math.min(gridCols - 1, z.x + Math.floor(z.w / 2));
        const doorY = z.y + z.h <= gridRows ? z.y + z.h : z.y;
        openings.push({ x1: doorX, y1: doorY, x2: doorX + 1, y2: doorY, type: "door", locked: false });
      }
    }
  }
}

function normalizeWater(rawWater, gridCols, gridRows) {
  const list = Array.isArray(rawWater) ? rawWater : [];
  const water = [];
  for (const w of list) {
    if (!w || typeof w !== "object") continue;
    const x = clampInt(w.x, 0, gridCols - 1, 0);
    const y = clampInt(w.y, 0, gridRows - 1, 0);
    const width = clampInt(w.w, 1, gridCols - x, 2);
    const height = clampInt(w.h, 1, gridRows - y, 2);
    water.push({ x, y, w: width, h: height });
  }
  return water;
}

function normalizeProps(rawProps, gridCols, gridRows) {
  const list = Array.isArray(rawProps) ? rawProps : [];
  const props = [];
  for (const p of list) {
    if (!p || typeof p !== "object") continue;
    const type = PROP_TYPES.includes(p.type) ? p.type : "crate";
    const w = clampFloat(p.w, 0.5, 6, 1);
    const h = clampFloat(p.h, 0.5, 6, 1);
    const x = clampFloat(p.x, 0, Math.max(0, gridCols - w), 0);
    const y = clampFloat(p.y, 0, Math.max(0, gridRows - h), 0);
    const rotation = clampInt(p.rotation, 0, 359, 0);
    props.push({ type, x, y, w, h, rotation });
  }
  return props;
}

/**
 * Deduplicate lights within 1.8 grid units of each other and cap total count
 * to keep Foundry's WebGL dynamic lighting super fast.
 */
function optimizeLights(rawLights, zones, props, gridCols, gridRows, maxLights) {
  if (maxLights <= 0) return [];
  const list = Array.isArray(rawLights) ? [...rawLights] : [];

  // Add automatic warm lights for hearths, braziers, and campfires if missing
  for (const p of props) {
    if (p.type === "hearth" || p.type === "brazier" || p.type === "campfire") {
      list.push({
        x: p.x + p.w / 2,
        y: p.y + p.h / 2,
        bright: p.type === "hearth" ? 3 : 2.5,
        dim: p.type === "hearth" ? 6 : 5,
        color: "#ff9b42",
        kind: p.type
      });
    }
  }

  // Fallback light if dungeon has no lights at all
  if (list.length === 0 && zones.length > 0) {
    const first = zones[0];
    list.push({
      x: first.x + first.w / 2,
      y: first.y + first.h / 2,
      bright: 3,
      dim: 6,
      color: "#ffb469",
      kind: "torch"
    });
  }

  const accepted = [];
  for (const l of list) {
    if (!l || typeof l !== "object") continue;
    const x = clampFloat(l.x, 0.5, gridCols - 0.5, gridCols / 2);
    const y = clampFloat(l.y, 0.5, gridRows - 0.5, gridRows / 2);
    const bright = clampFloat(l.bright, 0.5, 12, 2.5);
    const dim = clampFloat(l.dim, bright, 20, Math.max(bright * 2, 5));
    const color = typeof l.color === "string" && /^#[0-9a-fA-F]{6}$/.test(l.color)
      ? l.color
      : "#ffaa55";

    const tooClose = accepted.some((other) => {
      const dx = other.x - x;
      const dy = other.y - y;
      return Math.hypot(dx, dy) < 2.2;
    });
    if (tooClose) continue;

    accepted.push({
      x,
      y,
      bright,
      dim,
      color,
      alpha: clampFloat(l.alpha, 0.1, 0.85, 0.45),
      kind: typeof l.kind === "string" ? l.kind : "torch"
    });

    if (accepted.length >= maxLights) break;
  }

  return accepted;
}
