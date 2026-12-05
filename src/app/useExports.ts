/**
 * What goes out of the page from the Export window: the before-and-after picture, the presentation page, the video,
 * the project bundle, the crowns as STL, and the aligned wax-up. Each is named after the project; what is being made is shown as a
 * wait (`busy`), and a failure is said once (`onError`).
 */
import { useState, type RefObject } from "react";
import type { ViewPlan } from "../core/view";
import { transformPoint3, type Matrix4 } from "../core/frames";
import { comparisonPng, downloadBlob, downloadComparison } from "../export/comparison";
import { CASE_FILE_EXTENSION, exportLabCaseBundle, type LabCaseExportInput } from "../export/caseFile";
import { patientPresentationBlob } from "../export/presentation";
import { exportSourceStl, type LoadedScan } from "../scan";
import { exportableCrownMeshes } from "../scene/designCrowns";
import { projectPairedDesign, type PairedPhoto } from "../scene/pairedDesign";
import type { WaxupLayer } from "../waxup/projection";
import { comparisonVideo, pickSupportedVideoMime, portraitRevealVideo } from "../export/video";

const NOT_ALIGNED = "Align the wax-up and original scan with the portrait first.";

const slugFor = (title: string, fallback: string) =>
  title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || fallback;

export function useExports(input: {
  readonly root: RefObject<HTMLElement | null>;
  readonly plan: ViewPlan;
  /** The pair as shown: with the gum's layer off, no gum line (exports carry the layers shown). */
  readonly pair: PairedPhoto | undefined;
  readonly scan: LoadedScan | null;
  /** The wax-up is shown instead of the design, and its picture once it is aligned. */
  readonly showWaxup: boolean;
  readonly waxupLayer: WaxupLayer | null | undefined;
  readonly title: string;
  /** What the case file packs beside the plan's history. */
  readonly caseFile: () => Omit<LabCaseExportInput, "name" | "theme" | "waxupLayer"> | null;
  readonly waxup: LoadedScan | null;
  readonly sourceFromWaxup: Matrix4 | null | undefined;
  readonly onError: (message: string | null) => void;
}) {
  const { root, plan, pair, scan, showWaxup, waxupLayer, title, onError } = input;
  const [comparing, setComparing] = useState(false);
  const [step, setStep] = useState<string | null>(null);
  const [stl, setStl] = useState(false);
  const waxupShown = showWaxup ? waxupLayer ?? undefined : undefined;
  // A pair: the retracted photograph's before and after go under the face's, the teeth as they were worked on.
  const retracted = () => (pair && !pair.alone && !scan ? projectPairedDesign(plan, pair) : undefined);

  /** One file made at a time, its making shown as `step`. */
  const run = async (what: string, make: () => Promise<void>) => {
    if (step) return;
    setStep(what);
    onError(null);
    try { await make(); }
    catch (cause) { onError(cause instanceof Error ? cause.message : "Press it again to make the file."); }
    finally { setStep(null); }
  };

  return {
    /** The comparison is being made, or a file is being packed (its words). */
    comparing, step, stl,
    async comparison() {
      if (!root.current || !plan.photo || comparing) return;
      if (showWaxup && !waxupLayer) { onError(NOT_ALIGNED); return; }
      setComparing(true);
      onError(null);
      try {
        // A design made on the retracted photograph alone goes out as that photograph shows it.
        const shown = pair?.alone ? projectPairedDesign(plan, pair) : plan;
        const png = await comparisonPng(shown, root.current, waxupShown, retracted());
        if (root.current) downloadComparison(png);
      } catch {
        onError("Press Before and after again to make the image.");
      } finally {
        setComparing(false);
      }
    },
    presentation: () => run("Preparing the presentation", async () => {
      if (!root.current || !plan.photo) throw new Error("Open a photo first.");
      if (showWaxup && !waxupLayer) throw new Error(NOT_ALIGNED);
      const blob = await patientPresentationBlob(plan, root.current, { title, waxup: waxupShown, retracted: retracted() });
      downloadBlob(blob, `${slugFor(title, "smile-presentation")}.html`);
    }),
    caseFile: () => run("Packing the design file", async () => {
      const packed = input.caseFile();
      if (!root.current || !plan.photo || !packed) throw new Error("Open a photo first.");
      if (showWaxup && !waxupLayer) throw new Error(NOT_ALIGNED);
      const blob = await exportLabCaseBundle({ ...packed, name: title, theme: root.current, waxupLayer: waxupShown });
      downloadBlob(blob, `${slugFor(title, "smile-case")}${CASE_FILE_EXTENSION}`);
    }),
    /** The portrait's before and after as a short video, made and saved at one press. */
    video: () => run("Making the video", async () => {
      if (!root.current || !plan.photo) throw new Error("Open a photo first.");
      if (showWaxup && !waxupLayer) throw new Error(NOT_ALIGNED);
      const blob = await portraitRevealVideo(plan, root.current, new AbortController().signal, setStep, waxupShown);
      downloadBlob(blob, `${slugFor(title, "smile")}-before-after.${blob.type.startsWith("video/mp4") ? "mp4" : "webm"}`);
    }),
    /** A frontal clip of the same smile, the design laid over it: made and saved once the clip is chosen. */
    clipVideo: (file: File) => run("Opening the video", async () => {
      if (!root.current || !plan.photo) throw new Error("Open a photo first.");
      if (showWaxup && !waxupLayer) throw new Error(NOT_ALIGNED);
      const blob = await comparisonVideo(file, plan, root.current, new AbortController().signal, setStep, waxupShown);
      downloadBlob(blob, `${slugFor(title, "smile")}-clip.${blob.type.startsWith("video/mp4") ? "mp4" : "webm"}`);
    }),
    /** The browser records video from a canvas (WebKit on Linux does not). */
    recordsVideo: pickSupportedVideoMime() !== null,
    /** The crowns in the scan's own coordinates, with the scan if asked. True once saved. */
    async crownsStl(withScan: boolean): Promise<boolean> {
      setStl(true);
      try {
        const crowns = await exportableCrownMeshes(plan);
        const meshes = withScan && scan ? [scan.mesh, ...crowns] : crowns;
        downloadBlob(new Blob([exportSourceStl(meshes)], { type: "model/stl" }), withScan ? "scan-and-smile-crowns.stl" : "smile-crowns.stl");
        return true;
      } catch {
        onError("The STL could not be saved.");
        return false;
      } finally {
        setStl(false);
      }
    },
    /** The wax-up as it is aligned to the scan, in the scan's coordinates. */
    alignedWaxup() {
      const { waxup, sourceFromWaxup } = input;
      if (!waxup || !sourceFromWaxup) return;
      try {
        const source = waxup.mesh, positions = new Float64Array(source.positions.length);
        for (let i = 0; i < positions.length; i += 3) {
          const point = transformPoint3(sourceFromWaxup, { x: source.positions[i]!, y: source.positions[i + 1]!, z: source.positions[i + 2]! });
          positions.set([point.x, point.y, point.z], i);
        }
        downloadBlob(new Blob([exportSourceStl([{ frame: "source", positions, indices: source.indices }])], { type: "model/stl" }), "aligned-wax-up.stl");
      } catch {
        onError("The aligned wax-up could not be saved.");
      }
    },
  };
}
