import { GRAPHICS_MODES } from "../constants.js";
import { generateMapImageWithAI } from "../ai/image-client.js";
import { buildOptimizedWalls } from "./wall-optimizer.js";
import {
  convertAiImageToWebP,
  renderBlueprintReferencePng,
  renderMapToWebP
} from "./map-renderer.js";

function getFilePickerClass() {
  return globalThis.foundry?.applications?.apps?.FilePicker?.implementation
    ?? globalThis.foundry?.applications?.apps?.FilePicker
    ?? globalThis.FilePicker;
}

function sanitizeFileName(name) {
  const base = String(name || "ai-map")
    .toLowerCase()
    .replace(/[^a-z0-9а-яё_-]+/gi, "-")
    .replace(/^-+|-+$/g, "");
  return `${base || "ai-map"}-${Date.now()}.webp`;
}

function resolveFogConfig(fogMode) {
  const modes = globalThis.CONST?.FOG_EXPLORATION_MODES;
  if (modes) {
    if (fogMode === "disabled") return { exploration: modes.DISABLED ?? 0 };
    if (fogMode === "shared") return { exploration: modes.SHARED ?? 2 };
    return { exploration: modes.INDIVIDUAL ?? 1 };
  }
  return { exploration: fogMode !== "disabled" };
}

function resolveGridUnits() {
  const sysGrid = globalThis.game?.system?.grid;
  return {
    distance: Number(sysGrid?.distance) || 5,
    units: sysGrid?.units || "ft"
  };
}

/**
 * Convert blueprint lights (in grid units) into FVTT AmbientLightDocument objects.
 */
export function buildFoundryLights(blueprint, gridSize, gridDistance, options = {}) {
  const enableAnimation = Boolean(options.lightAnimation);
  return (blueprint.lights ?? []).map((l) => ({
    x: Math.round(l.x * gridSize),
    y: Math.round(l.y * gridSize),
    rotation: 0,
    elevation: 0,
    config: {
      dim: Number((l.dim * gridDistance).toFixed(1)),
      bright: Number((l.bright * gridDistance).toFixed(1)),
      angle: 360,
      color: l.color || "#ffaa55",
      alpha: l.alpha ?? 0.45,
      animation: enableAnimation
        ? { type: "torch", speed: 3, intensity: 3 }
        : { type: null, speed: 5, intensity: 5 }
    }
  }));
}

/**
 * Upload a WebP Blob to Foundry User Data storage via FilePicker.upload.
 */
export async function uploadMapWebP(blob, folder, fileName) {
  const cleanFolder = (folder || "assets/ai-maps").trim().replace(/^\/+|\/+$/g, "") || "assets/ai-maps";
  const FP = getFilePickerClass();
  if (!FP?.upload) {
    throw new Error("Foundry FilePicker.upload is unavailable.");
  }

  const file = new File([blob], fileName, { type: "image/webp" });
  const response = await FP.upload("data", cleanFolder, file, {}, { notify: false });
  if (!response?.path) {
    throw new Error(`Failed to upload map WebP to "${cleanFolder}".`);
  }
  return response.path;
}

/**
 * Render an AI-stylized map image (Model #2) guided by the exact blueprint reference PNG,
 * and convert it to a scene-aligned compressed WebP.
 */
export async function renderBlueprintWithImageAI(blueprint, options = {}) {
  const gridSize = Number(options.gridSize) || 100;
  const quality = options.webpQuality ?? 0.86;
  const wallData = options.wallData ?? buildOptimizedWalls(blueprint, gridSize);
  const targetWidth = blueprint.gridCols * gridSize;
  const targetHeight = blueprint.gridRows * gridSize;

  const referencePng = await renderBlueprintReferencePng(blueprint, wallData);
  const aiPayload = await generateMapImageWithAI(blueprint, referencePng, options.imageAiConfig ?? {});
  const webpResult = await convertAiImageToWebP(aiPayload, targetWidth, targetHeight, quality);

  return {
    ...webpResult,
    wallData,
    imageMode: aiPayload.mode
  };
}

/**
 * Build and persist a Foundry VTT v14 Scene from a validated blueprint.
 */
export async function buildFoundryScene(blueprint, options = {}) {
  const gridSize = Number(options.gridSize) || 100;
  const gridMeta = resolveGridUnits();
  const wallData = buildOptimizedWalls(blueprint, gridSize);

  let rendered = options.preRenderedWebp ?? null;
  if (!rendered) {
    if (options.graphicsMode === GRAPHICS_MODES.AI_EDIT) {
      rendered = await renderBlueprintWithImageAI(blueprint, {
        gridSize,
        webpQuality: options.webpQuality ?? 0.86,
        wallData,
        imageAiConfig: options.imageAiConfig
      });
    } else {
      rendered = await renderMapToWebP(blueprint, wallData, {
        gridSize,
        quality: options.webpQuality ?? 0.86,
        graphicsMode: options.graphicsMode,
        tileLibrary: options.tileLibrary
      });
    }
  }

  const fileName = sanitizeFileName(options.sceneName || blueprint.title);
  const uploadedSrc = await uploadMapWebP(rendered.blob, options.uploadFolder, fileName);

  const lights = buildFoundryLights(blueprint, gridSize, gridMeta.distance, {
    lightAnimation: options.lightAnimation
  });

  const isOutdoorDay =
    (blueprint.theme === "outdoor_city" || blueprint.theme === "forest") &&
    blueprint.darkness <= 0.3;

  const sceneName = (options.sceneName || blueprint.title || "AI Battle Map").trim();
  const scenePayload = {
    name: sceneName,
    width: rendered.width,
    height: rendered.height,
    padding: 0,
    background: {
      src: uploadedSrc
    },
    grid: {
      type: globalThis.CONST?.GRID_TYPES?.SQUARE ?? 1,
      size: gridSize,
      distance: gridMeta.distance,
      units: gridMeta.units,
      alpha: 0.18
    },
    tokenVision: true,
    fog: resolveFogConfig(options.fogMode ?? "individual"),
    environment: {
      darknessLevel: blueprint.darkness ?? 0.4,
      globalLight: {
        enabled: isOutdoorDay
      }
    }
  };

  let scene;
  if (options.targetMode === "active" && globalThis.canvas?.scene) {
    scene = globalThis.canvas.scene;
    await scene.update(scenePayload);
    const existingWallIds = scene.walls.map((w) => w.id);
    if (existingWallIds.length > 0) {
      await scene.deleteEmbeddedDocuments("Wall", existingWallIds);
    }
    const existingLightIds = scene.lights.map((l) => l.id);
    if (existingLightIds.length > 0) {
      await scene.deleteEmbeddedDocuments("AmbientLight", existingLightIds);
    }
    if (wallData.foundryWalls.length > 0) {
      await scene.createEmbeddedDocuments("Wall", wallData.foundryWalls);
    }
    if (lights.length > 0) {
      await scene.createEmbeddedDocuments("AmbientLight", lights);
    }
  } else {
    scene = await globalThis.Scene.create({
      ...scenePayload,
      walls: wallData.foundryWalls,
      lights
    });
    if (options.activateScene !== false && scene?.activate) {
      await scene.activate();
    }
  }

  return {
    scene,
    uploadedSrc,
    stats: {
      width: rendered.width,
      height: rendered.height,
      byteSize: rendered.byteSize,
      walls: wallData.foundryWalls.length,
      lights: lights.length,
      props: blueprint.props.length,
      zones: blueprint.zones.length
    }
  };
}
