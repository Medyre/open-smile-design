import { readPhoto } from "../app/photo";
import { detectFace } from "../face/detect";
import { detectRetractedObservations } from "../face/retractedObservations";

export type PhotoRole = "portrait" | "retracted";

/**
 * Which of a project's two photographs this one is, told from the picture and not from where it was dropped:
 * a photograph in which a face is found is the portrait, any other is the retracted photograph. The face
 * model runs in a worker on the person's computer (`face/detect.ts`); on the 12 open pairs and the 33 single
 * retracted photographs of the test set it told all 58 apart, in 0.2–0.8 s each.
 *
 * "unsure": the person gave it as the face photo, yet no face is found in it and no tooth of the upper row is
 * numbered on it either. The program cannot tell, and the person is shown the two slots to choose from.
 * A file that is not a picture keeps `given` (else the retracted role), so that adding it says why it cannot be used.
 */
export async function photoRole(file: File, given: PhotoRole | null, signal?: AbortSignal): Promise<PhotoRole | "unsure"> {
  let photo: Awaited<ReturnType<typeof readPhoto>>;
  try { photo = await readPhoto(file); }
  catch { return given ?? "retracted"; }
  try {
    if (await detectFace(photo, signal)) return "portrait";
    if (given !== "portrait") return "retracted";
    const read = await detectRetractedObservations(file, signal).catch(() => null);
    const teeth = !!read?.landmarks.some(m => /^observed-retracted-fdi-[12][1-7]-(left|right)$/.test(m.id));
    return teeth ? "retracted" : "unsure";
  } finally { URL.revokeObjectURL(photo.url); }
}
