export const MODULE_ID = "ai-map-architect";

export const SETTINGS = {
  API_BASE_URL: "apiBaseUrl",
  API_KEY: "apiKey",
  AI_MODEL: "aiModel",
  AI_TEMPERATURE: "aiTemperature",
  IMAGE_API_BASE_URL: "imageApiBaseUrl",
  IMAGE_API_KEY: "imageApiKey",
  IMAGE_MODEL: "imageModel",
  IMAGE_API_MODE: "imageApiMode",
  IMAGE_STYLE_PROMPT: "imageStylePrompt",
  UPLOAD_FOLDER: "uploadFolder",
  CUSTOM_TILES_FOLDER: "customTilesFolder",
  DEFAULT_GRID_SIZE: "defaultGridSize",
  DEFAULT_MAX_LIGHTS: "defaultMaxLights",
  LIGHT_ANIMATION: "lightAnimation",
  WEBP_QUALITY: "webpQuality",
  FOG_MODE: "fogMode"
};

export const THEMES = {
  AUTO: "auto",
  DUNGEON: "dungeon",
  INTERIOR: "interior",
  CRYPT: "crypt",
  OUTDOOR_CITY: "outdoor_city",
  FOREST: "forest"
};

export const GRAPHICS_MODES = {
  AI_EDIT: "ai_edit",
  HYBRID: "hybrid",
  PROCEDURAL: "procedural",
  CUSTOM_FOLDER: "custom_folder"
};

export const IMAGE_API_MODES = {
  AUTO: "auto",
  IMAGES_EDITS: "images_edits",
  CHAT_MULTIMODAL: "chat_multimodal",
  IMAGES_GENERATIONS: "images_generations"
};

export const FLOOR_TYPES = [
  "stone",
  "flagstone",
  "wood",
  "wood_dark",
  "cobble",
  "dirt",
  "sand",
  "grass",
  "marble",
  "mosaic"
];

export const PROP_TYPES = [
  "table_rect",
  "table_round",
  "bar_counter",
  "chair",
  "bench",
  "bed",
  "rug",
  "bookshelf",
  "crate",
  "barrel",
  "chest",
  "hearth",
  "brazier",
  "pillar",
  "statue",
  "altar",
  "sarcophagus",
  "fountain",
  "tree",
  "bush",
  "rock",
  "cart",
  "stall",
  "campfire",
  "stairs_up",
  "stairs_down",
  "well"
];

export const OPENING_TYPES = ["door", "secret", "window", "archway"];

export const THEME_DEFAULTS = {
  dungeon: {
    exteriorFill: "void",
    ambientFloor: "stone",
    defaultDarkness: 0.85,
    wallStyle: "stone"
  },
  interior: {
    exteriorFill: "cobble",
    ambientFloor: "wood",
    defaultDarkness: 0.35,
    wallStyle: "timber"
  },
  crypt: {
    exteriorFill: "void",
    ambientFloor: "flagstone",
    defaultDarkness: 0.92,
    wallStyle: "obsidian"
  },
  outdoor_city: {
    exteriorFill: "cobble",
    ambientFloor: "cobble",
    defaultDarkness: 0.15,
    wallStyle: "stone"
  },
  forest: {
    exteriorFill: "grass",
    ambientFloor: "dirt",
    defaultDarkness: 0.25,
    wallStyle: "timber"
  }
};

export const PRESET_PROMPTS = [
  {
    id: "tavern",
    labelKey: "AMA.Presets.Tavern",
    theme: "interior",
    prompt: "Уютная двухзальная таверна с барной стойкой, кухней, кладовой, камином, столами для посетителей и небольшим задним двором с повозкой и колодцем."
  },
  {
    id: "dungeon",
    labelKey: "AMA.Presets.Dungeon",
    theme: "dungeon",
    prompt: "Подземелье с входным залом, караулкой, тюремными камерами с решётками-дверями, пыточной, тайным ходом и главным залом с колоннами и жаровнями."
  },
  {
    id: "street",
    labelKey: "AMA.Presets.Street",
    theme: "outdoor_city",
    prompt: "Уличная площадь восточного или средневекового города для засады: мощёная дорога, торговые палатки, 2-3 дома с входами и окнами, повозка, колодец и переулки."
  },
  {
    id: "crypt",
    labelKey: "AMA.Presets.Crypt",
    theme: "crypt",
    prompt: "Древний склеп некроманта: длинный коридор с колоннами, боковые усыпальницы с саркофагами, секретная комната с алтарём, подземный ручей и ритуальный зал."
  },
  {
    id: "forest",
    labelKey: "AMA.Presets.Forest",
    theme: "forest",
    prompt: "Лесной лагерь разбойников на поляне у ручья: деревянная хижина, костёр в центре, телега с ящиками и бочками, деревья и валуны для укрытий."
  }
];
