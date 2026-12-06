/**
 * Teeth › Form: the form of the crowns. On a built-in (natural) crown, one crown bent by numbers: its type (oval,
 * square, tapered), its age, its incisal edge and angles, its contacts and, on a canine or premolar, its cusp
 * (`formParameters.ts`, `teeth/morphology.ts`). On view stand the shape, the age, the incisal edges and the
 * transition lines; the finer numbers are under Detailed settings. A value another control already sets (the
 * shares of the shape types, the lobes the age gives) is not offered again; a saved one stays in effect. A change
 * goes to every designed tooth, to the teeth chosen together, or to the chosen tooth with the reach Single | Pair
 * gives it (Apply to).
 */
import type { ReactNode } from "react";
import { inTreatmentScope, type CrownFamily, type ToothDesign, type ViewPlan } from "../core/view";
import { crownFamilyOf, isNaturalTooth, readToothMorph, type ToothMorphPatch } from "../scene/designCrowns";
import type { SurfaceCharacter } from "../teeth";
import { DetailedSettings, DirectionSign, Segmented, Slider } from "../ui/controls";
import { DrawnChoice } from "./AestheticTargetFields";
import {
  EDGE_OPTIONS, EDGE_PRESETS, edgePresetOf,
  LINE_ANGLE_OPTIONS, LINE_ANGLE_PRESETS, lineAnglePresetOf,
  TEXTURE_OPTIONS, TEXTURE_PRESETS, texturePresetOf,
} from "./designPresets";
import {
  ageOf, ageProposal, ageWord, cornerPatch, cornerPresetOf, fieldPatch, fieldReaches, formValueOf, hasCusp,
  SHAPE_OPTIONS, shapeFamilyOf, type FormField,
} from "./formParameters";
import { MORPH_RANGES } from "../teeth/morphology";

/** A central crown seen from the front: its incisal corners, the ridges of its surface, its transition lines. */
export function CrownDrawing({ corner, ridges = 0, lines }: { corner: number; ridges?: number; lines?: number }) {
  const r = corner;
  return (
    <svg viewBox="0 0 40 30" className="sd-face-drawing sd-crown-drawing" aria-hidden="true">
      <path d={`M13 4Q20 1 27 4V${27 - r}Q27 27 ${27 - r} 27H${13 + r}Q13 27 13 ${27 - r}Z`} />
      {Array.from({ length: ridges }, (_, i) => <path key={i} className="sd-crown-detail" d={`M15.5 ${9 + i * 4}q4.5 1 9 0`} />)}
      {lines !== undefined && <path className="sd-crown-detail" d={`M${13 + lines} 6V25M${27 - lines} 6V25`} />}
    </svg>
  );
}

/** The silhouettes of the three crown types, neck up: widest in the middle, sides parallel, narrowest at the neck. */
const SHAPE_PATHS: Readonly<Record<CrownFamily, string>> = {
  ovoid: "M15.5 3Q20 1.4 24.5 3Q29 9 28.6 17Q28 25 20 27.4Q12 25 11.4 17Q11 9 15.5 3Z",
  square: "M14 3Q20 1.4 26 3L27 24.5Q27 27 24.5 27H15.5Q13 27 13 24.5Z",
  tapered: "M16.5 3Q20 1.6 23.5 3L28.6 23.5Q29 27 26.4 27H13.6Q11 27 11.4 23.5Z",
};

function ShapeDrawing({ family }: { family: CrownFamily }) {
  return (
    <svg viewBox="0 0 40 30" className="sd-face-drawing sd-crown-drawing" aria-hidden="true">
      <path d={SHAPE_PATHS[family]} />
    </svg>
  );
}

/** The incisal edge at the end of its slider: hollowed or bowed out. */
function EdgeSign({ bow }: { bow: "in" | "out" }) {
  return (
    <svg className="sd-direction-sign" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={bow === "in" ? "M5 4V14Q10 9 15 14V4" : "M5 4V10Q10 17 15 10V4"} />
    </svg>
  );
}

/** Where a crown is widest, drawn at the end of its slider: nearer the neck (above) or nearer the edge (below). */
function WidestSign({ at }: { at: "neck" | "edge" }) {
  return (
    <svg className="sd-direction-sign" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={at === "neck" ? "M4 5.5Q10 3 16 5.5L13.5 16.5Q10 17.5 6.5 16.5Z" : "M6.5 3.5Q10 2.5 13.5 3.5L16 14.5Q10 17 4 14.5Z"} />
      <path d={at === "neck" ? "M2.5 6.5h15" : "M2.5 13.5h15"} strokeWidth="1" opacity="0.6" />
    </svg>
  );
}

/** A choice of three forms, each drawn; its name in the tooltip. */
export function FormChoice<T extends string>({ label, options, value, drawing, onChange }: {
  label: string; options: readonly { value: T; word: string; hint: string }[]; value: T | null; drawing: (value: T) => ReactNode; onChange: (value: T) => void;
}) {
  return (
    <div className="sd-face-choice">
      <span>{label}</span>
      <DrawnChoice label={label} value={value} onChange={onChange}
        options={options.map((o) => ({ value: o.value, name: o.word, hint: o.hint, drawing: drawing(o.value) }))} />
    </div>
  );
}

export type FormFieldsProps = {
  /** The committed design: a change is laid on it, and a value moved is measured from it. */
  readonly plan: ViewPlan;
  /** The chosen tooth when it can be edited. */
  readonly activeFdi: number | null;
  /** Teeth chosen together on the photograph, if any. */
  readonly groupFdis: readonly number[] | null;
  readonly onlyTooth: boolean;
  readonly onOnlyTooth: (only: boolean) => void;
  /** The teeth a change of the chosen tooth reaches (the tooth window's Single / Pair / Group). */
  readonly toothTargets: readonly number[];
  readonly surface: SurfaceCharacter;
  readonly onSurface: (patch: Partial<SurfaceCharacter>, onlyFdi: number | null, preview?: boolean) => void;
  readonly onMorph: (patchOf: (tooth: ToothDesign) => ToothMorphPatch | null, onlyFdi: number | null, preview: boolean) => void;
  readonly onShape: (family: CrownFamily, onlyFdi: number | null) => void;
};

/** Of the designed teeth, the one whose numbers the window shows: the frontmost (a central, a canine of the cusps), of a group if there is one. */
function referenceTooth(designed: readonly ToothDesign[], group: readonly number[] | null, test: (t: ToothDesign) => boolean) {
  const pool = designed.filter((t) => test(t) && (!group || group.includes(t.fdi)));
  return [...pool].sort((a, b) => (a.fdi % 10) - (b.fdi % 10) || a.fdi - b.fdi)[0];
}

export function FormFields(props: FormFieldsProps) {
  const { plan, activeFdi, groupFdis } = props;
  const designed = plan.teeth.filter((t) => t.state !== "kept" && inTreatmentScope(plan, t.fdi));
  const onlyTooth = props.onlyTooth && activeFdi !== null;
  const onlyFdi = onlyTooth ? activeFdi : null;
  const active = activeFdi !== null ? designed.find((t) => t.fdi === activeFdi) : undefined;
  const ref = onlyTooth ? active : referenceTooth(designed, groupFdis, () => true);
  const natural = ref ? isNaturalTooth(ref) : false;
  const imported = ref ? !!readToothMorph(ref, plan.crownFamily)?.isUserMesh : false;
  // The cusp's numbers are a canine's or a premolar's: the chosen one, else the first such tooth of the row.
  const cuspRef = onlyTooth
    ? (active && hasCusp(active.fdi) && natural ? active : undefined)
    : referenceTooth(designed, groupFdis, (t) => isNaturalTooth(t) && hasCusp(t.fdi));
  const morph = props.onMorph;
  const send = (patchOf: (tooth: ToothDesign) => ToothMorphPatch | null, preview = false) => morph(patchOf, onlyFdi, preview);

  /** A slider of one field, in the unit shown (`k` times the stored value). */
  const field = (tooth: ToothDesign | undefined, name: FormField, label: string, hint: string, opts: {
    readonly k?: number; readonly unit?: string; readonly step?: number; readonly centred?: boolean;
    readonly ends?: readonly [ReactNode, ReactNode]; readonly endNames?: readonly [string, string];
  } = {}) => {
    if (!tooth || !fieldReaches(name, tooth.fdi)) return null;
    const k = opts.k ?? 100, step = opts.step ?? 1;
    const from = formValueOf(tooth, name);
    const [lo, hi] = MORPH_RANGES[name];
    const shown = (v: number) => Math.round((v * k) / step) * step;
    const proposal = ageProposal(tooth, name);
    const patchTo = (v: number) => fieldPatch(name, from, v / k);
    return (
      <Slider key={name} label={label} hint={hint} unit={opts.unit ?? "%"} step={step} centred={opts.centred}
        min={Math.round(lo * k)} max={Math.round(hi * k)} value={shown(from)}
        proposed={proposal === undefined ? undefined : shown(proposal)}
        ends={opts.ends} endNames={opts.endNames}
        onPreview={(v) => send(patchTo(v), true)}
        onCommit={(v) => send(patchTo(v))} />
    );
  };

  const scope = activeFdi !== null && (
    <Segmented label="Apply to" value={onlyTooth ? "tooth" : "all"}
      options={[
        { value: "all", word: "All teeth", hint: "Change the form of every designed tooth together" },
        { value: "tooth", word: props.toothTargets.length > 1 ? `Teeth ${props.toothTargets.join(", ")}` : `Tooth ${activeFdi}`,
          hint: props.toothTargets.length > 1 ? "Change the form of the chosen tooth and its pair only" : "Change the form of the chosen tooth only" },
      ]}
      onChange={(v) => props.onOnlyTooth(v === "tooth")} />
  );

  const shape = ref && !imported && (
    <FormChoice label="Shape" options={SHAPE_OPTIONS}
      value={natural ? shapeFamilyOf(ref) : crownFamilyOf(ref) ?? plan.crownFamily ?? "ovoid"}
      drawing={(v) => <ShapeDrawing family={v} />}
      onChange={(family) => props.onShape(family, onlyFdi)} />
  );

  const lines = (
    // Transition lines: how far apart the line angles stand (`lineAngleWidth`); their course follows the shape type.
    <FormChoice label="Transition lines" options={LINE_ANGLE_OPTIONS} value={lineAnglePresetOf(props.surface)}
      drawing={(v) => <CrownDrawing corner={3} lines={{ slim: 2.2, balanced: 3.6, wide: 5.2 }[v]} />}
      onChange={(p) => props.onSurface(LINE_ANGLE_PRESETS[p], onlyFdi)} />
  );
  const texture = (
    <FormChoice label="Surface texture" options={TEXTURE_OPTIONS} value={texturePresetOf(props.surface)}
      drawing={(v) => <CrownDrawing corner={3} ridges={{ smooth: 0, natural: 2, textured: 4 }[v]} />}
      onChange={(p) => props.onSurface(TEXTURE_PRESETS[p], onlyFdi)} />
  );
  const edgeDrawing = (v: keyof typeof EDGE_PRESETS) => <CrownDrawing corner={{ crisp: 0.8, natural: 3, soft: 6 }[v]} />;

  if (!ref || !natural) {
    // A crown made from numbers of its own (a starter form) or an imported one: its family, its edges, its surface.
    const roundness = (ref ? readToothMorph(ref, plan.crownFamily)?.parameters.incisalRoundness : undefined) ?? 0.36;
    return (
      <section aria-label="Form" className="sd-param-group">
        {scope}
        {shape}
        <FormChoice label="Incisal edges" options={EDGE_OPTIONS} value={edgePresetOf(roundness)} drawing={edgeDrawing}
          onChange={(p) => send(() => EDGE_PRESETS[p])} />
        {lines}
        <DetailedSettings>
          {texture}
        </DetailedSettings>
      </section>
    );
  }

  const age = ageOf(ref);
  // A contact's height is counted from the edge: on an upper tooth the edge is below, on a lower one above.
  const contactEnds = {
    ends: ref.fdi < 30
      ? [<DirectionSign key="e" to="down" />, <DirectionSign key="n" to="up" />] as const
      : [<DirectionSign key="e" to="up" />, <DirectionSign key="n" to="down" />] as const,
    endNames: ["nearer the edge", "nearer the neck"] as const,
  };
  return (
    <section aria-label="Form" className="sd-param-group sd-form-fields">
      {scope}
      {shape}
      <div className="sd-form-age">
        <Slider label="Age" hint="Make the crowns look younger, with lobed edges, or older, with worn ones" min={0} max={100} step={5} value={Math.round(age * 20) * 5} format={(v) => ageWord(v / 100)}
          ends={[<span key="y" className="sd-form-end-word">Young</span>, <span key="o" className="sd-form-end-word">Older</span>]}
          endNames={["younger", "older"]}
          onPreview={(v) => send(() => ({ age: v / 100 }), true)}
          onCommit={(v) => send(() => ({ age: v / 100 }))} />
      </div>
      {/* The incisal angles, square to rounded, each tooth as its class has them. */}
      <FormChoice label="Incisal edges" options={EDGE_OPTIONS} value={cornerPresetOf(ref)} drawing={edgeDrawing}
        onChange={(p) => send(cornerPatch(p))} />
      {lines}
      <DetailedSettings>
        <fieldset className="sd-form-part">
          <legend className="sd-visually-hidden">Incisal edge</legend>
          {field(ref, "edgeCurvature", "Edge curve", "Hollow the incisal edge or bow it outward", {
            centred: true, ends: [<EdgeSign key="in" bow="in" />, <EdgeSign key="out" bow="out" />], endNames: ["hollower", "rounder"],
          })}
          {field(ref, "mesialAngleRadius", "Mesial angle rounding", "Round the incisal corner nearer the midline")}
          {field(ref, "distalAngleRadius", "Distal angle rounding", "Round the incisal corner farther from the midline")}
          {field(ref, "wear", "Wear", "Flatten the incisal edge as years of use would")}
        </fieldset>
        <fieldset className="sd-form-part">
          <legend className="sd-visually-hidden">Outline</legend>
          {field(ref, "cervicalWidthRatio", "Neck width", "Make the crown narrower or wider where it meets the gum")}
          {field(ref, "maxWidthPosition", "Widest point", "Move the crown's widest place toward the neck or toward the edge", {
            ends: [<WidestSign key="n" at="neck" />, <WidestSign key="e" at="edge" />], endNames: ["nearer the neck", "nearer the edge"],
          })}
        </fieldset>
        <fieldset className="sd-form-part">
          <legend className="sd-visually-hidden">Contacts</legend>
          {field(ref, "mesialContactTop", "Mesial contact", "Move the contact with the neighbour nearer the midline toward the edge or the neck", contactEnds)}
          {field(ref, "distalContactTop", "Distal contact", "Move the contact with the neighbour farther from the midline toward the edge or the neck", contactEnds)}
        </fieldset>
        {cuspRef && (
          <fieldset className="sd-form-part">
            <legend className="sd-visually-hidden">Cusp</legend>
            {field(cuspRef, "cuspAngleDeg", "Cusp angle", "Make the cusp of the canine sharper or flatter", { k: 1, unit: "°" })}
          </fieldset>
        )}
        {texture}
      </DetailedSettings>
    </section>
  );
}
