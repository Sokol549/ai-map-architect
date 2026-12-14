import {
  GRAPHICS_MODES,
  MODULE_ID,
  PRESET_PROMPTS,
  SETTINGS,
  THEMES
} from "../constants.js";
import { generateBlueprintWithAI } from "../ai/openai-client.js";
import { generateProceduralBlueprint } from "../ai/procedural-blueprint.js";
import { renderBlueprintPreview } from "../engine/map-renderer.js";
import { buildFoundryScene, renderBlueprintWithImageAI } from "../engine/scene-builder.js";
import { CustomTileLibrary } from "../engine/tile-library.js";
import { buildOptimizedWalls } from "../engine/wall-optimizer.js";

const { ApplicationV2, HandlebarsApplicationMixin } = foundry.applications.api;

function getFilePickerClass() {
  return foundry?.applications?.apps?.FilePicker?.implementation
    ?? foundry?.applications?.apps?.FilePicker
    ?? FilePicker;
}

/**
 * Main AI Map Architect window built with Foundry v14 ApplicationV2 + HandlebarsApplicationMixin.
 */
export class MapArchitectApp extends HandlebarsApplicationMixin(ApplicationV2) {
  constructor(options = {}) {
    super(options);
    this.tileLibrary = new CustomTileLibrary();
    const hasKey = Boolean(String(game.settings.get(MODULE_ID, SETTINGS.API_KEY) || "").trim());
    const hasImgKey = Boolean(String(game.settings.get(MODULE_ID, SETTINGS.IMAGE_API_KEY) || "").trim());

    this.state = {
      sceneName: "",
      prompt: PRESET_PROMPTS[0].prompt,
      theme: THEMES.AUTO,
      gridCols: 24,
      gridRows: 20,
      gridSize: Number(game.settings.get(MODULE_ID, SETTINGS.DEFAULT_GRID_SIZE)) || 100,
      graphicsMode: (hasKey || hasImgKey) ? GRAPHICS_MODES.AI_EDIT : GRAPHICS_MODES.HYBRID,
      customTilesFolder: game.settings.get(MODULE_ID, SETTINGS.CUSTOM_TILES_FOLDER) || "",
      uploadFolder: game.settings.get(MODULE_ID, SETTINGS.UPLOAD_FOLDER) || "assets/ai-maps",
      maxLights: Number(game.settings.get(MODULE_ID, SETTINGS.DEFAULT_MAX_LIGHTS)) ?? 12,
      lightAnimation: Boolean(game.settings.get(MODULE_ID, SETTINGS.LIGHT_ANIMATION)),
      fogMode: game.settings.get(MODULE_ID, SETTINGS.FOG_MODE) || "individual",
      darknessMode: "auto",
      targetMode: "new",
      statusText: "",
      isBusy: false,
      tileScanSummary: "",
      blueprint: null,
      wallStats: null,
      aiRenderedWebp: null,
      previewTab: "blueprint"
    };

    // Start with an instant procedural preview so the GM sees a live map right away
    this.state.blueprint = generateProceduralBlueprint(this.state.prompt, {
      gridCols: this.state.gridCols,
      gridRows: this.state.gridRows,
      theme: this.state.theme,
      maxLights: this.state.maxLights
    });
    this.state.wallStats = buildOptimizedWalls(this.state.blueprint, this.state.gridSize);
  }

  static DEFAULT_OPTIONS = {
    id: "ai-map-architect-app",
    classes: ["ai-map-architect-window"],
    tag: "form",
    window: {
      title: "AMA.WindowTitle",
      icon: "fa-solid fa-wand-magic-sparkles",
      resizable: true
    },
    position: {
      width: 940,
      height: 730
    },
    form: {
      handler: MapArchitectApp.#onNoopSubmit,
      submitOnChange: false,
      closeOnSubmit: false
    },
    actions: {
      applyPreset: MapArchitectApp.#onApplyPreset,
      generateAi: MapArchitectApp.#onGenerateAi,
      generateAiArt: MapArchitectApp.#onGenerateAiArt,
      generateProcedural: MapArchitectApp.#onGenerateProcedural,
      buildScene: MapArchitectApp.#onBuildScene,
      pickTilesFolder: MapArchitectApp.#onPickTilesFolder,
      pickUploadFolder: MapArchitectApp.#onPickUploadFolder,
      togglePreviewTab: MapArchitectApp.#onTogglePreviewTab
    }
  };

  static PARTS = {
    main: {
      template: `modules/${MODULE_ID}/templates/map-architect.hbs`
    }
  };

  static async #onNoopSubmit(event) {
    event?.preventDefault?.();
  }

  async _prepareContext() {
    const bp = this.state.blueprint;
    const wallsCount = this.state.wallStats?.foundryWalls?.length ?? 0;
    const doorsCount = this.state.wallStats?.visualSegments?.filter((s) => s.type === "door" || s.type === "secret").length ?? 0;
    const windowsCount = this.state.wallStats?.visualSegments?.filter((s) => s.type === "window").length ?? 0;
    const hasAiArt = Boolean(this.state.aiRenderedWebp?.previewDataUrl);
    const showAiArt = hasAiArt && this.state.previewTab === "art";

    return {
      state: this.state,
      presets: PRESET_PROMPTS.map((p) => ({
        ...p,
        label: game.i18n.localize(p.labelKey)
      })),
      hasApiKey: Boolean(
        String(game.settings.get(MODULE_ID, SETTINGS.API_KEY) || "").trim() ||
        String(game.settings.get(MODULE_ID, SETTINGS.IMAGE_API_KEY) || "").trim()
      ),
      hasActiveScene: Boolean(canvas?.scene),
      hasAiArt,
      showAiArt,
      aiArtKb: hasAiArt ? Math.round(this.state.aiRenderedWebp.byteSize / 1024) : 0,
      imageModelName: game.settings.get(MODULE_ID, SETTINGS.IMAGE_MODEL) || "gpt-image-1",
      previewStats: bp ? {
        title: bp.title,
        theme: bp.theme,
        zones: bp.zones.length,
        walls: wallsCount,
        doors: doorsCount,
        windows: windowsCount,
        lights: bp.lights.length,
        props: bp.props.length,
        resolution: `${bp.gridCols * this.state.gridSize}×${bp.gridRows * this.state.gridSize}`
      } : null
    };
  }

  _onRender(context, options) {
    super._onRender(context, options);
    const canvasEl = this.element?.querySelector(".ama-preview-canvas");
    if (canvasEl && this.state.blueprint && this.state.wallStats) {
      renderBlueprintPreview(canvasEl, this.state.blueprint, this.state.wallStats);
    }
  }

  #syncFormInputs() {
    const form = this.element;
    if (!form) return;
    const getVal = (name) => form.querySelector(`[name="${name}"]`)?.value;
    const getChecked = (name) => Boolean(form.querySelector(`[name="${name}"]`)?.checked);

    this.state.sceneName = getVal("sceneName") ?? this.state.sceneName;
    this.state.prompt = getVal("prompt") ?? this.state.prompt;
    this.state.theme = getVal("theme") ?? this.state.theme;
    this.state.gridCols = Math.max(10, Math.min(60, Number(getVal("gridCols")) || 24));
    this.state.gridRows = Math.max(10, Math.min(60, Number(getVal("gridRows")) || 20));
    this.state.gridSize = Math.max(50, Math.min(200, Number(getVal("gridSize")) || 100));
    this.state.graphicsMode = getVal("graphicsMode") ?? this.state.graphicsMode;
    this.state.customTilesFolder = getVal("customTilesFolder") ?? this.state.customTilesFolder;
    this.state.uploadFolder = getVal("uploadFolder") ?? this.state.uploadFolder;
    this.state.maxLights = Math.max(0, Math.min(32, Number(getVal("maxLights")) || 0));
    this.state.lightAnimation = getChecked("lightAnimation");
    this.state.fogMode = getVal("fogMode") ?? this.state.fogMode;
    this.state.darknessMode = getVal("darknessMode") ?? this.state.darknessMode;
    this.state.targetMode = getVal("targetMode") ?? this.state.targetMode;
  }

  #getImageAiConfig() {
    return {
      apiBaseUrl: game.settings.get(MODULE_ID, SETTINGS.API_BASE_URL),
      apiKey: game.settings.get(MODULE_ID, SETTINGS.API_KEY),
      imageApiBaseUrl: game.settings.get(MODULE_ID, SETTINGS.IMAGE_API_BASE_URL),
      imageApiKey: game.settings.get(MODULE_ID, SETTINGS.IMAGE_API_KEY),
      imageModel: game.settings.get(MODULE_ID, SETTINGS.IMAGE_MODEL),
      imageApiMode: game.settings.get(MODULE_ID, SETTINGS.IMAGE_API_MODE),
      imageStylePrompt: game.settings.get(MODULE_ID, SETTINGS.IMAGE_STYLE_PROMPT),
      userPrompt: this.state.prompt
    };
  }

  #resolveDarknessOverride() {
    switch (this.state.darknessMode) {
      case "day": return 0.05;
      case "dusk": return 0.45;
      case "night": return 0.9;
      default: return null;
    }
  }

  static async #onTogglePreviewTab(event, target) {
    this.#syncFormInputs();
    this.state.previewTab = target.dataset.tab === "art" ? "art" : "blueprint";
    await this.render();
  }

  static async #onApplyPreset(event, target) {
    this.#syncFormInputs();
    const preset = PRESET_PROMPTS.find((p) => p.id === target.dataset.preset);
    if (!preset) return;
    this.state.prompt = preset.prompt;
    this.state.theme = preset.theme;
    this.state.aiRenderedWebp = null;
    this.state.previewTab = "blueprint";
    this.state.blueprint = generateProceduralBlueprint(preset.prompt, {
      gridCols: this.state.gridCols,
      gridRows: this.state.gridRows,
      theme: preset.theme,
      maxLights: this.state.maxLights,
      darknessOverride: this.#resolveDarknessOverride()
    });
    this.state.wallStats = buildOptimizedWalls(this.state.blueprint, this.state.gridSize);
    this.state.statusText = game.i18n.localize("AMA.Status.PresetLoaded");
    await this.render();
  }

  static async #onGenerateProcedural() {
    this.#syncFormInputs();
    this.state.aiRenderedWebp = null;
    this.state.previewTab = "blueprint";
    this.state.blueprint = generateProceduralBlueprint(this.state.prompt, {
      gridCols: this.state.gridCols,
      gridRows: this.state.gridRows,
      theme: this.state.theme,
      maxLights: this.state.maxLights,
      darknessOverride: this.#resolveDarknessOverride(),
      seed: Date.now()
    });
    this.state.wallStats = buildOptimizedWalls(this.state.blueprint, this.state.gridSize);
    this.state.statusText = game.i18n.localize("AMA.Status.ProceduralReady");
    await this.render();
  }

  static async #onGenerateAi() {
    this.#syncFormInputs();
    const apiBaseUrl = game.settings.get(MODULE_ID, SETTINGS.API_BASE_URL);
    const apiKey = game.settings.get(MODULE_ID, SETTINGS.API_KEY);
    const model = game.settings.get(MODULE_ID, SETTINGS.AI_MODEL);
    const temperature = game.settings.get(MODULE_ID, SETTINGS.AI_TEMPERATURE);

    if (!String(this.state.prompt || "").trim()) {
      ui.notifications.warn(game.i18n.localize("AMA.Errors.EmptyPrompt"));
      return;
    }

    this.state.isBusy = true;
    this.state.aiRenderedWebp = null;
    this.state.previewTab = "blueprint";
    this.state.statusText = game.i18n.format("AMA.Status.QueryingAI", { model });
    await this.render();

    try {
      const bp = await generateBlueprintWithAI(this.state.prompt, {
        apiBaseUrl,
        apiKey,
        model,
        temperature,
        gridCols: this.state.gridCols,
        gridRows: this.state.gridRows,
        theme: this.state.theme,
        maxLights: this.state.maxLights,
        darknessOverride: this.#resolveDarknessOverride()
      });
      this.state.blueprint = bp;
      this.state.wallStats = buildOptimizedWalls(bp, this.state.gridSize);
      this.state.statusText = game.i18n.format("AMA.Status.AIReady", { title: bp.title });
    } catch (err) {
      console.error(`[${MODULE_ID}] AI generation failed:`, err);
      ui.notifications.error(`${game.i18n.localize("AMA.Errors.AIFailed")}: ${err.message}`);
      this.state.statusText = `${game.i18n.localize("AMA.Errors.AIFailed")}: ${err.message}`;
    } finally {
      this.state.isBusy = false;
      await this.render();
    }
  }

  static async #onGenerateAiArt() {
    this.#syncFormInputs();
    if (!this.state.blueprint) {
      await MapArchitectApp.#onGenerateProcedural.call(this);
    }

    const imageModel = game.settings.get(MODULE_ID, SETTINGS.IMAGE_MODEL) || "gpt-image-1";
    const webpQuality = Number(game.settings.get(MODULE_ID, SETTINGS.WEBP_QUALITY)) || 0.86;

    this.state.isBusy = true;
    this.state.statusText = game.i18n.format("AMA.Status.QueryingImageAI", { model: imageModel });
    await this.render();

    try {
      const art = await renderBlueprintWithImageAI(this.state.blueprint, {
        gridSize: this.state.gridSize,
        webpQuality,
        wallData: this.state.wallStats,
        imageAiConfig: this.#getImageAiConfig()
      });
      this.state.aiRenderedWebp = art;
      this.state.graphicsMode = GRAPHICS_MODES.AI_EDIT;
      this.state.previewTab = "art";
      this.state.statusText = game.i18n.format("AMA.Status.ImageAIReady", {
        kb: Math.round(art.byteSize / 1024),
        mode: art.imageMode
      });
    } catch (err) {
      console.error(`[${MODULE_ID}] Image AI generation failed:`, err);
      ui.notifications.error(`${game.i18n.localize("AMA.Errors.ImageAIFailed")}: ${err.message}`);
      this.state.statusText = `${game.i18n.localize("AMA.Errors.ImageAIFailed")}: ${err.message}`;
    } finally {
      this.state.isBusy = false;
      await this.render();
    }
  }

  static async #onBuildScene() {
    this.#syncFormInputs();
    if (!this.state.blueprint) {
      await MapArchitectApp.#onGenerateProcedural.call(this);
    }

    this.state.isBusy = true;
    this.state.statusText = game.i18n.localize("AMA.Status.RenderingWebP");
    await this.render();

    try {
      if (this.state.graphicsMode !== GRAPHICS_MODES.PROCEDURAL &&
          this.state.graphicsMode !== GRAPHICS_MODES.AI_EDIT &&
          this.state.customTilesFolder) {
        await this.tileLibrary.scan(this.state.customTilesFolder);
      }

      const webpQuality = Number(game.settings.get(MODULE_ID, SETTINGS.WEBP_QUALITY)) || 0.86;
      const preRenderedWebp = this.state.graphicsMode === GRAPHICS_MODES.AI_EDIT
        ? this.state.aiRenderedWebp
        : null;

      const result = await buildFoundryScene(this.state.blueprint, {
        sceneName: this.state.sceneName || this.state.blueprint.title,
        gridSize: this.state.gridSize,
        uploadFolder: this.state.uploadFolder,
        graphicsMode: this.state.graphicsMode,
        tileLibrary: this.tileLibrary,
        lightAnimation: this.state.lightAnimation,
        fogMode: this.state.fogMode,
        targetMode: this.state.targetMode,
        webpQuality,
        preRenderedWebp,
        imageAiConfig: this.#getImageAiConfig()
      });

      const kb = Math.round(result.stats.byteSize / 1024);
      const summary = game.i18n.format("AMA.Status.SceneBuilt", {
        width: result.stats.width,
        height: result.stats.height,
        kb,
        walls: result.stats.walls,
        lights: result.stats.lights
      });
      this.state.statusText = summary;
      ui.notifications.info(summary);
    } catch (err) {
      console.error(`[${MODULE_ID}] Scene build failed:`, err);
      ui.notifications.error(`${game.i18n.localize("AMA.Errors.BuildFailed")}: ${err.message}`);
      this.state.statusText = `${game.i18n.localize("AMA.Errors.BuildFailed")}: ${err.message}`;
    } finally {
      this.state.isBusy = false;
      await this.render();
    }
  }

  static async #onPickTilesFolder() {
    this.#syncFormInputs();
    const FP = getFilePickerClass();
    const fp = new FP({
      type: "folder",
      current: this.state.customTilesFolder || "assets",
      callback: async (path) => {
        this.state.customTilesFolder = path;
        const scan = await this.tileLibrary.scan(path);
        this.state.tileScanSummary = game.i18n.format("AMA.Status.TilesScanned", scan);
        await game.settings.set(MODULE_ID, SETTINGS.CUSTOM_TILES_FOLDER, path);
        await this.render();
      }
    });
    return fp.browse();
  }

  static async #onPickUploadFolder() {
    this.#syncFormInputs();
    const FP = getFilePickerClass();
    const fp = new FP({
      type: "folder",
      current: this.state.uploadFolder || "assets/ai-maps",
      callback: async (path) => {
        this.state.uploadFolder = path;
        await game.settings.set(MODULE_ID, SETTINGS.UPLOAD_FOLDER, path);
        await this.render();
      }
    });
    return fp.browse();
  }
}
