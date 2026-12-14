/**
 * Builds a minimal, zero-duplicate, collinearly merged set of walls, doors,
 * secret doors, and windows from a validated blueprint.
 *
 * Returns both:
 *  - `foundryWalls`: ready-to-create Foundry VTT WallDocument data objects
 *  - `visualSegments`: normalized grid-space edge segments for 1:1 WebP drawing
 */
export function buildOptimizedWalls(blueprint, gridSize = 100, options = {}) {
  const { gridCols, gridRows, zones, openings } = blueprint;
  const consts = options.wallConstants ?? getDefaultWallConstants();

  // Build cell ownership grid: cell[y][x] = zone or null
  const cell = Array.from({ length: gridRows }, () => Array(gridCols).fill(null));
  for (const z of zones) {
    for (let y = z.y; y < z.y + z.h; y++) {
      for (let x = z.x; x < z.x + z.w; x++) {
        if (y >= 0 && y < gridRows && x >= 0 && x < gridCols) {
          cell[y][x] = z;
        }
      }
    }
  }

  // Edge grids:
  // hEdge[y][x] connects (x, y) -> (x + 1, y) for y in 0..gridRows, x in 0..gridCols-1
  // vEdge[y][x] connects (x, y) -> (x, y + 1) for y in 0..gridRows-1, x in 0..gridCols
  const hEdge = Array.from({ length: gridRows + 1 }, () => Array(gridCols).fill(null));
  const vEdge = Array.from({ length: gridRows }, () => Array(gridCols + 1).fill(null));

  const needsWallBetween = (a, b) => {
    const aEnc = Boolean(a && a.enclosed);
    const bEnc = Boolean(b && b.enclosed);
    if (!aEnc && !bEnc) return false;
    if (aEnc && !bEnc) return true;
    if (!aEnc && bEnc) return true;
    // Both are enclosed: place wall if they belong to different zones
    return a.id !== b.id;
  };

  for (let y = 0; y <= gridRows; y++) {
    for (let x = 0; x < gridCols; x++) {
      const top = y > 0 ? cell[y - 1][x] : null;
      const bottom = y < gridRows ? cell[y][x] : null;
      if (needsWallBetween(top, bottom)) {
        hEdge[y][x] = "wall";
      }
    }
  }

  for (let y = 0; y < gridRows; y++) {
    for (let x = 0; x <= gridCols; x++) {
      const left = x > 0 ? cell[y][x - 1] : null;
      const right = x < gridCols ? cell[y][x] : null;
      if (needsWallBetween(left, right)) {
        vEdge[y][x] = "wall";
      }
    }
  }

  // Apply openings (door, secret, window, archway)
  const openingSegments = [];
  for (const op of openings) {
    const edgeValue = op.type === "archway" ? null : op.type;
    if (op.y1 === op.y2) {
      const y = op.y1;
      for (let x = op.x1; x < op.x2; x++) {
        if (y >= 0 && y <= gridRows && x >= 0 && x < gridCols) {
          hEdge[y][x] = null; // Clear wall so we emit a single opening WallDocument
        }
      }
      if (edgeValue) {
        openingSegments.push({
          orientation: "h",
          x1: op.x1,
          y1: y,
          x2: op.x2,
          y2: y,
          type: edgeValue,
          locked: Boolean(op.locked)
        });
      }
    } else if (op.x1 === op.x2) {
      const x = op.x1;
      for (let y = op.y1; y < op.y2; y++) {
        if (y >= 0 && y < gridRows && x >= 0 && x <= gridCols) {
          vEdge[y][x] = null;
        }
      }
      if (edgeValue) {
        openingSegments.push({
          orientation: "v",
          x1: x,
          y1: op.y1,
          x2: x,
          y2: op.y2,
          type: edgeValue,
          locked: Boolean(op.locked)
        });
      }
    }
  }

  const wallSegments = [];

  // Merge consecutive horizontal wall edges
  for (let y = 0; y <= gridRows; y++) {
    let runStart = null;
    for (let x = 0; x <= gridCols; x++) {
      const isWall = x < gridCols && hEdge[y][x] === "wall";
      if (isWall && runStart === null) {
        runStart = x;
      } else if (!isWall && runStart !== null) {
        wallSegments.push({
          orientation: "h",
          x1: runStart,
          y1: y,
          x2: x,
          y2: y,
          type: "wall",
          locked: false
        });
        runStart = null;
      }
    }
  }

  // Merge consecutive vertical wall edges
  for (let x = 0; x <= gridCols; x++) {
    let runStart = null;
    for (let y = 0; y <= gridRows; y++) {
      const isWall = y < gridRows && vEdge[y][x] === "wall";
      if (isWall && runStart === null) {
        runStart = y;
      } else if (!isWall && runStart !== null) {
        wallSegments.push({
          orientation: "v",
          x1: x,
          y1: runStart,
          x2: x,
          y2: y,
          type: "wall",
          locked: false
        });
        runStart = null;
      }
    }
  }

  const visualSegments = [...wallSegments, ...openingSegments];
  const foundryWalls = visualSegments.map((seg) => segmentToFoundryWall(seg, gridSize, consts));

  return {
    foundryWalls,
    visualSegments,
    cellGrid: cell
  };
}

function segmentToFoundryWall(seg, gridSize, consts) {
  const c = [
    Math.round(seg.x1 * gridSize),
    Math.round(seg.y1 * gridSize),
    Math.round(seg.x2 * gridSize),
    Math.round(seg.y2 * gridSize)
  ];

  if (seg.type === "door" || seg.type === "secret") {
    return {
      c,
      move: consts.MOVE_NORMAL,
      sight: consts.SENSE_NORMAL,
      light: consts.SENSE_NORMAL,
      sound: consts.SENSE_NORMAL,
      door: seg.type === "secret" ? consts.DOOR_SECRET : consts.DOOR_REGULAR,
      ds: seg.locked ? consts.DS_LOCKED : consts.DS_CLOSED
    };
  }

  if (seg.type === "window") {
    return {
      c,
      move: consts.MOVE_NORMAL,
      sight: consts.SENSE_NONE,
      light: consts.SENSE_NONE,
      sound: consts.SENSE_LIMITED,
      door: consts.DOOR_NONE,
      ds: consts.DS_CLOSED
    };
  }

  return {
    c,
    move: consts.MOVE_NORMAL,
    sight: consts.SENSE_NORMAL,
    light: consts.SENSE_NORMAL,
    sound: consts.SENSE_NORMAL,
    door: consts.DOOR_NONE,
    ds: consts.DS_CLOSED
  };
}

export function getDefaultWallConstants() {
  const C = globalThis.CONST ?? {};
  return {
    MOVE_NORMAL: C.WALL_MOVEMENT_TYPES?.NORMAL ?? 20,
    SENSE_NORMAL: C.WALL_SENSE_TYPES?.NORMAL ?? 20,
    SENSE_LIMITED: C.WALL_SENSE_TYPES?.LIMITED ?? 10,
    SENSE_NONE: C.WALL_SENSE_TYPES?.NONE ?? 0,
    DOOR_NONE: C.WALL_DOOR_TYPES?.NONE ?? 0,
    DOOR_REGULAR: C.WALL_DOOR_TYPES?.DOOR ?? 1,
    DOOR_SECRET: C.WALL_DOOR_TYPES?.SECRET ?? 2,
    DS_CLOSED: C.WALL_DOOR_STATES?.CLOSED ?? 0,
    DS_LOCKED: C.WALL_DOOR_STATES?.LOCKED ?? 2
  };
}
