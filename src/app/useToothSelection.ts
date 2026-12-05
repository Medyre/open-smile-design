/**
 * The chosen tooth and the scope its edits reach: the tooth alone by default, its pair one press away (Single | Pair
 * over the scene, the twin's toggle in its window, ⌥ while dragging), or a group chosen with Shift. Chosen from the
 * Teeth lists or on the photograph. Apart from the editor because the strip, the scene, the 3D view and the tooth's
 * window all choose through it.
 */
import { useMemo, useRef, useState, type MouseEvent } from "react";
import { describeFdi, isFdi } from "../core/fdi";
import { inTreatmentScope, type ToothWay, type ViewPlan } from "../core/view";
import { resolveEditTargets, type EditScope } from "../scene/scopedEdit";
import { toothOrder } from "./toothOrder";

export function useToothSelection(plan: ViewPlan) {
  const [selectedTooth, setSelectedTooth] = useState<number | null>(null);
  const [shapeScope, setScope] = useState<EditScope>({ kind: "single" });
  // How a tooth is shaped by hand (Teeth stage): its outline and the zones about it, or the points of its form.
  // A way of working kept with the saved view; no history step, nothing of the design.
  const [toothWay, setToothWay] = useState<ToothWay>("outline");
  /** The chosen tooth as it is now, for a part opened in the same press that chose it. */
  const selectedToothNow = useRef(selectedTooth);
  selectedToothNow.current = selectedTooth;

  const activeTooth = plan.teeth.find(tooth => tooth.fdi === selectedTooth && inTreatmentScope(plan, tooth.fdi));
  const firstDesigned = plan.teeth.find((tooth) => tooth.state !== "kept");
  /** The teeth to design, in the order the photograph shows them. */
  const teeth = plan.teeth.filter(t => inTreatmentScope(plan, t.fdi)).sort((a, b) => toothOrder(a.fdi) - toothOrder(b.fdi));
  /** The teeth an edit of the chosen one reaches (its twin by default). */
  const affectedTeeth = useMemo(() => {
    if (selectedTooth === null) return [];
    return [...new Set(resolveEditTargets(plan, selectedTooth, shapeScope).affected)];
  }, [plan, selectedTooth, shapeScope]);

  /** A tooth pressed in a Teeth list: alone, or with Shift (a range) or ⌘/Ctrl (one more) added to the group. */
  function selectFromChart(fdi: number, event: MouseEvent<HTMLButtonElement>) {
    const extend = event.shiftKey || event.ctrlKey || event.metaKey;
    if (!extend || !isFdi(selectedTooth) || !isFdi(fdi) || describeFdi(fdi).jaw !== describeFdi(selectedTooth).jaw) {
      if (shapeScope.kind === "group") setScope({ kind: "single" });
      setSelectedTooth(selectedTooth === fdi && !extend ? null : fdi);
      return;
    }
    const ids = new Set(shapeScope.kind === "group" ? shapeScope.fdis : [selectedTooth]);
    if (event.shiftKey) {
      const ends = [toothOrder(selectedTooth), toothOrder(fdi)];
      for (const tooth of plan.teeth) {
        const order = toothOrder(tooth.fdi);
        if (inTreatmentScope(plan, tooth.fdi) && order >= Math.min(...ends) && order <= Math.max(...ends)) ids.add(tooth.fdi);
      }
    } else if (ids.has(fdi) && fdi !== selectedTooth) ids.delete(fdi);
    else ids.add(fdi);
    ids.add(selectedTooth);
    const group: EditScope = { kind: "group", fdis: [...ids] };
    setScope(group);
  }
  // A press on one tooth in the scene leaves a group chosen before, unless it is one of its teeth.
  function selectInScene(fdi: number | null) {
    if (shapeScope.kind === "group" && (fdi === null || !shapeScope.fdis.includes(fdi))) setScope({ kind: "single" });
    setSelectedTooth(fdi);
  }
  // Teeth chosen together in the scene (a frame drawn with Shift, Shift and a press): one group, scaled as one.
  function selectTeethInScene(fdis: number[]) {
    const ids = [...new Set(fdis)].filter((id) => inTreatmentScope(plan, id)).sort((a, b) => toothOrder(a) - toothOrder(b));
    if (ids.length < 2) {
      if (shapeScope.kind === "group") setScope({ kind: "single" });
      setSelectedTooth(ids[0] ?? null);
      return;
    }
    setScope({ kind: "group", fdis: ids });
    setSelectedTooth(ids.includes(selectedTooth ?? -1) ? selectedTooth : ids[0]!);
  }

  return {
    selectedTooth, setSelectedTooth, selectedToothNow, shapeScope, setScope, toothWay, setToothWay,
    activeTooth, firstDesigned, teeth, affectedTeeth,
    selectFromChart, selectInScene, selectTeethInScene,
  };
}
export type ToothSelection = ReturnType<typeof useToothSelection>;
