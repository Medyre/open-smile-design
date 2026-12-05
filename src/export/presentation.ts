/**
 * Self-contained offline presentation (single HTML file, no server,
 * no account, no external assets or network requests).
 *
 * Includes interactive Before / After wipe slider, Side-by-side, After, and
 * Before views, plus a clean print-to-PDF sheet (`@media print`).
 */
import { shadeName } from "../core/shade";
import type { WaxupLayer } from "../waxup/projection";
import type { ViewPlan } from "../core/view";
import { loadPhoto, paintScene, scenePalette } from "../scene/paint";
import { crownCollectionOf } from "../scene/designCrowns";

const MAX_PRESENTATION_EDGE = 1600;
const JPEG_QUALITY = 0.92;

export type PresentationMeta = {
  readonly title?: string;
  readonly libraryLabel?: string;
  readonly shadeLabel?: string;
  readonly designedCount: number;
  readonly hasWaxup: boolean;
  readonly widthPx: number;
  readonly heightPx: number;
};

export type PatientPresentationInput = {
  readonly beforeDataUrl: string;
  readonly afterDataUrl: string;
  readonly meta: PresentationMeta;
  /** A pair's retracted photograph, before and after: its own view (Teeth), beside the face. */
  readonly retracted?: { readonly beforeDataUrl: string; readonly afterDataUrl: string; readonly widthPx: number; readonly heightPx: number };
};

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function summarizePlan(plan: ViewPlan, hasWaxup: boolean, title?: string): PresentationMeta {
  const designed = plan.teeth.filter((tooth) => tooth.state !== "kept");
  const collection = crownCollectionOf(plan);
  const shades = Array.from(new Set(designed.map((tooth) => shadeName(tooth.shade))));
  const familyName = plan.crownFamily
    ? plan.crownFamily.charAt(0).toUpperCase() + plan.crownFamily.slice(1)
    : undefined;
  return {
    title: title?.trim() || "Smile design",
    libraryLabel: hasWaxup ? "Aligned wax-up" : collection?.name ?? familyName,
    shadeLabel: shades.length === 1 ? shades[0] : shades.length > 1 ? shades.join(" / ") : undefined,
    designedCount: designed.length,
    hasWaxup,
    widthPx: plan.photo?.widthPx ?? 1200,
    heightPx: plan.photo?.heightPx ?? 900,
  };
}

/** Build a completely self-contained offline HTML presentation document. */
export function buildPatientPresentationHtml({ beforeDataUrl, afterDataUrl, meta, retracted }: PatientPresentationInput): string {
  const title = escapeHtml(meta.title || "Smile design");
  const aspectRatio = `${Math.max(1, Math.round(meta.widthPx))} / ${Math.max(1, Math.round(meta.heightPx))}`;
  const tags: string[] = [];
  if (meta.libraryLabel) tags.push(meta.libraryLabel);
  if (meta.shadeLabel) tags.push(`Shade ${meta.shadeLabel}`);
  const subtitle = tags.length > 0 ? escapeHtml(tags.join(" · ")) : "";

  // Use safe attributes — data URLs only contain base64/mime characters
  const safeBefore = escapeHtml(beforeDataUrl);
  const safeAfter = escapeHtml(afterDataUrl);
  const ratio = (w: number, h: number) => `${Math.max(1, Math.round(w))} / ${Math.max(1, Math.round(h))}`;
  // The two photographs of a pair: the face and the teeth (the retracted photograph), each shown in the same views.
  const photos = retracted ? `<div class="segmented" role="group" aria-label="Photograph"
          data-face-before="${safeBefore}" data-face-after="${safeAfter}" data-face-ratio="${escapeHtml(aspectRatio)}"
          data-teeth-before="${escapeHtml(retracted.beforeDataUrl)}" data-teeth-after="${escapeHtml(retracted.afterDataUrl)}" data-teeth-ratio="${escapeHtml(ratio(retracted.widthPx, retracted.heightPx))}">
          <button type="button" data-photo="face" aria-pressed="true">Face</button>
          <button type="button" data-photo="teeth" aria-pressed="false">Teeth</button>
        </div>` : "";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${title}</title>
<style>
  :root {
    --bg: #261920;
    --bg-deep: #1b1117;
    --surface: #2d1e27;
    --line: #4b3441;
    --text: #f0e8ec;
    --muted: #b7a2ae;
    --accent: #7a2944;
    --accent-edge: #9b4360;
    --radius: 14px;
    --font: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
  }
  * { box-sizing: border-box; }
  html, body {
    margin: 0;
    padding: 0;
    min-height: 100%;
    background: var(--bg-deep);
    color: var(--text);
    font-family: var(--font);
    -webkit-font-smoothing: antialiased;
  }
  .shell {
    min-height: 100vh;
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
    gap: 12px;
    padding: 14px 20px 18px;
    max-width: 1440px;
    margin: 0 auto;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    flex-wrap: wrap;
  }
  .brand {
    display: flex;
    align-items: baseline;
    gap: 12px;
    min-width: 0;
  }
  .brand h1 {
    margin: 0;
    font-size: 1rem;
    font-weight: 600;
    letter-spacing: -0.01em;
  }
  .brand .meta {
    color: var(--muted);
    font-size: 0.85rem;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .segmented {
    display: inline-flex;
    background: var(--surface);
    border: 1px solid var(--line);
    border-radius: 10px;
    padding: 3px;
    gap: 2px;
  }
  button {
    font: inherit;
    font-size: 0.85rem;
    color: var(--muted);
    background: transparent;
    border: 0;
    border-radius: 7px;
    padding: 7px 12px;
    cursor: pointer;
    transition: background-color 120ms ease, color 120ms ease;
  }
  button:hover { color: var(--text); background: rgba(255,255,255,0.06); }
  button[aria-pressed="true"] {
    background: var(--accent);
    color: var(--text);
  }
  button.primary {
    background: var(--surface);
    border: 1px solid var(--line);
    color: var(--text);
  }
  button.primary:hover { border-color: var(--accent-edge); }
  button:focus-visible {
    outline: 2px solid #d49aad;
    outline-offset: 2px;
  }
  main {
    display: grid;
    place-items: center;
    min-height: 0;
    background: var(--bg);
    border-radius: var(--radius);
    padding: 16px;
    overflow: hidden;
  }
  .stage {
    position: relative;
    width: 100%;
    max-width: 1080px;
    max-height: calc(100vh - 150px);
    aspect-ratio: ${aspectRatio};
    border-radius: 10px;
    overflow: hidden;
    background: #140c11;
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
  }
  .stage img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: contain;
    display: block;
    pointer-events: none;
  }
  .after-clip {
    position: absolute;
    inset: 0;
    clip-path: inset(0 0 0 50%);
  }
  .divider {
    position: absolute;
    top: 0;
    bottom: 0;
    left: 50%;
    width: 2px;
    margin-left: -1px;
    background: rgba(245, 240, 232, 0.92);
    box-shadow: 0 0 0 1px rgba(20, 10, 16, 0.55);
    pointer-events: none;
  }
  .knob {
    position: absolute;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    width: 38px;
    height: 38px;
    border-radius: 999px;
    background: var(--accent);
    border: 2px solid rgba(245, 240, 232, 0.92);
    box-shadow: 0 4px 18px rgba(0, 0, 0, 0.45);
    display: grid;
    place-items: center;
    color: var(--text);
    font-size: 14px;
    font-weight: 600;
  }
  .pill {
    position: absolute;
    bottom: 12px;
    padding: 4px 10px;
    border-radius: 999px;
    background: rgba(27, 17, 23, 0.72);
    color: var(--text);
    font-size: 0.78rem;
    letter-spacing: 0.01em;
    pointer-events: none;
  }
  .pill.left { left: 12px; }
  .pill.right { right: 12px; }
  .slider-input {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: ew-resize;
  }
  .side-grid {
    display: none;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 12px;
    width: 100%;
    max-width: 1320px;
  }
  .card {
    margin: 0;
    display: grid;
    gap: 6px;
  }
  .card img {
    width: 100%;
    height: auto;
    max-height: calc(100vh - 180px);
    object-fit: contain;
    border-radius: 10px;
    background: #140c11;
    display: block;
  }
  .card figcaption {
    color: var(--muted);
    font-size: 0.82rem;
    text-align: center;
  }
  body[data-mode="side"] .stage { display: none; }
  body[data-mode="side"] .side-grid { display: grid; }
  body[data-mode="before"] .after-clip,
  body[data-mode="before"] .divider,
  body[data-mode="before"] .slider-input,
  body[data-mode="before"] .pill.right { display: none; }
  body[data-mode="after"] .after-clip { clip-path: inset(0 0 0 0) !important; }
  body[data-mode="after"] .divider,
  body[data-mode="after"] .slider-input,
  body[data-mode="after"] .pill.left { display: none; }
  footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 12px;
    color: var(--muted);
    font-size: 0.76rem;
    flex-wrap: wrap;
  }
  @media (max-width: 720px) {
    .shell { padding: 10px 12px 14px; }
    .side-grid { grid-template-columns: 1fr; }
  }
  @media print {
    @page { size: landscape; margin: 12mm; }
    html, body { background: #fff !important; color: #1d1519 !important; }
    .shell { padding: 0; min-height: auto; gap: 10mm; }
    .actions { display: none !important; }
    main { background: #fff !important; padding: 0; }
    .stage { display: none !important; }
    .side-grid { display: grid !important; grid-template-columns: 1fr 1fr !important; gap: 8mm; }
    .card img { max-height: 140mm; border-radius: 6px; background: #f6f3f5; }
    .card figcaption { color: #54464e !important; }
    footer, .brand .meta { color: #54464e !important; }
  }
</style>
</head>
<body data-mode="compare">
  <div class="shell">
    <header>
      <div class="brand">
        <h1>${title}</h1>
        ${subtitle ? `<span class="meta">${subtitle}</span>` : ""}
      </div>
      <div class="actions">
        ${photos}
        <div class="segmented" role="group" aria-label="View mode">
          <button type="button" data-view="compare" aria-pressed="true">Compare</button>
          <button type="button" data-view="side" aria-pressed="false">Side by side</button>
          <button type="button" data-view="after" aria-pressed="false">After</button>
          <button type="button" data-view="before" aria-pressed="false">Before</button>
        </div>
        <button type="button" class="primary" id="print-btn">Print / PDF</button>
      </div>
    </header>
    <main>
      <div class="stage" id="stage" aria-label="Before and after smile comparison">
        <img src="${safeBefore}" alt="Before" />
        <div class="after-clip" id="after-clip">
          <img src="${safeAfter}" alt="After" />
        </div>
        <div class="divider" id="divider" aria-hidden="true">
          <div class="knob">&#8596;</div>
        </div>
        <span class="pill left">Before</span>
        <span class="pill right">After</span>
        <input
          class="slider-input"
          id="split"
          type="range"
          min="0"
          max="100"
          value="50"
          step="0.5"
          aria-label="Before and after divider"
        />
      </div>
      <div class="side-grid" aria-label="Side by side comparison">
        <figure class="card">
          <img src="${safeBefore}" alt="Before" />
          <figcaption>Before</figcaption>
        </figure>
        <figure class="card">
          <img src="${safeAfter}" alt="After" />
          <figcaption>After</figcaption>
        </figure>
      </div>
    </main>
    <footer>
      <span>A smile idea for learning and research, not for diagnosis or treatment.</span>
      <span>Opens locally &mdash; no account or internet connection required.</span>
    </footer>
  </div>
  <script>
    (function () {
      var body = document.body;
      var clip = document.getElementById("after-clip");
      var divider = document.getElementById("divider");
      var slider = document.getElementById("split");
      var buttons = document.querySelectorAll("[data-view]");
      var printBtn = document.getElementById("print-btn");

      function setSplit(pct) {
        var v = Math.max(0, Math.min(100, Number(pct)));
        clip.style.clipPath = "inset(0 0 0 " + v + "%)";
        divider.style.left = v + "%";
      }

      slider.addEventListener("input", function () { setSplit(slider.value); });
      setSplit(slider.value);

      buttons.forEach(function (btn) {
        btn.addEventListener("click", function () {
          var mode = btn.getAttribute("data-view");
          body.setAttribute("data-mode", mode);
          buttons.forEach(function (other) {
            other.setAttribute("aria-pressed", String(other === btn));
          });
        });
      });

      if (printBtn) {
        printBtn.addEventListener("click", function () { window.print(); });
      }

      var photoGroup = document.querySelector("[data-face-before]");
      if (photoGroup) {
        var stage = document.getElementById("stage");
        var photoButtons = photoGroup.querySelectorAll("[data-photo]");
        photoButtons.forEach(function (btn) {
          btn.addEventListener("click", function () {
            var which = btn.getAttribute("data-photo");
            var before = photoGroup.getAttribute("data-" + which + "-before");
            var after = photoGroup.getAttribute("data-" + which + "-after");
            stage.style.aspectRatio = photoGroup.getAttribute("data-" + which + "-ratio");
            stage.querySelector(":scope > img").src = before;
            document.querySelector("#after-clip img").src = after;
            var cards = document.querySelectorAll(".side-grid img");
            cards[0].src = before; cards[1].src = after;
            body.setAttribute("data-photo", which);
            photoButtons.forEach(function (other) { other.setAttribute("aria-pressed", String(other === btn)); });
          });
        });
      }
    })();
  </script>
</body>
</html>
`;
}

async function renderPairDataUrls(
  plan: ViewPlan,
  theme: HTMLElement,
  waxup?: WaxupLayer,
): Promise<{ readonly beforeDataUrl: string; readonly afterDataUrl: string; readonly w: number; readonly h: number }> {
  if (!plan.photo) throw new Error("A presentation requires a photo.");
  const image = await loadPhoto(plan.photo.url, false);
  const scale = Math.min(1, MAX_PRESENTATION_EDGE / Math.max(image.w, image.h));
  const w = Math.max(1, Math.ceil(image.w * scale));
  const h = Math.max(1, Math.ceil(image.h * scale));
  const beforeCanvas = document.createElement("canvas");
  const afterCanvas = document.createElement("canvas");
  const layer = document.createElement("canvas");
  beforeCanvas.width = afterCanvas.width = w;
  beforeCanvas.height = afterCanvas.height = h;

  try {
    const beforeCtx = beforeCanvas.getContext("2d");
    const afterCtx = afterCanvas.getContext("2d");
    if (!beforeCtx || !afterCtx) throw new Error("A canvas could not be opened.");

    beforeCtx.imageSmoothingEnabled = true;
    beforeCtx.imageSmoothingQuality = "high";
    beforeCtx.drawImage(image.levels[0]!, 0, 0, image.w * scale, image.h * scale);

    paintScene({
      ctx: afterCtx,
      layer,
      dpr: 1,
      view: { w, h },
      cam: { s: scale, x: 0, y: 0 },
      image,
      plan,
      after: true,
      split: null,
      palette: scenePalette(theme),
      waxup: waxup && { layer: waxup },
    });

    const beforeDataUrl = beforeCanvas.toDataURL("image/jpeg", JPEG_QUALITY);
    const afterDataUrl = afterCanvas.toDataURL("image/jpeg", JPEG_QUALITY);
    return { beforeDataUrl, afterDataUrl, w, h };
  } finally {
    beforeCanvas.width = beforeCanvas.height = 0;
    afterCanvas.width = afterCanvas.height = 0;
    layer.width = layer.height = 0;
  }
}

export async function createPatientPresentationHtml(
  plan: ViewPlan,
  theme: HTMLElement,
  options: { readonly title?: string; readonly waxup?: WaxupLayer; readonly retracted?: ViewPlan } = {},
): Promise<string> {
  const { beforeDataUrl, afterDataUrl, w, h } = await renderPairDataUrls(plan, theme, options.waxup);
  // A pair: the retracted photograph's before and after as well, the design as it stands on it.
  const teeth = options.retracted ? await renderPairDataUrls(options.retracted, theme) : null;
  const meta = {
    ...summarizePlan(plan, !!options.waxup, options.title),
    widthPx: w,
    heightPx: h,
  };
  return buildPatientPresentationHtml({ beforeDataUrl, afterDataUrl, meta,
    retracted: teeth ? { beforeDataUrl: teeth.beforeDataUrl, afterDataUrl: teeth.afterDataUrl, widthPx: teeth.w, heightPx: teeth.h } : undefined });
}

export async function patientPresentationBlob(
  plan: ViewPlan,
  theme: HTMLElement,
  options: { readonly title?: string; readonly waxup?: WaxupLayer; readonly retracted?: ViewPlan } = {},
): Promise<Blob> {
  const html = await createPatientPresentationHtml(plan, theme, options);
  return new Blob([html], { type: "text/html;charset=utf-8" });
}
