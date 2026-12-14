const IMAGE_EXTENSIONS = [".webp", ".png", ".jpg", ".jpeg"];

const FLOOR_KEYWORDS = {
  wood_dark: ["dark_wood", "wood_dark", "darkwood", "ebony", "plank_dark"],
  wood: ["wood", "plank", "timber", "floor_wood", "parquet"],
  flagstone: ["flagstone", "slate", "crypt_floor", "dungeon_floor", "tile_stone"],
  stone: ["stone", "rock", "granite", "floor_stone", "brick_floor"],
  cobble: ["cobble", "paving", "street", "road", "pavement"],
  dirt: ["dirt", "mud", "earth", "soil", "path"],
  sand: ["sand", "desert", "dune"],
  grass: ["grass", "meadow", "lawn", "turf", "forest_floor"],
  marble: ["marble", "palace", "polished"],
  mosaic: ["mosaic", "temple", "ornate"]
};

const PROP_KEYWORDS = {
  bar_counter: ["bar", "counter"],
  table_round: ["round_table", "table_round"],
  table_rect: ["table", "desk"],
  chair: ["chair", "stool"],
  bench: ["bench", "pew"],
  bed: ["bed", "cot", "bunk"],
  rug: ["rug", "carpet", "tapestry"],
  bookshelf: ["bookshelf", "bookcase", "shelf", "library"],
  crate: ["crate", "box"],
  barrel: ["barrel", "keg", "cask"],
  chest: ["chest", "treasure"],
  hearth: ["hearth", "fireplace"],
  brazier: ["brazier", "fire_bowl", "firepit"],
  campfire: ["campfire", "bonfire", "fire"],
  pillar: ["pillar", "column"],
  statue: ["statue", "monument", "idol"],
  altar: ["altar", "shrine"],
  sarcophagus: ["sarcophagus", "coffin", "tomb"],
  fountain: ["fountain", "basin"],
  tree: ["tree", "oak", "pine", "canopy", "palm"],
  bush: ["bush", "shrub", "hedge"],
  rock: ["rock", "boulder", "stone_pile"],
  cart: ["cart", "wagon", "carriage"],
  stall: ["stall", "tent", "awning", "market"],
  stairs_up: ["stairs_up", "stair_up"],
  stairs_down: ["stairs_down", "stair_down", "stairs"],
  well: ["well"]
};

function getFilePickerClass() {
  return globalThis.foundry?.applications?.apps?.FilePicker?.implementation
    ?? globalThis.foundry?.applications?.apps?.FilePicker
    ?? globalThis.FilePicker;
}

/**
 * Scan a Foundry Data folder for tile textures & prop sprites and classify them by filename.
 */
export class CustomTileLibrary {
  constructor() {
    this.folder = "";
    this.floors = new Map();
    this.props = new Map();
    this.allFiles = [];
    this.imageCache = new Map();
  }

  /**
   * Browse a folder inside Foundry's "data" source.
   * @param {string} folder
   * @param {number} [maxDepth=3]
   * @returns {Promise<{ totalFiles: number, matchedFloors: number, matchedProps: number }>}
   */
  async scan(folder, maxDepth = 3) {
    this.folder = (folder || "").trim().replace(/^\/+|\/+$/g, "");
    this.floors.clear();
    this.props.clear();
    this.allFiles = [];

    if (!this.folder) {
      return { totalFiles: 0, matchedFloors: 0, matchedProps: 0 };
    }

    const FP = getFilePickerClass();
    if (!FP?.browse) {
      return { totalFiles: 0, matchedFloors: 0, matchedProps: 0 };
    }

    const collected = new Set();
    const walk = async (target, depth) => {
      try {
        const res = await FP.browse("data", target, { extensions: IMAGE_EXTENSIONS });
        for (const f of res.files ?? []) {
          collected.add(f);
        }
        if (depth < maxDepth) {
          for (const dir of res.dirs ?? []) {
            await walk(dir, depth + 1);
          }
        }
      } catch (err) {
        console.warn(`[ai-map-architect] Failed to browse tile folder "${target}":`, err);
      }
    };

    await walk(this.folder, 0);
    this.allFiles = Array.from(collected);

    for (const filePath of this.allFiles) {
      this.#classifyFile(filePath);
    }

    return {
      totalFiles: this.allFiles.length,
      matchedFloors: this.floors.size,
      matchedProps: this.props.size
    };
  }

  #classifyFile(filePath) {
    const filename = filePath.split("/").pop()?.toLowerCase() ?? "";

    for (const [floorType, keywords] of Object.entries(FLOOR_KEYWORDS)) {
      if (keywords.some((kw) => filename.includes(kw))) {
        if (!this.floors.has(floorType)) this.floors.set(floorType, []);
        this.floors.get(floorType).push(filePath);
      }
    }

    for (const [propType, keywords] of Object.entries(PROP_KEYWORDS)) {
      if (keywords.some((kw) => filename.includes(kw))) {
        if (!this.props.has(propType)) this.props.set(propType, []);
        this.props.get(propType).push(filePath);
      }
    }
  }

  /**
   * Pick a deterministic image URL for a floor type or prop type.
   */
  pickFloor(floorType, seed = 0) {
    const list = this.floors.get(floorType);
    if (!list || list.length === 0) return null;
    return list[Math.abs(seed) % list.length];
  }

  pickProp(propType, seed = 0) {
    const list = this.props.get(propType);
    if (!list || list.length === 0) return null;
    return list[Math.abs(seed) % list.length];
  }

  /**
   * Preload and cache an HTMLImageElement for canvas compositing.
   * @param {string} src
   * @returns {Promise<HTMLImageElement|null>}
   */
  async loadImage(src) {
    if (!src) return null;
    if (this.imageCache.has(src)) return this.imageCache.get(src);

    const promise = new Promise((resolve) => {
      const img = new Image();
      if (/^https?:/i.test(src) && !src.startsWith(globalThis.location?.origin ?? "")) {
        img.crossOrigin = "anonymous";
      }
      const timer = setTimeout(() => resolve(null), 8000);
      img.onload = () => {
        clearTimeout(timer);
        resolve(img);
      };
      img.onerror = () => {
        clearTimeout(timer);
        resolve(null);
      };
      img.src = src;
    });

    const loaded = await promise;
    if (loaded) this.imageCache.set(src, loaded);
    return loaded;
  }
}
