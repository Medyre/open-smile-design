import { FaceLandmarker } from "@mediapipe/tasks-vision";
import wasmLoader from "@mediapipe/tasks-vision/vision_wasm_module_internal.js?url";
import wasmBinary from "@mediapipe/tasks-vision/vision_wasm_module_internal.wasm?url";
import type { Photo } from "../core/view";
import { mapFaceLandmarks } from "./landmarks";

/** The worker, or the page where a worker could not run it (`detectFace.ts`). */
const scope = self as unknown as WindowOrWorkerGlobalScope & { location: Location | WorkerLocation; fetch: typeof fetch };
const onPage = typeof document !== "undefined";
let guarded = false;

/**
 * The pinned SDK contains a metrics client. In its worker only its local asset GETs are allowed; on the page, where
 * the rest of the program fetches too (its own files, blobs, data), only a request to another server is refused.
 */
export function openFaceRuntime(modelUrl: string, runningMode: "IMAGE" | "VIDEO"): Promise<FaceLandmarker> {
  const model = new URL(modelUrl);
  const loader = new URL(wasmLoader, scope.location.href);
  const binary = new URL(wasmBinary, scope.location.href);
  const urls = [model, loader, binary];
  if (urls.some((url) => url.origin !== scope.location.origin)) throw new Error("Face detector assets must be local");
  const allowed = new Set(urls.map((url) => url.href));
  if (!guarded) {
    guarded = true;
    const fetchAsset = scope.fetch.bind(scope);
    scope.fetch = (input, init) => {
      const url = new URL(input instanceof Request ? input.url : String(input), scope.location.href);
      const method = init?.method ?? (input instanceof Request ? input.method : "GET");
      const ok = onPage ? !/^https?:$/.test(url.protocol) || url.origin === scope.location.origin
        : method === "GET" && allowed.has(url.href);
      if (!ok) return Promise.reject(new TypeError("Face detector request blocked"));
      return onPage ? fetchAsset(input, init) : fetchAsset(input, { ...init, mode: "same-origin", redirect: "error" });
    };
  }
  return pageLoader(loader).then((wasmLoaderPath) => FaceLandmarker.createFromOptions({ wasmLoaderPath, wasmBinaryPath: binary.href }, {
    canvas: onPage ? document.createElement("canvas") : new OffscreenCanvas(1, 1),
    baseOptions: { delegate: "CPU", modelAssetPath: model.href },
    runningMode,
    numFaces: 2,
    outputFacialTransformationMatrixes: true,
  }));
}

/**
 * The SDK loads its runtime by a plain <script> on a page, and that file is a module: it would not run. On the page
 * the module is imported here and its factory handed over as the global the SDK reads (it clears it after each use);
 * the SDK is then given no loader to fetch. A worker loads it itself.
 */
async function pageLoader(loader: URL): Promise<string> {
  if (!onPage) return loader.href;
  const runtime = (await import(/* @vite-ignore */ loader.href)) as { default: unknown };
  (globalThis as { ModuleFactory?: unknown }).ModuleFactory = runtime.default;
  return "";
}

export function mapDetection(result: ReturnType<FaceLandmarker["detect"]>, size: Pick<Photo, "widthPx" | "heightPx">) {
  // Two faces in the photo: the larger one is the person, and nothing is asked (ACCEPTANCE J).
  let chosen = -1, largest = 0;
  result.faceLandmarks.forEach((face, index) => {
    const xs = face.map((p) => p.x), ys = face.map((p) => p.y);
    const area = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
    if (area > largest) { largest = area; chosen = index; }
  });
  const landmarks = result.faceLandmarks[chosen];
  const pose = result.facialTransformationMatrixes[chosen];
  return landmarks && pose?.rows === 4 && pose.columns === 4
    ? mapFaceLandmarks(landmarks, pose.data, size)
    : null;
}
