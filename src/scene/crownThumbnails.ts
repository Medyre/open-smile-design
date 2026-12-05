/**
 * The pictures of crown sets and single crowns in the library windows, drawn by the same renderer as the design
 * on a dark studio background, and kept once drawn.
 */
import type { ToothDesign } from "../core/view";
import {
  activeNaturalSet,
  type NaturalSetId,
  NATURAL_SURFACE_CHARACTER,
  naturalCrownForm,
  toNaturalCrownFormRecord,
} from "../library";
import {
  collectionClassScales,
  createCollectionCrownForm,
  type CrownCollection,
  type CrownFdi,
} from "../teeth";
import { type Oklch } from "./colors";
import { NEUTRAL_LIGHTING, type PhotoLighting } from "./photoLight";
import { type Crown3dRenderItem, getRenderer, renderCrowns3d } from "./crownRender";

export const THUMB_SLOTS: readonly { readonly fdi: CrownFdi; readonly apparentWidth: number; readonly zenithDrop: number; readonly tiltDeg: number }[] = [
  { fdi: 13, apparentWidth: 0.65, zenithDrop: 0.25, tiltDeg: -4 },
  { fdi: 12, apparentWidth: 0.74, zenithDrop: 0.78, tiltDeg: -3 },
  { fdi: 11, apparentWidth: 1.0, zenithDrop: 0, tiltDeg: -1.2 },
  { fdi: 21, apparentWidth: 1.0, zenithDrop: 0, tiltDeg: 1.2 },
  { fdi: 22, apparentWidth: 0.74, zenithDrop: 0.78, tiltDeg: 3 },
  { fdi: 23, apparentWidth: 0.65, zenithDrop: 0.25, tiltDeg: 4 },
];

export const thumbnailCache = new Map<string, string>();

/**
 * Renders a 3D studio-lit enamel preview thumbnail for a starter crown
 * collection using the same WebGL2 PBR renderer as the live portrait scene.
 * Returns a cached PNG data URL, or null when WebGL2 is unavailable.
 */
export function renderCollectionThumbnail(collection: CrownCollection): string | null {
  const hit = thumbnailCache.get(collection.id);
  if (hit) return hit;
  const r = getRenderer();
  if (!r) return null;

  const gap = 0.22;
  const placed = THUMB_SLOTS.map((slot) => {
    const form = createCollectionCrownForm(slot.fdi, collection);
    const scales = collectionClassScales(collection, slot.fdi);
    const width = form.parameters.widthMm * slot.apparentWidth * scales.widthScale;
    const length = form.parameters.lengthMm * scales.lengthScale;
    return { slot, form, width, length };
  });
  const totalWidth = placed.reduce((sum, item) => sum + item.width, 0) + gap * (placed.length - 1);
  let cursor = -totalWidth / 2;

  const items: Crown3dRenderItem[] = placed.map(({ slot, form, width, length }) => {
    const cx = cursor + width / 2;
    cursor += width + gap;
    const rad = (slot.tiltDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const outline = form.outline.map(({ x, y }) => {
      const lx = (x / form.parameters.widthMm) * width;
      const ly = (y / form.parameters.lengthMm) * length;
      return {
        x: cx + lx * cos - ly * sin,
        y: slot.zenithDrop + lx * sin + ly * cos,
      };
    });
    const enamel: Oklch = { l: 0.945, c: 0.022, h: 88, a: 1 };
    const dentin: Oklch = { l: 0.82, c: 0.058, h: 78, a: 1 };
    const tooth: ToothDesign = {
      fdi: slot.fdi,
      outline,
      origin: "proposed",
      state: "designed",
      form: {
        id: form.id,
        version: form.version,
        params: {
          ...form.parameters,
          lobeRelief: collection.surface.lobeRelief,
          microTexture: collection.surface.microTexture,
          translucency: collection.surface.translucency,
          gloss: collection.surface.gloss,
        },
      },
    };
    return { tooth, enamel, dentin, surface: collection.surface };
  });

  const studioLighting: PhotoLighting = {
    ...NEUTRAL_LIGHTING,
    exposure: 0.96,
    highlightCeiling: 0.94,
    blackFloor: 0.05,
    keyX: -0.32,
  };

  const rendered = renderCrowns3d(
    items,
    { minX: -27, minY: -1.4, maxX: 27, maxY: 13.8 },
    7.5,
    collection.family,
    studioLighting,
  );
  if (!rendered) return null;

  try {
    const url = rendered.canvas.toDataURL("image/png");
    thumbnailCache.set(collection.id, url);
    return url;
  } catch {
    return null;
  }
}

export const singleThumbnailCache = new Map<string, string>();

/**
 * Renders a studio-lit 3D enamel preview thumbnail for a single FDI tooth
 * from a curated starter collection. Cached per (fdi, collection.id).
 */
export function renderSingleCrownThumbnail(fdi: CrownFdi, collection: CrownCollection): string | null {
  const key = `${fdi}:${collection.id}`;
  const hit = singleThumbnailCache.get(key);
  if (hit) return hit;
  const r = getRenderer();
  if (!r) return null;

  const form = createCollectionCrownForm(fdi, collection);
  const scales = collectionClassScales(collection, fdi);
  const width = form.parameters.widthMm * scales.widthScale;
  const length = form.parameters.lengthMm * scales.lengthScale;
  const outline = form.outline.map(({ x, y }) => ({
    x: (x / form.parameters.widthMm) * width,
    y: (y / form.parameters.lengthMm) * length,
  }));
  const enamel: Oklch = { l: 0.945, c: 0.022, h: 88, a: 1 };
  const dentin: Oklch = { l: 0.82, c: 0.058, h: 78, a: 1 };
  const tooth: ToothDesign = {
    fdi,
    outline,
    origin: "proposed",
    state: "designed",
    form: {
      id: form.id,
      version: form.version,
      params: {
        ...form.parameters,
        lobeRelief: collection.surface.lobeRelief,
        microTexture: collection.surface.microTexture,
        translucency: collection.surface.translucency,
        gloss: collection.surface.gloss,
      },
    },
  };

  const studioLighting: PhotoLighting = {
    ...NEUTRAL_LIGHTING,
    exposure: 0.96,
    highlightCeiling: 0.94,
    blackFloor: 0.05,
    keyX: -0.32,
  };

  const halfW = Math.max(width * 0.72, 5.2);
  const padTop = 1.1;
  const padBottom = Math.max(length + 1.4, 12.2);
  const rendered = renderCrowns3d(
    [{ tooth, enamel, dentin, surface: collection.surface }],
    { minX: -halfW, minY: -padTop, maxX: halfW, maxY: padBottom },
    12,
    collection.family,
    studioLighting,
  );
  if (!rendered) return null;

  try {
    const url = rendered.canvas.toDataURL("image/png");
    singleThumbnailCache.set(key, url);
    return url;
  } catch {
    return null;
  }
}

export function renderNaturalCollectionThumbnail(set: NaturalSetId = activeNaturalSet()): string | null {
  const cacheId = `__natural__${set}`;
  const hit = thumbnailCache.get(cacheId);
  if (hit) return hit;
  const r = getRenderer();
  if (!r) return null;

  const placed = THUMB_SLOTS.map((slot) => {
    const form = naturalCrownForm(slot.fdi, undefined, set);
    if (!form) return null;
    const width = form.parameters.widthMm * slot.apparentWidth;
    const length = form.parameters.lengthMm;
    return { slot, form, width, length };
  });
  if (placed.some((item) => item === null)) return null;
  const valid = placed.filter((item): item is NonNullable<typeof item> => item !== null);
  const gap = 0.22;
  const totalWidth = valid.reduce((sum, item) => sum + item.width, 0) + gap * (valid.length - 1);
  let cursor = -totalWidth / 2;

  const items: Crown3dRenderItem[] = valid.map(({ slot, form, width, length }) => {
    const cx = cursor + width / 2;
    cursor += width + gap;
    const rad = (slot.tiltDeg * Math.PI) / 180;
    const cos = Math.cos(rad);
    const sin = Math.sin(rad);
    const outline = form.outline.map(({ x, y }) => {
      const lx = (x / form.parameters.widthMm) * width;
      const ly = (y / form.parameters.lengthMm) * length;
      return {
        x: cx + lx * cos - ly * sin,
        y: slot.zenithDrop + lx * sin + ly * cos,
      };
    });
    const enamel: Oklch = { l: 0.945, c: 0.022, h: 88, a: 1 };
    const dentin: Oklch = { l: 0.82, c: 0.058, h: 78, a: 1 };
    const tooth: ToothDesign = {
      fdi: slot.fdi,
      outline,
      origin: "proposed",
      state: "designed",
      form: toNaturalCrownFormRecord(form),
    };
    return { tooth, enamel, dentin, surface: NATURAL_SURFACE_CHARACTER };
  });

  const studioLighting: PhotoLighting = {
    ...NEUTRAL_LIGHTING,
    exposure: 0.96,
    highlightCeiling: 0.94,
    blackFloor: 0.05,
    keyX: -0.32,
  };

  const rendered = renderCrowns3d(
    items,
    { minX: -27, minY: -1.4, maxX: 27, maxY: 13.8 },
    7.5,
    "ovoid",
    studioLighting,
  );
  if (!rendered) return null;

  try {
    const url = rendered.canvas.toDataURL("image/png");
    thumbnailCache.set(cacheId, url);
    return url;
  } catch {
    return null;
  }
}

export function renderSingleNaturalCrownThumbnail(fdi: CrownFdi): string | null {
  const key = `${fdi}:__natural__${activeNaturalSet()}`;
  const hit = singleThumbnailCache.get(key);
  if (hit) return hit;
  const r = getRenderer();
  if (!r) return null;
  const form = naturalCrownForm(fdi);
  if (!form) return null;

  const width = form.parameters.widthMm;
  const length = form.parameters.lengthMm;
  const enamel: Oklch = { l: 0.945, c: 0.022, h: 88, a: 1 };
  const dentin: Oklch = { l: 0.82, c: 0.058, h: 78, a: 1 };
  const tooth: ToothDesign = {
    fdi,
    outline: form.outline,
    origin: "proposed",
    state: "designed",
    form: toNaturalCrownFormRecord(form),
  };

  const studioLighting: PhotoLighting = {
    ...NEUTRAL_LIGHTING,
    exposure: 0.96,
    highlightCeiling: 0.94,
    blackFloor: 0.05,
    keyX: -0.32,
  };

  const halfW = Math.max(width * 0.72, 5.2);
  const padTop = 1.1;
  const padBottom = Math.max(length + 1.4, 12.2);
  const rendered = renderCrowns3d(
    [{ tooth, enamel, dentin, surface: NATURAL_SURFACE_CHARACTER }],
    { minX: -halfW, minY: -padTop, maxX: halfW, maxY: padBottom },
    12,
    "ovoid",
    studioLighting,
  );
  if (!rendered) return null;

  try {
    const url = rendered.canvas.toDataURL("image/png");
    singleThumbnailCache.set(key, url);
    return url;
  } catch {
    return null;
  }
}
