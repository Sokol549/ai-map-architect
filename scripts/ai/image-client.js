import { IMAGE_API_MODES } from "../constants.js";

/**
 * Pick the closest OpenAI image API size string for the blueprint's aspect ratio.
 */
export function selectImageApiSize(gridCols, gridRows) {
  const ratio = gridCols / Math.max(1, gridRows);
  if (ratio > 1.2) return "1536x1024";
  if (ratio < 0.83) return "1024x1536";
  return "1024x1024";
}

/**
 * Resolve OpenAI-compatible image endpoint URLs.
 */
export function resolveImageEndpoint(baseUrl, mode) {
  const clean = String(baseUrl || "https://api.openai.com/v1")
    .trim()
    .replace(/\/+(chat\/completions|images\/edits|images\/generations)$/i, "")
    .replace(/\/+$/, "");

  if (mode === IMAGE_API_MODES.CHAT_MULTIMODAL) return `${clean}/chat/completions`;
  if (mode === IMAGE_API_MODES.IMAGES_GENERATIONS) return `${clean}/images/generations`;
  return `${clean}/images/edits`;
}

/**
 * Determine effective image API mode from explicit setting or URL/model heuristics.
 */
export function resolveEffectiveImageMode(configuredMode, baseUrl, model) {
  if (configuredMode && configuredMode !== IMAGE_API_MODES.AUTO) {
    return configuredMode;
  }
  const url = String(baseUrl || "").toLowerCase();
  const m = String(model || "").toLowerCase();
  if (url.includes("openrouter.ai") || /gemini|flash-image|pro-image|gpt-4o|gpt-5/.test(m)) {
    return IMAGE_API_MODES.CHAT_MULTIMODAL;
  }
  return IMAGE_API_MODES.IMAGES_EDITS;
}

/**
 * Build a strict top-down orthographic battle-map rendering prompt from the blueprint.
 */
export function buildStrictImagePrompt(blueprint, userPrompt = "", customStyle = "") {
  const zoneDesc = (blueprint.zones ?? [])
    .slice(0, 12)
    .map((z) => `${z.name || z.id} (${z.kind}, ${z.floor} floor at x:${z.x}..${z.x + z.w}, y:${z.y}..${z.y + z.h})`)
    .join("; ");

  const propSummary = summarizeProps(blueprint.props ?? []);
  const styleLine = customStyle?.trim()
    ? customStyle.trim()
    : "Rich hand-painted RPG battlemap art style (Forgotten Adventures / Dungeon Alchemist quality), crisp stone/wood textures, natural contact shadows, atmospheric lighting.";

  return [
    "Transform the provided architectural reference layout into a finished, highly detailed 2D tabletop RPG battle map.",
    "STRICT GEOMETRY & PERSPECTIVE CONSTRAINTS (CRITICAL):",
    "- STRICT 90-degree flat orthographic top-down camera directly overhead (ZERO isometric tilt, ZERO 3D perspective vanishing point).",
    "- PRESERVE EXACTLY the positions, thickness, and alignment of every wall, door, window, water body, and room boundary shown in the reference image so they align 1:1 with Foundry VTT walls.",
    "- DO NOT draw any grid lines, numbers, labels, text, UI, compass roses, tokens, characters, or borders.",
    "- Keep doorways clearly openable and unobstructed, and secret doors visually disguised as normal wall texture.",
    `Theme: ${blueprint.theme}. Title: ${blueprint.title}. Grid: ${blueprint.gridCols}x${blueprint.gridRows}.`,
    userPrompt ? `Scene description: ${userPrompt}` : "",
    zoneDesc ? `Zones: ${zoneDesc}.` : "",
    propSummary ? `Key props & terrain details: ${propSummary}.` : "",
    `Art style: ${styleLine}`
  ].filter(Boolean).join("\n");
}

function summarizeProps(props) {
  const counts = new Map();
  for (const p of props) {
    counts.set(p.type, (counts.get(p.type) ?? 0) + 1);
  }
  return Array.from(counts.entries())
    .slice(0, 14)
    .map(([type, count]) => `${count}x ${type.replace(/_/g, " ")}`)
    .join(", ");
}

/**
 * Extract an image source (`data:...` URL, base64 payload, or `https://...` URL)
 * from either `/images/*` or multimodal `/chat/completions` responses.
 */
export function extractImagePayload(payload) {
  // Standard OpenAI /images/edits and /images/generations format
  const firstData = payload?.data?.[0];
  if (firstData?.b64_json) {
    return { kind: "base64", data: firstData.b64_json, mime: "image/png" };
  }
  if (firstData?.url) {
    return { kind: "url", url: firstData.url };
  }

  // OpenRouter / Gemini / multimodal chat completions format
  const message = payload?.choices?.[0]?.message;
  const images = message?.images;
  if (Array.isArray(images) && images.length > 0) {
    const imgUrl = images[0]?.image_url?.url ?? images[0]?.url;
    if (imgUrl) return classifyImageString(imgUrl);
  }

  const content = message?.content;
  if (Array.isArray(content)) {
    for (const part of content) {
      if (part?.type === "image_url" && part?.image_url?.url) {
        return classifyImageString(part.image_url.url);
      }
      if (part?.type === "image" && part?.source?.data) {
        return { kind: "base64", data: part.source.data, mime: part.source.media_type || "image/png" };
      }
    }
  }

  if (typeof content === "string") {
    const dataUriMatch = content.match(/data:image\/[a-zA-Z0-9+.-]+;base64,[A-Za-z0-9+/=]+/);
    if (dataUriMatch) return { kind: "dataUrl", url: dataUriMatch[0] };

    const mdUrlMatch = content.match(/!\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/);
    if (mdUrlMatch) return { kind: "url", url: mdUrlMatch[1] };
  }

  throw new Error("Image AI response did not contain an image payload.");
}

function classifyImageString(str) {
  if (str.startsWith("data:")) {
    return { kind: "dataUrl", url: str };
  }
  if (/^https?:\/\//i.test(str)) {
    return { kind: "url", url: str };
  }
  return { kind: "base64", data: str, mime: "image/png" };
}

/**
 * Generate a battle map image using Model #2 (OpenAI-compatible Image Edit / Multimodal / Generation).
 *
 * @param {object} blueprint
 * @param {Blob|null} referenceBlob - Exact layout PNG rendered from the blueprint
 * @param {object} config
 * @returns {Promise<{ kind: string, data?: string, url?: string, mime?: string, prompt: string, mode: string }>}
 */
export async function generateMapImageWithAI(blueprint, referenceBlob, config = {}) {
  const baseUrl = config.imageApiBaseUrl || config.apiBaseUrl || "https://api.openai.com/v1";
  const apiKey = String(config.imageApiKey || config.apiKey || "").trim();
  const model = String(config.imageModel || "gpt-image-1").trim();
  const mode = resolveEffectiveImageMode(config.imageApiMode, baseUrl, model);
  const prompt = buildStrictImagePrompt(blueprint, config.userPrompt, config.imageStylePrompt);
  const fetchImpl = config.fetchImpl ?? globalThis.fetch;

  if (typeof fetchImpl !== "function") {
    throw new Error("Fetch API is not available.");
  }

  if (mode === IMAGE_API_MODES.CHAT_MULTIMODAL) {
    const endpoint = resolveImageEndpoint(baseUrl, IMAGE_API_MODES.CHAT_MULTIMODAL);
    const refDataUrl = referenceBlob ? await blobToDataUrl(referenceBlob) : null;
    const userContent = refDataUrl
      ? [
          { type: "text", text: prompt },
          { type: "image_url", image_url: { url: refDataUrl } }
        ]
      : prompt;

    const headers = { "Content-Type": "application/json" };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model,
        modalities: ["image", "text"],
        messages: [{ role: "user", content: userContent }]
      })
    });

    const text = await res.text();
    if (!res.ok) {
      throw new Error(`Image AI error (${res.status}): ${text.slice(0, 300)}`);
    }
    const extracted = extractImagePayload(JSON.parse(text));
    return { ...extracted, prompt, mode };
  }

  if (mode === IMAGE_API_MODES.IMAGES_EDITS && referenceBlob) {
    const endpoint = resolveImageEndpoint(baseUrl, IMAGE_API_MODES.IMAGES_EDITS);
    const formData = new FormData();
    formData.append("model", model);
    formData.append("prompt", prompt);
    formData.append("size", selectImageApiSize(blueprint.gridCols, blueprint.gridRows));
    formData.append("image", referenceBlob, "blueprint-layout.png");

    const headers = {};
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers,
      body: formData
    });

    const text = await res.text();
    if (res.ok) {
      const extracted = extractImagePayload(JSON.parse(text));
      return { ...extracted, prompt, mode };
    }

    // If /images/edits is unsupported by a proxy/provider, try /images/generations
    if (res.status !== 404 && res.status !== 405 && !/edits/i.test(text)) {
      throw new Error(`Image Edit API error (${res.status}): ${text.slice(0, 300)}`);
    }
  }

  // /images/generations fallback or explicit mode
  const genEndpoint = resolveImageEndpoint(baseUrl, IMAGE_API_MODES.IMAGES_GENERATIONS);
  const headers = { "Content-Type": "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const res = await fetchImpl(genEndpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model,
      prompt,
      size: selectImageApiSize(blueprint.gridCols, blueprint.gridRows)
    })
  });

  const text = await res.text();
  if (!res.ok) {
    throw new Error(`Image Generation API error (${res.status}): ${text.slice(0, 300)}`);
  }

  const extracted = extractImagePayload(JSON.parse(text));
  return { ...extracted, prompt, mode: IMAGE_API_MODES.IMAGES_GENERATIONS };
}

async function blobToDataUrl(blob) {
  if (typeof FileReader !== "undefined") {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error || new Error("FileReader failed"));
      reader.readAsDataURL(blob);
    });
  }
  const buf = Buffer.from(await blob.arrayBuffer());
  return `data:${blob.type || "image/png"};base64,${buf.toString("base64")}`;
}
