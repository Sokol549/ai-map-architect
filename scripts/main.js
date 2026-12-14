import { IMAGE_API_MODES, MODULE_ID, SETTINGS } from "./constants.js";
import { generateBlueprintWithAI } from "./ai/openai-client.js";
import { generateMapImageWithAI } from "./ai/image-client.js";
import { generateProceduralBlueprint } from "./ai/procedural-blueprint.js";
import { buildFoundryScene, renderBlueprintWithImageAI } from "./engine/scene-builder.js";
import { MapArchitectApp } from "./ui/map-architect-app.js";

let appInstance = null;

export function openArchitect() {
  if (!game.user?.isGM) {
    ui.notifications.warn(game.i18n.localize("AMA.Errors.GMOnly"));
    return null;
  }
  if (!appInstance) {
    appInstance = new MapArchitectApp();
  }
  appInstance.render(true);
  return appInstance;
}

Hooks.once("init", () => {
  registerSettings();

  const mod = game.modules.get(MODULE_ID);
  if (mod) {
    mod.api = {
      openArchitect,
      generateBlueprintWithAI,
      generateMapImageWithAI,
      generateProceduralBlueprint,
      renderBlueprintWithImageAI,
      buildFoundryScene
    };
  }
});

Hooks.on("getSceneControlButtons", (controls) => {
  if (!game.user?.isGM) return;

  const toolDef = {
    name: "aiMapArchitect",
    title: "AMA.ToolTitle",
    icon: "fa-solid fa-wand-magic-sparkles",
    button: true,
    visible: true,
    onChange: () => openArchitect()
  };

  // Foundry v13/v14 passes Record<string, SceneControl>
  if (controls && !Array.isArray(controls)) {
    const targetGroup = controls.walls ?? controls.tiles ?? controls.tokens;
    if (targetGroup?.tools) {
      targetGroup.tools.aiMapArchitect = {
        ...toolDef,
        order: Object.keys(targetGroup.tools).length
      };
    }
    return;
  }

  // Fallback for v12 array shape
  if (Array.isArray(controls)) {
    const group = controls.find((c) => c.name === "walls" || c.name === "tiles" || c.name === "token");
    if (group?.tools) {
      group.tools.push({
        ...toolDef,
        onClick: () => openArchitect()
      });
    }
  }
});

Hooks.on("renderSceneDirectory", (app, html) => {
  if (!game.user?.isGM) return;
  const root = html instanceof HTMLElement ? html : html?.[0];
  if (!root || root.querySelector(".ama-directory-btn")) return;

  const headerActions = root.querySelector(".header-actions");
  if (!headerActions) return;

  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "ama-directory-btn";
  btn.innerHTML = `<i class="fa-solid fa-wand-magic-sparkles"></i> ${game.i18n.localize("AMA.DirectoryButton")}`;
  btn.addEventListener("click", () => openArchitect());
  headerActions.appendChild(btn);
});

function registerSettings() {
  game.settings.register(MODULE_ID, SETTINGS.API_BASE_URL, {
    name: "AMA.Settings.ApiBaseUrl.Name",
    hint: "AMA.Settings.ApiBaseUrl.Hint",
    scope: "world",
    config: true,
    type: String,
    default: "https://api.openai.com/v1"
  });

  game.settings.register(MODULE_ID, SETTINGS.API_KEY, {
    name: "AMA.Settings.ApiKey.Name",
    hint: "AMA.Settings.ApiKey.Hint",
    scope: "world",
    config: true,
    type: String,
    default: ""
  });

  game.settings.register(MODULE_ID, SETTINGS.AI_MODEL, {
    name: "AMA.Settings.AiModel.Name",
    hint: "AMA.Settings.AiModel.Hint",
    scope: "world",
    config: true,
    type: String,
    default: "gpt-4o-mini"
  });

  game.settings.register(MODULE_ID, SETTINGS.AI_TEMPERATURE, {
    name: "AMA.Settings.AiTemperature.Name",
    hint: "AMA.Settings.AiTemperature.Hint",
    scope: "world",
    config: true,
    type: Number,
    range: { min: 0, max: 1.5, step: 0.1 },
    default: 0.7
  });

  game.settings.register(MODULE_ID, SETTINGS.IMAGE_API_BASE_URL, {
    name: "AMA.Settings.ImageApiBaseUrl.Name",
    hint: "AMA.Settings.ImageApiBaseUrl.Hint",
    scope: "world",
    config: true,
    type: String,
    default: ""
  });

  game.settings.register(MODULE_ID, SETTINGS.IMAGE_API_KEY, {
    name: "AMA.Settings.ImageApiKey.Name",
    hint: "AMA.Settings.ImageApiKey.Hint",
    scope: "world",
    config: true,
    type: String,
    default: ""
  });

  game.settings.register(MODULE_ID, SETTINGS.IMAGE_MODEL, {
    name: "AMA.Settings.ImageModel.Name",
    hint: "AMA.Settings.ImageModel.Hint",
    scope: "world",
    config: true,
    type: String,
    default: "gpt-image-1"
  });

  game.settings.register(MODULE_ID, SETTINGS.IMAGE_API_MODE, {
    name: "AMA.Settings.ImageApiMode.Name",
    hint: "AMA.Settings.ImageApiMode.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      [IMAGE_API_MODES.AUTO]: "AMA.ImageModes.Auto",
      [IMAGE_API_MODES.IMAGES_EDITS]: "AMA.ImageModes.ImagesEdits",
      [IMAGE_API_MODES.CHAT_MULTIMODAL]: "AMA.ImageModes.ChatMultimodal",
      [IMAGE_API_MODES.IMAGES_GENERATIONS]: "AMA.ImageModes.ImagesGenerations"
    },
    default: IMAGE_API_MODES.AUTO
  });

  game.settings.register(MODULE_ID, SETTINGS.IMAGE_STYLE_PROMPT, {
    name: "AMA.Settings.ImageStylePrompt.Name",
    hint: "AMA.Settings.ImageStylePrompt.Hint",
    scope: "world",
    config: true,
    type: String,
    default: ""
  });

  game.settings.register(MODULE_ID, SETTINGS.UPLOAD_FOLDER, {
    name: "AMA.Settings.UploadFolder.Name",
    hint: "AMA.Settings.UploadFolder.Hint",
    scope: "world",
    config: true,
    type: String,
    default: "assets/ai-maps"
  });

  game.settings.register(MODULE_ID, SETTINGS.CUSTOM_TILES_FOLDER, {
    name: "AMA.Settings.CustomTilesFolder.Name",
    hint: "AMA.Settings.CustomTilesFolder.Hint",
    scope: "world",
    config: true,
    type: String,
    default: ""
  });

  game.settings.register(MODULE_ID, SETTINGS.DEFAULT_GRID_SIZE, {
    name: "AMA.Settings.DefaultGridSize.Name",
    hint: "AMA.Settings.DefaultGridSize.Hint",
    scope: "world",
    config: true,
    type: Number,
    default: 100
  });

  game.settings.register(MODULE_ID, SETTINGS.DEFAULT_MAX_LIGHTS, {
    name: "AMA.Settings.DefaultMaxLights.Name",
    hint: "AMA.Settings.DefaultMaxLights.Hint",
    scope: "world",
    config: true,
    type: Number,
    range: { min: 0, max: 32, step: 1 },
    default: 12
  });

  game.settings.register(MODULE_ID, SETTINGS.LIGHT_ANIMATION, {
    name: "AMA.Settings.LightAnimation.Name",
    hint: "AMA.Settings.LightAnimation.Hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false
  });

  game.settings.register(MODULE_ID, SETTINGS.WEBP_QUALITY, {
    name: "AMA.Settings.WebpQuality.Name",
    hint: "AMA.Settings.WebpQuality.Hint",
    scope: "world",
    config: true,
    type: Number,
    range: { min: 0.5, max: 1.0, step: 0.02 },
    default: 0.86
  });

  game.settings.register(MODULE_ID, SETTINGS.FOG_MODE, {
    name: "AMA.Settings.FogMode.Name",
    hint: "AMA.Settings.FogMode.Hint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      individual: "AMA.Fog.Individual",
      shared: "AMA.Fog.Shared",
      disabled: "AMA.Fog.Disabled"
    },
    default: "individual"
  });
}
