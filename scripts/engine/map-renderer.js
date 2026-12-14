import { GRAPHICS_MODES, THEME_DEFAULTS } from "../constants.js";

/**
 * Deterministic PRNG for procedural textures (Mulberry32).
 */
function createRng(seed = 1337) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FLOOR_PALETTES = {
  stone: { base: "#3a3f47", alt: "#333840", grout: "#20242a", grain: "rgba(255,255,255,0.035)" },
  flagstone: { base: "#2f353d", alt: "#292e36", grout: "#191d22", grain: "rgba(255,255,255,0.03)" },
  wood: { base: "#6f4e34", alt: "#63442c", grout: "#3a2515", grain: "rgba(255,220,180,0.05)" },
  wood_dark: { base: "#4d3524", alt: "#442e1f", grout: "#24170e", grain: "rgba(255,200,150,0.04)" },
  cobble: { base: "#575b61", alt: "#4b4f56", grout: "#2e3136", grain: "rgba(255,255,255,0.04)" },
  dirt: { base: "#5b4836", alt: "#4e3d2d", grout: "#3b2d20", grain: "rgba(0,0,0,0.08)" },
  sand: { base: "#b49767", alt: "#a6895a", grout: "#8b7148", grain: "rgba(255,245,210,0.08)" },
  grass: { base: "#3b5b33", alt: "#33512c", grout: "#284122", grain: "rgba(165,215,110,0.07)" },
  marble: { base: "#b9bec4", alt: "#a4aab2", grout: "#68707a", grain: "rgba(255,255,255,0.12)" },
  mosaic: { base: "#635a50", alt: "#4d5963", grout: "#2b2824", grain: "rgba(235,205,130,0.08)" }
};

/**
 * Render a blueprint + wall segments into a compressed WebP Blob ready for FVTT.
 *
 * @param {object} blueprint
 * @param {object} wallData
 * @param {object} [options]
 * @returns {Promise<{ blob: Blob, width: number, height: number, byteSize: number, previewDataUrl: string }>}
 */
export async function renderMapToWebP(blueprint, wallData, options = {}) {
  const gridSize = options.gridSize ?? 100;
  const quality = options.quality ?? 0.86;
  const graphicsMode = options.graphicsMode ?? GRAPHICS_MODES.HYBRID;
  const tileLibrary = options.tileLibrary ?? null;

  const width = blueprint.gridCols * gridSize;
  const height = blueprint.gridRows * gridSize;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { alpha: false });
  const rng = createRng(hashString(blueprint.title || "map") ^ (blueprint.gridCols * 97));

  // Preload custom images if hybrid or custom_folder mode
  const loadedFloors = new Map();
  const loadedProps = new Map();
  if (tileLibrary && graphicsMode !== GRAPHICS_MODES.PROCEDURAL) {
    const floorTypes = new Set([blueprint.exteriorFill, ...blueprint.zones.map((z) => z.floor)]);
    for (const ft of floorTypes) {
      const src = tileLibrary.pickFloor(ft, 0);
      if (src) {
        const img = await tileLibrary.loadImage(src);
        if (img) loadedFloors.set(ft, img);
      }
    }
    for (const p of blueprint.props) {
      const src = tileLibrary.pickProp(p.type, Math.round(p.x + p.y));
      if (src && !loadedProps.has(src)) {
        const img = await tileLibrary.loadImage(src);
        if (img) loadedProps.set(src, img);
      }
    }
  }

  // 1. Exterior / Void base fill
  drawExteriorBase(ctx, blueprint, gridSize, width, height, rng, loadedFloors);

  // 2. Zones (floors + subtle inner shadows)
  for (const zone of blueprint.zones) {
    drawZoneFloor(ctx, zone, gridSize, rng, loadedFloors);
  }

  // 3. Water regions
  for (const w of blueprint.water ?? []) {
    drawWaterArea(ctx, w, gridSize, rng);
  }

  // 4. Baked Ambient Occlusion along walls
  drawWallAmbientOcclusion(ctx, wallData.visualSegments, gridSize);

  // 5. Props & Furniture
  for (let i = 0; i < (blueprint.props ?? []).length; i++) {
    const prop = blueprint.props[i];
    const customSrc = tileLibrary && graphicsMode !== GRAPHICS_MODES.PROCEDURAL
      ? tileLibrary.pickProp(prop.type, i)
      : null;
    const customImg = customSrc ? loadedProps.get(customSrc) : null;
    drawProp(ctx, prop, gridSize, customImg);
  }

  // 6. Subtle baked warm light pools around light sources (helps atmosphere without heavy shaders)
  drawBakedLightPools(ctx, blueprint.lights ?? [], gridSize);

  // 7. Architectural walls, doors, and windows (aligned 1:1 with Foundry WallDocuments)
  const themeStyle = (THEME_DEFAULTS[blueprint.theme] ?? THEME_DEFAULTS.dungeon).wallStyle;
  drawWallsAndOpenings(ctx, wallData.visualSegments, gridSize, themeStyle);

  // Convert to WebP blob
  const blob = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Canvas toBlob returned null"))),
      "image/webp",
      quality
    );
  });

  return {
    blob,
    width,
    height,
    byteSize: blob.size,
    previewDataUrl: canvas.toDataURL("image/webp", 0.65)
  };
}

/**
 * Render a clean, high-contrast PNG architectural reference image (max 1536px)
 * for Image-Edit / Multimodal AI models so walls, doors, and props align 1:1.
 */
export async function renderBlueprintReferencePng(blueprint, wallData, options = {}) {
  const maxDim = options.maxDimension ?? 1024;
  const rawGridSize = Math.floor(maxDim / Math.max(blueprint.gridCols, blueprint.gridRows));
  const gridSize = Math.max(24, Math.min(64, rawGridSize));
  const width = blueprint.gridCols * gridSize;
  const height = blueprint.gridRows * gridSize;

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { alpha: false });
  const rng = createRng(hashString(blueprint.title || "ref") ^ 7919);
  const emptyFloors = new Map();

  drawExteriorBase(ctx, blueprint, gridSize, width, height, rng, emptyFloors);
  for (const zone of blueprint.zones) {
    drawZoneFloor(ctx, zone, gridSize, rng, emptyFloors);
  }
  for (const w of blueprint.water ?? []) {
    drawWaterArea(ctx, w, gridSize, rng);
  }
  drawWallAmbientOcclusion(ctx, wallData.visualSegments, gridSize);
  for (const prop of blueprint.props ?? []) {
    drawProp(ctx, prop, gridSize, null);
  }
  const themeStyle = (THEME_DEFAULTS[blueprint.theme] ?? THEME_DEFAULTS.dungeon).wallStyle;
  drawWallsAndOpenings(ctx, wallData.visualSegments, gridSize, themeStyle);

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("Reference PNG toBlob failed"))),
      "image/png"
    );
  });
}

/**
 * Decode an AI image payload (base64, dataUrl, or remote url), resize it to the exact
 * FVTT scene dimensions (`targetWidth x targetHeight`), and encode as lightweight WebP.
 */
export async function convertAiImageToWebP(imagePayload, targetWidth, targetHeight, quality = 0.86) {
  let objectUrl = null;
  let src;

  if (imagePayload.kind === "base64") {
    src = `data:${imagePayload.mime || "image/png"};base64,${imagePayload.data}`;
  } else if (imagePayload.kind === "dataUrl") {
    src = imagePayload.url;
  } else if (imagePayload.kind === "url") {
    const res = await fetch(imagePayload.url);
    if (!res.ok) {
      throw new Error(`Failed to fetch generated AI image (${res.status}).`);
    }
    const fetchedBlob = await res.blob();
    objectUrl = URL.createObjectURL(fetchedBlob);
    src = objectUrl;
  } else {
    throw new Error("Unsupported AI image payload.");
  }

  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Failed to decode AI-generated image."));
      el.src = src;
    });

    const canvas = document.createElement("canvas");
    canvas.width = targetWidth;
    canvas.height = targetHeight;
    const ctx = canvas.getContext("2d", { alpha: false });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    const blob = await new Promise((resolve, reject) => {
      canvas.toBlob(
        (b) => (b ? resolve(b) : reject(new Error("WebP conversion failed"))),
        "image/webp",
        quality
      );
    });

    return {
      blob,
      width: targetWidth,
      height: targetHeight,
      byteSize: blob.size,
      previewDataUrl: canvas.toDataURL("image/webp", 0.65)
    };
  } finally {
    if (objectUrl) URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Fast lightweight preview renderer for the UI modal (runs in <10ms without uploading).
 */
export function renderBlueprintPreview(canvas, blueprint, wallData) {
  if (!canvas || !blueprint) return;
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  const scale = Math.min(w / blueprint.gridCols, h / blueprint.gridRows);
  const offsetX = (w - blueprint.gridCols * scale) / 2;
  const offsetY = (h - blueprint.gridRows * scale) / 2;

  ctx.fillStyle = "#101318";
  ctx.fillRect(0, 0, w, h);

  ctx.save();
  ctx.translate(offsetX, offsetY);

  // Exterior
  const extColor = blueprint.exteriorFill === "void"
    ? "#181b21"
    : (FLOOR_PALETTES[blueprint.exteriorFill]?.base ?? "#333942");
  ctx.fillStyle = extColor;
  ctx.fillRect(0, 0, blueprint.gridCols * scale, blueprint.gridRows * scale);

  // Zones
  for (const z of blueprint.zones) {
    const pal = FLOOR_PALETTES[z.floor] ?? FLOOR_PALETTES.stone;
    ctx.fillStyle = pal.base;
    ctx.fillRect(z.x * scale, z.y * scale, z.w * scale, z.h * scale);
  }

  // Water
  ctx.fillStyle = "rgba(38, 108, 155, 0.78)";
  for (const water of blueprint.water ?? []) {
    ctx.fillRect(water.x * scale, water.y * scale, water.w * scale, water.h * scale);
  }

  // Props
  ctx.fillStyle = "rgba(218, 178, 118, 0.65)";
  for (const p of blueprint.props ?? []) {
    ctx.fillRect(p.x * scale + 1, p.y * scale + 1, Math.max(2, p.w * scale - 2), Math.max(2, p.h * scale - 2));
  }

  // Grid lines
  ctx.strokeStyle = "rgba(255,255,255,0.06)";
  ctx.lineWidth = 1;
  for (let gx = 0; gx <= blueprint.gridCols; gx++) {
    ctx.beginPath();
    ctx.moveTo(gx * scale, 0);
    ctx.lineTo(gx * scale, blueprint.gridRows * scale);
    ctx.stroke();
  }
  for (let gy = 0; gy <= blueprint.gridRows; gy++) {
    ctx.beginPath();
    ctx.moveTo(0, gy * scale);
    ctx.lineTo(blueprint.gridCols * scale, gy * scale);
    ctx.stroke();
  }

  // Walls & openings
  for (const seg of wallData.visualSegments) {
    ctx.beginPath();
    ctx.moveTo(seg.x1 * scale, seg.y1 * scale);
    ctx.lineTo(seg.x2 * scale, seg.y2 * scale);
    if (seg.type === "door") {
      ctx.strokeStyle = "#e69b38";
      ctx.lineWidth = Math.max(2, scale * 0.16);
    } else if (seg.type === "secret") {
      ctx.strokeStyle = "#b55ef2";
      ctx.lineWidth = Math.max(2, scale * 0.16);
    } else if (seg.type === "window") {
      ctx.strokeStyle = "#5cd6ff";
      ctx.lineWidth = Math.max(2, scale * 0.14);
    } else {
      ctx.strokeStyle = "#f2ede4";
      ctx.lineWidth = Math.max(2, scale * 0.16);
    }
    ctx.stroke();
  }

  // Lights
  for (const l of blueprint.lights ?? []) {
    const grad = ctx.createRadialGradient(
      l.x * scale, l.y * scale, 0,
      l.x * scale, l.y * scale, Math.max(6, l.dim * scale * 0.5)
    );
    grad.addColorStop(0, "rgba(255, 196, 95, 0.7)");
    grad.addColorStop(1, "rgba(255, 196, 95, 0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(l.x * scale, l.y * scale, Math.max(6, l.dim * scale * 0.5), 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.restore();
}

function drawExteriorBase(ctx, blueprint, gridSize, width, height, rng, loadedFloors) {
  if (blueprint.exteriorFill === "void") {
    ctx.fillStyle = "#14161b";
    ctx.fillRect(0, 0, width, height);
    // Subtle dark rock texture
    ctx.fillStyle = "rgba(255,255,255,0.015)";
    for (let i = 0; i < (blueprint.gridCols * blueprint.gridRows) * 3; i++) {
      const rx = rng() * width;
      const ry = rng() * height;
      const rw = 8 + rng() * 34;
      const rh = 6 + rng() * 24;
      ctx.fillRect(rx, ry, rw, rh);
    }
    return;
  }

  drawTiledFloor(ctx, 0, 0, width, height, blueprint.exteriorFill, gridSize, rng, loadedFloors);
}

function drawZoneFloor(ctx, zone, gridSize, rng, loadedFloors) {
  const x = zone.x * gridSize;
  const y = zone.y * gridSize;
  const w = zone.w * gridSize;
  const h = zone.h * gridSize;

  ctx.save();
  ctx.beginPath();
  ctx.rect(x, y, w, h);
  ctx.clip();

  drawTiledFloor(ctx, x, y, w, h, zone.floor, gridSize, rng, loadedFloors);

  // Subtle room corner ambient vignette
  const edgeGrad = ctx.createRadialGradient(
    x + w / 2, y + h / 2, Math.min(w, h) * 0.15,
    x + w / 2, y + h / 2, Math.max(w, h) * 0.75
  );
  edgeGrad.addColorStop(0, "rgba(0,0,0,0)");
  edgeGrad.addColorStop(1, "rgba(0,0,0,0.18)");
  ctx.fillStyle = edgeGrad;
  ctx.fillRect(x, y, w, h);

  ctx.restore();
}

function drawTiledFloor(ctx, x, y, w, h, floorType, gridSize, rng, loadedFloors) {
  const customImg = loadedFloors.get(floorType);
  if (customImg) {
    const pattern = ctx.createPattern(customImg, "repeat");
    if (pattern) {
      ctx.fillStyle = pattern;
      ctx.fillRect(x, y, w, h);
      return;
    }
  }

  const pal = FLOOR_PALETTES[floorType] ?? FLOOR_PALETTES.stone;
  ctx.fillStyle = pal.base;
  ctx.fillRect(x, y, w, h);

  if (floorType === "wood" || floorType === "wood_dark") {
    const plankH = Math.max(12, Math.round(gridSize / 4));
    for (let py = y; py < y + h; py += plankH) {
      const offset = ((Math.round(py / plankH) % 2) * gridSize) * 0.45;
      for (let px = x - offset; px < x + w; px += gridSize * 1.5) {
        const pw = gridSize * 1.5;
        ctx.fillStyle = rng() > 0.5 ? pal.base : pal.alt;
        ctx.fillRect(px + 1, py + 1, pw - 2, plankH - 2);
        ctx.fillStyle = pal.grain;
        ctx.fillRect(px + 4, py + plankH * 0.45, pw - 10, 1.5);
      }
      ctx.fillStyle = pal.grout;
      ctx.fillRect(x, py, w, 1.5);
    }
    return;
  }

  if (floorType === "grass" || floorType === "dirt" || floorType === "sand") {
    const patchCount = Math.max(20, Math.round((w * h) / (gridSize * gridSize) * 4));
    for (let i = 0; i < patchCount; i++) {
      const px = x + rng() * w;
      const py = y + rng() * h;
      const r = gridSize * (0.18 + rng() * 0.45);
      ctx.fillStyle = rng() > 0.5 ? pal.alt : pal.grain;
      ctx.beginPath();
      ctx.ellipse(px, py, r, r * (0.6 + rng() * 0.5), rng() * Math.PI, 0, Math.PI * 2);
      ctx.fill();
    }
    if (floorType === "grass") {
      ctx.strokeStyle = "rgba(145, 200, 95, 0.18)";
      ctx.lineWidth = 1.5;
      for (let i = 0; i < patchCount; i++) {
        const gx = x + rng() * w;
        const gy = y + rng() * h;
        ctx.beginPath();
        ctx.moveTo(gx, gy);
        ctx.lineTo(gx - 3, gy - 7);
        ctx.moveTo(gx + 2, gy);
        ctx.lineTo(gx + 5, gy - 6);
        ctx.stroke();
      }
    }
    return;
  }

  if (floorType === "cobble") {
    const step = Math.max(16, Math.round(gridSize / 3));
    ctx.fillStyle = pal.grout;
    ctx.fillRect(x, y, w, h);
    for (let row = 0, cy = y; cy < y + h; row++, cy += step) {
      const shift = (row % 2) * (step * 0.5);
      for (let cx = x - shift; cx < x + w; cx += step) {
        const jx = cx + (rng() - 0.5) * 3;
        const jy = cy + (rng() - 0.5) * 3;
        ctx.fillStyle = rng() > 0.45 ? pal.base : pal.alt;
        roundRect(ctx, jx + 2, jy + 2, step - 4, step - 4, 5);
        ctx.fill();
      }
    }
    return;
  }

  // Stone, flagstone, marble, mosaic
  const tile = floorType === "flagstone" ? gridSize : Math.round(gridSize / 2);
  ctx.strokeStyle = pal.grout;
  ctx.lineWidth = 2;
  for (let ty = y; ty < y + h; ty += tile) {
    for (let tx = x; tx < x + w; tx += tile) {
      const isAlt = floorType === "mosaic"
        ? ((Math.round(tx / tile) + Math.round(ty / tile)) % 2 === 0)
        : rng() > 0.55;
      ctx.fillStyle = isAlt ? pal.alt : pal.base;
      ctx.fillRect(tx, ty, tile, tile);
      ctx.strokeRect(tx + 0.5, ty + 0.5, tile - 1, tile - 1);
      if (rng() > 0.72) {
        ctx.fillStyle = pal.grain;
        ctx.fillRect(tx + 4, ty + 4, tile * 0.4, tile * 0.3);
      }
    }
  }
}

function drawWaterArea(ctx, water, gridSize, rng) {
  const x = water.x * gridSize;
  const y = water.y * gridSize;
  const w = water.w * gridSize;
  const h = water.h * gridSize;

  ctx.save();
  roundRect(ctx, x + 4, y + 4, w - 8, h - 8, Math.min(24, gridSize * 0.35));
  ctx.clip();

  const grad = ctx.createLinearGradient(x, y, x + w, y + h);
  grad.addColorStop(0, "#1d4e6b");
  grad.addColorStop(0.5, "#25668a");
  grad.addColorStop(1, "#163f57");
  ctx.fillStyle = grad;
  ctx.fillRect(x, y, w, h);

  // Subtle water ripples
  ctx.strokeStyle = "rgba(175, 232, 255, 0.16)";
  ctx.lineWidth = 2;
  const ripples = Math.max(5, Math.round((w * h) / (gridSize * gridSize) * 1.5));
  for (let i = 0; i < ripples; i++) {
    const rx = x + 12 + rng() * Math.max(10, w - 24);
    const ry = y + 12 + rng() * Math.max(10, h - 24);
    const rw = 14 + rng() * (gridSize * 0.4);
    ctx.beginPath();
    ctx.arc(rx, ry, rw, 0.2, Math.PI - 0.2);
    ctx.stroke();
  }

  // Shoreline border
  ctx.strokeStyle = "rgba(210, 240, 255, 0.22)";
  ctx.lineWidth = 4;
  roundRect(ctx, x + 5, y + 5, w - 10, h - 10, Math.min(24, gridSize * 0.35));
  ctx.stroke();
  ctx.restore();
}

function drawWallAmbientOcclusion(ctx, segments, gridSize) {
  ctx.save();
  ctx.lineCap = "round";
  ctx.strokeStyle = "rgba(0, 0, 0, 0.28)";
  ctx.lineWidth = Math.max(12, gridSize * 0.28);
  for (const seg of segments) {
    ctx.beginPath();
    ctx.moveTo(seg.x1 * gridSize, seg.y1 * gridSize);
    ctx.lineTo(seg.x2 * gridSize, seg.y2 * gridSize);
    ctx.stroke();
  }
  ctx.restore();
}

function drawProp(ctx, prop, gridSize, customImg) {
  const px = prop.x * gridSize;
  const py = prop.y * gridSize;
  const pw = prop.w * gridSize;
  const ph = prop.h * gridSize;

  ctx.save();
  ctx.translate(px + pw / 2, py + ph / 2);
  ctx.rotate((prop.rotation * Math.PI) / 180);

  // Drop shadow for depth
  if (prop.type !== "rug") {
    ctx.shadowColor = "rgba(0, 0, 0, 0.45)";
    ctx.shadowBlur = Math.max(6, gridSize * 0.12);
    ctx.shadowOffsetX = gridSize * 0.04;
    ctx.shadowOffsetY = gridSize * 0.06;
  }

  if (customImg) {
    ctx.drawImage(customImg, -pw / 2, -ph / 2, pw, ph);
    ctx.restore();
    return;
  }

  const hw = pw / 2;
  const hh = ph / 2;

  switch (prop.type) {
    case "rug": {
      ctx.fillStyle = "#6e2729";
      roundRect(ctx, -hw + 3, -hh + 3, pw - 6, ph - 6, 4);
      ctx.fill();
      ctx.strokeStyle = "#c99b4a";
      ctx.lineWidth = 3;
      ctx.strokeRect(-hw + 8, -hh + 8, pw - 16, ph - 16);
      break;
    }
    case "table_round": {
      const r = Math.min(hw, hh) * 0.82;
      ctx.fillStyle = "#7a512f";
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#3f2612";
      ctx.lineWidth = 3;
      ctx.stroke();
      break;
    }
    case "table_rect":
    case "bar_counter":
    case "bench": {
      ctx.fillStyle = prop.type === "bar_counter" ? "#5d3a1f" : "#7c5432";
      roundRect(ctx, -hw + 4, -hh + 4, pw - 8, ph - 8, 5);
      ctx.fill();
      ctx.strokeStyle = "#3a2210";
      ctx.lineWidth = 2.5;
      ctx.stroke();
      break;
    }
    case "bed": {
      ctx.fillStyle = "#4d311c";
      roundRect(ctx, -hw + 4, -hh + 4, pw - 8, ph - 8, 6);
      ctx.fill();
      ctx.fillStyle = "#8a2f32";
      roundRect(ctx, -hw + 7, -hh + ph * 0.3, pw - 14, ph * 0.65 - 7, 4);
      ctx.fill();
      ctx.fillStyle = "#dfd7c8";
      roundRect(ctx, -hw + 10, -hh + 9, pw - 20, ph * 0.2, 4);
      ctx.fill();
      break;
    }
    case "bookshelf": {
      ctx.fillStyle = "#4b2e19";
      ctx.fillRect(-hw + 3, -hh + 3, pw - 6, ph - 6);
      const colors = ["#9e3b33", "#36688d", "#4f7c42", "#b38a3b"];
      const books = Math.max(4, Math.floor(pw / 10));
      for (let i = 0; i < books; i++) {
        ctx.fillStyle = colors[i % colors.length];
        ctx.fillRect(-hw + 6 + i * ((pw - 12) / books), -hh + 6, (pw - 14) / books, ph - 12);
      }
      break;
    }
    case "crate":
    case "chest": {
      ctx.fillStyle = prop.type === "chest" ? "#633d1f" : "#8c653e";
      roundRect(ctx, -hw + 5, -hh + 5, pw - 10, ph - 10, 3);
      ctx.fill();
      ctx.strokeStyle = prop.type === "chest" ? "#cfa244" : "#422c17";
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(-hw + 6, -hh + 6);
      ctx.lineTo(hw - 6, hh - 6);
      ctx.stroke();
      break;
    }
    case "barrel": {
      const r = Math.min(hw, hh) * 0.72;
      ctx.fillStyle = "#78502c";
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#363a40";
      ctx.lineWidth = 3;
      ctx.stroke();
      break;
    }
    case "pillar":
    case "statue": {
      const r = Math.min(hw, hh) * 0.74;
      ctx.fillStyle = prop.type === "statue" ? "#8b939c" : "#676f78";
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#2b3036";
      ctx.lineWidth = 3;
      ctx.stroke();
      break;
    }
    case "hearth":
    case "brazier":
    case "campfire": {
      ctx.fillStyle = "#484c52";
      ctx.beginPath();
      ctx.arc(0, 0, Math.min(hw, hh) * 0.78, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#e85d1a";
      ctx.beginPath();
      ctx.arc(0, 0, Math.min(hw, hh) * 0.48, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#ffd35c";
      ctx.beginPath();
      ctx.arc(0, 0, Math.min(hw, hh) * 0.24, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "sarcophagus":
    case "altar": {
      ctx.fillStyle = prop.type === "altar" ? "#5a5363" : "#6e737b";
      roundRect(ctx, -hw + 5, -hh + 4, pw - 10, ph - 8, 5);
      ctx.fill();
      ctx.strokeStyle = "#26282e";
      ctx.lineWidth = 3;
      ctx.stroke();
      break;
    }
    case "tree":
    case "bush": {
      const r = Math.min(hw, hh) * 0.9;
      ctx.fillStyle = prop.type === "tree" ? "#264d24" : "#34632c";
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = prop.type === "tree" ? "#356b30" : "#447d38";
      ctx.beginPath();
      ctx.arc(-r * 0.18, -r * 0.18, r * 0.65, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "rock": {
      ctx.fillStyle = "#5f656e";
      ctx.beginPath();
      ctx.ellipse(0, 0, hw * 0.82, hh * 0.72, 0.3, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "#32363b";
      ctx.lineWidth = 2.5;
      ctx.stroke();
      break;
    }
    case "fountain":
    case "well": {
      const r = Math.min(hw, hh) * 0.84;
      ctx.fillStyle = "#6c737d";
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#2b78a1";
      ctx.beginPath();
      ctx.arc(0, 0, r * 0.68, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case "cart":
    case "stall": {
      ctx.fillStyle = prop.type === "stall" ? "#9c3e32" : "#6f4a28";
      roundRect(ctx, -hw + 4, -hh + 4, pw - 8, ph - 8, 4);
      ctx.fill();
      ctx.strokeStyle = "#332110";
      ctx.lineWidth = 2.5;
      ctx.stroke();
      break;
    }
    case "stairs_up":
    case "stairs_down": {
      ctx.fillStyle = "#4d4f54";
      ctx.fillRect(-hw + 3, -hh + 3, pw - 6, ph - 6);
      const steps = 6;
      ctx.strokeStyle = "#1c1e22";
      ctx.lineWidth = 2;
      for (let s = 1; s < steps; s++) {
        const sy = -hh + 3 + (s * (ph - 6)) / steps;
        ctx.beginPath();
        ctx.moveTo(-hw + 3, sy);
        ctx.lineTo(hw - 3, sy);
        ctx.stroke();
      }
      break;
    }
    default: {
      ctx.fillStyle = "#7a664b";
      roundRect(ctx, -hw + 5, -hh + 5, pw - 10, ph - 10, 4);
      ctx.fill();
      break;
    }
  }

  ctx.restore();
}

function drawBakedLightPools(ctx, lights, gridSize) {
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  for (const l of lights) {
    const lx = l.x * gridSize;
    const ly = l.y * gridSize;
    const radius = Math.max(gridSize * 1.5, l.dim * gridSize * 0.65);
    const grad = ctx.createRadialGradient(lx, ly, 0, lx, ly, radius);
    grad.addColorStop(0, "rgba(255, 175, 85, 0.16)");
    grad.addColorStop(1, "rgba(255, 175, 85, 0)");
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(lx, ly, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawWallsAndOpenings(ctx, segments, gridSize, wallStyle) {
  const thickness = Math.max(8, Math.round(gridSize * 0.15));
  const wallFill = wallStyle === "timber"
    ? "#4d3624"
    : wallStyle === "obsidian"
      ? "#242730"
      : "#4a4e56";

  // First draw walls and secret doors (secret doors blend into walls)
  ctx.save();
  ctx.lineCap = "square";
  for (const seg of segments) {
    if (seg.type !== "wall" && seg.type !== "secret") continue;
    const x1 = seg.x1 * gridSize;
    const y1 = seg.y1 * gridSize;
    const x2 = seg.x2 * gridSize;
    const y2 = seg.y2 * gridSize;

    ctx.strokeStyle = "#111318";
    ctx.lineWidth = thickness + 4;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    ctx.strokeStyle = wallFill;
    ctx.lineWidth = thickness;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();
  }

  // Draw doors and windows
  for (const seg of segments) {
    if (seg.type !== "door" && seg.type !== "window") continue;
    const x1 = seg.x1 * gridSize;
    const y1 = seg.y1 * gridSize;
    const x2 = seg.x2 * gridSize;
    const y2 = seg.y2 * gridSize;

    if (seg.type === "door") {
      ctx.strokeStyle = "#2b190c";
      ctx.lineWidth = thickness * 0.9;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      ctx.strokeStyle = "#9c6835";
      ctx.lineWidth = thickness * 0.55;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    } else if (seg.type === "window") {
      ctx.strokeStyle = "#2b3942";
      ctx.lineWidth = thickness * 0.85;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      ctx.strokeStyle = "#8fd4f0";
      ctx.lineWidth = thickness * 0.35;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
  }
  ctx.restore();
}

function roundRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function hashString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}
