import { inTreatmentScope } from "../core/view";
import { onPhotograph } from "./pairedDesign";
import { seatNecksOnGum } from "./seatNecks";
import { designedGum } from "./designedGum";
/**
 * The vector half of the scene, in screen pixels: facial lines, the mouth
 * opening, tooth outlines, the divider, handles, the length beside a drag.
 * Strokes keep their width at any zoom because they are drawn after the
 * camera, not under it.
 */
import { useId, useSyncExternalStore } from "react";
import type { EditScope, Display, FaceLine, GuideOrigin, LineKey, PhotoRegistration, Point, Tool, ToothWay, ViewPlan } from "../core/view";
import { toScreen, type Camera } from "./camera";
import { add, curveThrough, lineAcrossRect, mul, pathData, perp } from "./geometry";
import { resolveEditTargets } from "./editScope";
import { ContralateralLevelGuide } from "./ContralateralLevelGuide";
import type { PaintedStore, Store } from "./store";
import { buildTargets, parseZoneId, type Target, type ToothHandleRole } from "./targets";
import { boxCorners, groupBox, groupOf } from "./groupScale";
import { drawnOutline, zoneRuns, type Zone } from "./toothZones";
import { isFinePoint } from "./toothPoints";
import { PULL_REACH_PX } from "./drag";
import { toothFrame } from "./teeth2d";
import { drawnAsBody } from "./crownShape";
import { ShadeRing } from "./ShadeRing";
import { designMeasures } from "./measureMarks";

const ACROSS: ReadonlySet<LineKey> = new Set(["midline", "interpupillary", "commissural"]);

const LINE_NAMES: Readonly<Record<LineKey, string>> = {
  midline: "facial midline",
  interpupillary: "interpupillary line",
  commissural: "commissural line",
  smileCurve: "smile curve",
  upperLip: "upper lip line",
  gingival: "gingival line",
};

const ROLE_NAMES: Readonly<Record<ToothHandleRole, string>> = {
  "width+": "Width",
  "width-": "Width",
  incisal: "Length at the edge",
  cervical: "Length at the neck",
  rotate: "Tilt",
};

const ZONE_NAMES: Readonly<Record<Zone["kind"], string>> = {
  line: "Outline", "side-m": "Mesial side", "side-d": "Distal side", edge: "Edge", neck: "Neck", tilt: "Tilt", body: "Place", turn: "Rotation and inclination",
};

export function targetLabel(t: Target): string {
  switch (t.kind) {
    case "line-point":
      return `Point ${t.index + 1} of the ${LINE_NAMES[t.key]}`;
    case "mouth-point":
      return `Point ${t.index + 1} of the mouth opening`;
    case "tooth-handle":
      return `${ROLE_NAMES[t.role]} of tooth ${t.fdi}`;
    case "tooth-zone":
      return `${ZONE_NAMES[t.zone.kind]} of tooth ${t.fdi}`;
    case "group-handle":
      return `Scale teeth ${t.fdis.join(", ")}`;
    case "tooth-point":
      return t.name === "zenith" ? `Zenith of tooth ${t.fdi}` : "";
    case "divider":
      return "Before and after";
    default:
      return "";
  }
}

export type OverlayProps = {
  readonly store: Store;
  /** What the photo under the overlay was last painted with: the overlay follows it, not the camera ahead of it. */
  readonly painted?: PaintedStore;
  readonly plan: ViewPlan;
  readonly tool: Tool;
  readonly display: Display;
  readonly selectedTooth: number | null;
  readonly registration?: PhotoRegistration;
  readonly pickingPhotoShade?: boolean;
  readonly editScope?: EditScope;
  readonly shapeScope?: EditScope;
  readonly toothWay?: ToothWay;
  readonly gum?: boolean;
  readonly photoGumCurves?: readonly (readonly Point[])[];
  readonly lineKeys?: readonly LineKey[];
};

const noSubscription = () => () => {};
const nothingPainted = () => null;

export function Overlay(props: OverlayProps) {
  const st = useSyncExternalStore(props.store.subscribe, props.store.get);
  const painted = useSyncExternalStore(props.painted?.subscribe ?? noSubscription, props.painted?.get ?? nothingPainted);
  const plan = st.draft ?? props.plan;
  const photoClip = useId();
  // A heavy paint of the photo can take a frame or more; drawn with the camera the photo was painted with, the
  // lines and outlines never stand somewhere the photo has not reached yet.
  const { cam, view } = painted ?? st;
  // No divider before the photograph is painted: over the empty scene it showed alone for a frame as a file opened.
  const split = props.painted && !painted ? null : st.split !== undefined ? st.split : props.display.split;
  const photo = plan.photo;
  if (!photo || view.w === 0) return null;

  const targets = buildTargets({ plan, tool: props.tool, cam, selectedTooth: props.selectedTooth, split, view,
    way: props.toothWay, near: !!st.nearTooth || !!st.active?.includes(":pt:"), gum: props.gum, lineKeys: props.lineKeys, group: groupOf(props) });
  const S = (p: Point) => toScreen(cam, p);
  const group = groupOf(props);
  const frame = group ? groupBox(plan, group) : null;
  const rect = { x: cam.x, y: cam.y, w: photo.widthPx * cam.s, h: photo.heightPx * cam.s };

  const showLines = props.display.lines || props.tool === "lines";
  // The outlines of the designed teeth follow their switch in every stage; the
  // handles of the chosen tooth are the Teeth stage's own and stay.
  const showTeeth = props.display.teeth;
  const opening = plan.detailOpening;
  const showMouth = props.tool === "mouth";
  const { selectedTooth } = props;
  const editing = props.tool === "teeth";
  const target = st.active ?? st.hot;
  const pointedFdi = editing ? /^tooth:(\d+)(?::|$)/.exec(target ?? "")?.[1] : undefined;
  const editFdi = pointedFdi ? Number(pointedFdi) : selectedTooth;
  const scope = st.singleTooth ? { kind: "single" } as const : props.shapeScope ?? props.editScope;
  // Show the scope that the pointer would take, even before the first press on a tooth.
  const shapeTargets = editing && editFdi !== null && scope ? resolveEditTargets(plan, editFdi, scope).affected : [];
  const showWorkingScope = !!pointedFdi && shapeTargets.length > 0;
  const lit = editing ? parseZoneId(target) : null;

  return (
    <>
      <svg className="sd-scene-overlay" width="100%" height="100%" preserveAspectRatio="none" viewBox={`0 0 ${view.w} ${view.h}`}
        data-camera={`${cam.s} ${cam.x} ${cam.y}`}>
        {(plan.exposed || props.photoGumCurves) && (
          <clipPath id={photoClip}><rect x={rect.x} y={rect.y} width={rect.w} height={rect.h} /></clipPath>
        )}
        {props.registration?.wire && (
          <path
            className="sd-registration-wire"
            d={props.registration.wire}
            transform={`translate(${cam.x} ${cam.y}) scale(${cam.s})`}
          />
        )}
        {props.registration?.marks?.map(({ point, label }) => {
          const at = S(point);
          return (
            <g key={label} className="sd-registration-mark" aria-hidden="true">
              <circle cx={at.x} cy={at.y} r={5} />
              <text x={at.x + 7} y={at.y - 4}>{label}</text>
            </g>
          );
        })}
        {props.registration?.onPick && (
          <path
            className="sd-registration-crosshair"
            aria-hidden="true"
            d={`M${view.w / 2 - 7} ${view.h / 2}h14M${view.w / 2} ${view.h / 2 - 7}v14`}
          />
        )}
        {showLines && (
          <g className="sd-scene-lines">
            {plan.lines.map((l) => (
              <Cased key={l.key} origin={l.origin} d={facePath(l, cam, rect)} className={ACROSS.has(l.key) ? "sd-scene-face-line is-reference" : "sd-scene-face-line"} hot={st.hot === `line-body:${l.key}` || st.active === `line-body:${l.key}`} />
            ))}
          </g>
        )}
        {showMouth && plan.mouthOpening.length >= 3 && (
          <Cased origin={plan.mouthOpeningOrigin} d={pathData(curveThrough(plan.mouthOpening, true), true, S)} className="sd-scene-mouth" hot={st.hot?.startsWith("mouth-edge") ?? false} />
        )}
        {(showTeeth || showWorkingScope) && (
          // On a photograph of the teeth alone a crown is drawn where the photograph has room for it, and up to its edge.
          <g className="sd-scene-teeth" clipPath={plan.exposed ? `url(#${photoClip})` : undefined}
            mask={opening ? `url(#${photoClip}-lips)` : undefined}>
            {/* On a portrait detail the lip occludes the same area in the picture and its guide.
                Keep a faint continuation for editing. Handles stay outside this mask. */}
            {opening && (
              <mask id={`${photoClip}-lips`} maskUnits="userSpaceOnUse" x={0} y={0} width={view.w} height={view.h}>
                <rect width={view.w} height={view.h} fill={pointedFdi ? "#888" : "#333"} />
                <path d={pathData(curveThrough(opening, true), true, S)} style={{fill: "white"}} />
              </mask>
            )}
            {/* A lower crown stands behind the upper teeth of a closed mouth (`upperCover`): its outline is drawn where it is seen, as its crown is painted. */}
            {plan.upperCover && plan.upperCover.length >= 2 && (
              <clipPath id={`${photoClip}-under`}>
                <path clipRule="evenodd" d={`M-100000 -100000H100000V100000H-100000Z${underCoverPath(plan.upperCover, S)}`} />
              </clipPath>
            )}
            {((seated) => seated.filter(t => showTeeth || shapeTargets.includes(t.fdi)).map((t) => (
              <Cased
                key={t.fdi}
                fdi={t.fdi}
                d={toothPath(t, S)}
                // A side tooth drawn as a body reaches behind its mesial neighbour, which covers that part of it:
                // its outline is drawn where it is seen.
                clip={drawnAsBody(t) ? behindClip(seated.find((n) => n.fdi === t.fdi - 1), S, `${photoClip}-${t.fdi}`) : undefined}
                under={t.fdi > 30 && plan.upperCover && plan.upperCover.length >= 2 ? `${photoClip}-under` : undefined}
                className={[
                  "sd-scene-tooth",
                  t.fdi === props.selectedTooth ? "is-selected" : "",
                  t.state === "kept" ? "is-kept" : "",
                  t.locked ? "is-locked" : "",
                  shapeTargets.includes(t.fdi) && t.fdi !== editFdi ? "is-shape-target" : "",
                ].filter(Boolean).join(" ")}
                // A tooth is lit under the pointer, and while its gum zenith is under the hand or dragged: the margin is its own.
                hot={(editing && pointedFdi === String(t.fdi))
                  || (!!props.gum && (st.hot === `tooth:${t.fdi}:pt:zenith` || st.active === `tooth:${t.fdi}:pt:zenith`))}
              />
            )))(seatNecksOnGum((plan.exposed ? onPhotograph(plan.photo, plan.teeth) : plan.teeth).filter(t => inTreatmentScope(plan, t.fdi)), plan.gumLine))}
          </g>
        )}
        {!!props.photoGumCurves?.length && (
          <g className="sd-photo-gum-reference" role="img" aria-label="Photographed gum margin" clipPath={"url(#" + photoClip + ")"}>
            {props.photoGumCurves.map((curve, index) => {
              const points = curve.map((point) => {
                const at = S(point);
                return at.x + "," + at.y;
              }).join(" ");
              return <g key={index}>
                <polyline className="sd-photo-gum-casing" points={points} />
                <polyline className="sd-photo-gum-stroke" points={points} />
              </g>;
            })}
          </g>
        )}
        {plan.exposed && plan.gumLine && (
          // The designed gum's shape on a retracted photograph (`designedGum.ts`), and the embrasures the design shades,
          // in the overlay's pixels as the crowns' outlines are: not drawn here (the crowns' painter paints them), read
          // by its browser tests.
          <g className="sd-designed-gum" data-designed-gum="" aria-hidden="true" style={{ display: "none" }}>
            {designedGum(seatNecksOnGum(onPhotograph(plan.photo, plan.teeth).filter(t => t.state !== "kept" && inTreatmentScope(plan, t.fdi)), plan.gumLine), plan.gumLine).map((region, i) => (
              <path key={i} data-kind={region.kind} data-fdis={region.fdis.join(" ")}
                d={region.outline.map((p, k) => { const q = S(p); return `${k ? "L" : "M"}${q.x.toFixed(2)} ${q.y.toFixed(2)}`; }).join("") + "Z"} />
            ))}
          </g>
        )}
        {props.display.measures && <MeasureMarks plan={plan} S={S} />}
        {lit && (lit.fdi === selectedTooth || lit.zone.kind === "line" || lit.zone.kind === "edge" || lit.zone.kind === "neck") && (
          <ZoneLight plan={plan} cam={cam} fdi={lit.fdi} zone={lit.zone}
            members={st.active ? shapeTargets : [lit.fdi]} />
        )}
        <ContralateralLevelGuide plan={plan} cam={cam} active={st.active} shapeScope={scope}
          dragging={st.draft !== null} />
        {targets.map((t) => (t.kind === "divider" ? <Divider key={t.id} t={t} hot={st.hot === t.id || st.active === t.id} /> : null))}
        {frame && (
          // The frame about the teeth chosen together; its handles scale them as one.
          <g className="sd-scene-group-frame" aria-hidden="true">
            <path className="sd-scene-casing" d={boxCorners(frame).map((p, i) => { const q = S(p); return `${i ? "L" : "M"}${q.x.toFixed(1)} ${q.y.toFixed(1)}`; }).join("") + "Z"} />
            <path className="sd-scene-stroke" d={boxCorners(frame).map((p, i) => { const q = S(p); return `${i ? "L" : "M"}${q.x.toFixed(1)} ${q.y.toFixed(1)}`; }).join("") + "Z"} />
          </g>
        )}
        {st.marquee && (
          <rect className="sd-scene-marquee" x={Math.min(st.marquee.a.x, st.marquee.b.x)} y={Math.min(st.marquee.a.y, st.marquee.b.y)}
            width={Math.abs(st.marquee.b.x - st.marquee.a.x)} height={Math.abs(st.marquee.b.y - st.marquee.a.y)} />
        )}
        {targets.map((t) => {
          // The zeniths of the Gingiva stage are taken by the keyboard as well: a handle like the points of a line.
          if (t.kind === "tooth-point" && props.gum && t.gum) return <Handle key={t.id} t={t} big selected={t.fdi === selectedTooth} hot={st.hot === t.id || st.active === t.id} />;
          if (t.kind === "tooth-point") return <PointHandle key={t.id} t={t} hot={st.hot === t.id || st.active === t.id} />;
          if (t.kind !== "line-point" && t.kind !== "mouth-point" && t.kind !== "tooth-handle" && t.kind !== "group-handle") return null;
          return <Handle key={t.id} t={t} hot={st.hot === t.id || st.active === t.id} />;
        })}
      </svg>
      {st.measure && <MeasurePlate at={S(st.measure.at)} text={st.measure.text} view={view} />}
      {props.pickingPhotoShade && <ShadeRing store={props.store} plan={plan} cam={cam} view={view} mirror={!!props.display.mirror} />}
    </>
  );
}


/** The part of the chosen tooth (and of the teeth that follow it) a drag takes, lit before the press and while it lasts. */
function ZoneLight({ plan, cam, fdi, zone, members }: { plan: ViewPlan; cam: Camera; fdi: number; zone: Zone; members: readonly number[] }) {
  const S = (p: Point) => toScreen(cam, p);
  const paths: string[] = [];
  let turn: Point | null = null;
  let grab: Point | null = null;
  // The outline as it is seen: on a photograph that shows the gum, its neck on the gum (`seatNecks`).
  const seen = plan.gumLine ? seatNecksOnGum(plan.teeth, plan.gumLine) : plan.teeth;
  for (const id of new Set([fdi, ...members])) {
    const tooth = seen.find((t) => t.fdi === id);
    if (!tooth || tooth.outline.length < 3) continue;
    if (zone.kind === "body") continue;
    if (zone.kind === "turn") {
      if (id === fdi) turn = S(toothFrame(tooth.outline).centre);
      continue;
    }
    // The outline taken anywhere: the whole outline is lit, thin, and the place taken is a dot on it. No piece of it
    // is drawn apart ("just dumb that there is a line here").
    if (zone.kind === "line") {
      const poly = drawnOutline(tooth);
      paths.push(poly.map((p, i) => { const q = S(p); return `${i ? "L" : "M"}${q.x.toFixed(1)} ${q.y.toFixed(1)}`; }).join("") + "Z");
      if (id === fdi && zone.index !== undefined && poly[zone.index]) grab = S(poly[zone.index]!);
      continue;
    }
    for (const run of zoneRuns(tooth, zone, PULL_REACH_PX / cam.s)) {
      if (run.length < 2) continue;
      paths.push(run.map((p, i) => { const q = S(p); return `${i ? "L" : "M"}${q.x.toFixed(1)} ${q.y.toFixed(1)}`; }).join(""));
    }
  }
  const d = paths.join("");
  const whole = zone.kind === "line";
  return (
    <g className={whole ? "sd-scene-zone sd-scene-zone-outline" : "sd-scene-zone"} data-zone={zone.kind} aria-hidden="true" pointerEvents="none">
      {d && <><path className="sd-scene-zone-casing" d={d} /><path className="sd-scene-zone-stroke" d={d} /></>}
      {grab && <circle className="sd-scene-zone-grab" cx={grab.x} cy={grab.y} r={4.5} />}
      {turn && (
        <>
          <ellipse className="sd-scene-zone-casing" cx={turn.x} cy={turn.y} rx={30} ry={16} fill="none" />
          <ellipse className="sd-scene-zone-track" cx={turn.x} cy={turn.y} rx={30} ry={16} fill="none" />
        </>
      )}
    </g>
  );
}

/**
 * The design's measures on the photograph (Measures at the bottom), thin and pale with a dark casing like every line
 * here: a bracket under each front tooth with its share of the central (and its width once the photograph is
 * measured), the central's zenith level across to the canine with the step of each zenith, the centrals' long axes
 * with their tilt. Nothing here is taken by the hand.
 */
function MeasureMarks({ plan, S }: { plan: ViewPlan; S: (p: Point) => Point }) {
  const m = designMeasures(plan);
  if (!m) return null;
  const line = (a: Point, b: Point) => `M${a.x.toFixed(1)} ${a.y.toFixed(1)}L${b.x.toFixed(1)} ${b.y.toFixed(1)}`;
  const brackets: string[] = [];
  const labels: { x: number; y: number; lines: readonly string[]; anchor: "middle" | "start"; key: string }[] = [];
  // The brackets stand a little under the lowest edge, the same distance at any zoom; the lower row's under its lowest
  // neck, a line further down (its zeniths' steps are written just under the necks).
  for (const w of m.widths) {
    const base = S({ x: 0, y: w.at }).y + (w.fdi > 30 ? 26 : 10);
    const a = S({ x: w.from, y: w.at }).x + 1.5, b = S({ x: w.to, y: w.at }).x - 1.5;
    brackets.push(`M${a.toFixed(1)} ${(base - 4).toFixed(1)}V${base.toFixed(1)}H${b.toFixed(1)}V${(base - 4).toFixed(1)}`);
    labels.push({ x: (a + b) / 2, y: base + 13, lines: w.lines, anchor: "middle", key: `w${w.fdi}` });
  }
  const levels = m.levels.map(([a, b]) => line(S(a), S(b))).join("");
  const steps = m.zeniths.map((z) => line(S(z.level), S(z.zenith))).join("");
  for (const z of m.zeniths) {
    const at = S(z.zenith), from = S(z.level);
    labels.push({ x: at.x + 5, y: z.fdi > 30 ? Math.max(at.y, from.y) + 13 : Math.min(at.y, from.y) - 5, lines: [z.label], anchor: "start", key: `z${z.fdi}` });
  }
  const axes = m.tilts.map((t) => line(S(t.from), S(t.to))).join("");
  for (const t of m.tilts) {
    if (!t.label) continue;
    const at = S(t.from);
    labels.push({ x: at.x, y: at.y - 6, lines: [t.label], anchor: "middle", key: `t${t.fdi}` });
  }
  return (
    <g className="sd-scene-measures" data-measures="" aria-hidden="true" pointerEvents="none">
      <path className="sd-scene-casing" d={brackets.join("") + steps} />
      <path className="sd-scene-casing sd-measure-guide" d={levels + axes} />
      <path className="sd-scene-stroke" d={brackets.join("") + steps} />
      <path className="sd-scene-stroke sd-measure-guide" d={levels + axes} />
      {labels.map((l) => (
        <text key={l.key} x={l.x} y={l.y} textAnchor={l.anchor} data-measure={l.key}>
          {l.lines.map((text, i) => <tspan key={i} x={l.x} dy={i ? 12 : 0}>{text}</tspan>)}
        </text>
      ))}
    </g>
  );
}

function facePath(l: FaceLine, cam: Camera, rect: { x: number; y: number; w: number; h: number }): string {
  if (l.points.length < 2) return "";
  if (l.points.length === 2) {
    const a = toScreen(cam, l.points[0]!);
    const b = toScreen(cam, l.points[1]!);
    if (ACROSS.has(l.key)) {
      const seg = lineAcrossRect(a, b, rect);
      if (!seg) return "";
      return `M${seg[0].x} ${seg[0].y}L${seg[1].x} ${seg[1].y}`;
    }
    return `M${a.x} ${a.y}L${b.x} ${b.y}`;
  }
  return pathData(curveThrough(l.points, false), false, (p) => toScreen(cam, p));
}

/** A tooth's outline as a path on the screen. */
function toothPath(t: ViewPlan["teeth"][number], S: (p: Point) => Point): string {
  return t.form
    ? t.outline.map((point, index) => { const at = S(point); return `${index ? "L" : "M"}${at.x} ${at.y}`; }).join("") + "Z"
    : pathData(curveThrough(t.outline, true), true, S);
}

/** The screen without what a nearer tooth covers: a clip of the whole view with the neighbour's outline cut out. */
function behindClip(neighbour: ViewPlan["teeth"][number] | undefined, S: (p: Point) => Point, id: string): { id: string; d: string } | undefined {
  if (!neighbour || neighbour.outline.length < 3) return undefined;
  return { id, d: `M-1e5 -1e5H1e5V1e5H-1e5Z${toothPath(neighbour, S)}` };
}

/** What stands behind the upper teeth's edge, on screen: the part of a lower crown that is not seen. */
function underCoverPath(cover: readonly Point[], S: (p: Point) => Point): string {
  const pts = cover.map(S);
  return `M${pts[0]!.x.toFixed(1)} -100000${pts.map((p) => `L${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join("")}L${pts[pts.length - 1]!.x.toFixed(1)} -100000Z`;
}

function Cased(props: { d: string; className: string; hot: boolean; fdi?: number; origin?: GuideOrigin; clip?: { id: string; d: string } | undefined; under?: string | undefined }) {
  if (!props.d) return null;
  return (
    <g className={props.hot ? `${props.className} is-hot` : props.className} data-fdi={props.fdi} data-origin={props.origin} clipPath={props.under ? `url(#${props.under})` : undefined}>
      {props.clip && <clipPath id={props.clip.id}><path d={props.clip.d} clipRule="evenodd" /></clipPath>}
      <g clipPath={props.clip ? `url(#${props.clip.id})` : undefined}>
        <path className="sd-scene-casing" d={props.d} />
        <path className="sd-scene-stroke" d={props.d} />
      </g>
    </g>
  );
}

function Handle({ t, hot, selected, big = false }: { t: Extract<Target, { at: Point }>; hot: boolean; selected?: boolean; big?: boolean }) {
  const { at } = t;
  const label = targetLabel(t);
  let glyph;
  if (t.kind === "tooth-handle" && t.role === "rotate") {
    glyph = (
      <>
        <circle className="sd-scene-handle-casing" cx={at.x} cy={at.y} r={6} />
        <circle className="sd-scene-ring" cx={at.x} cy={at.y} r={hot ? 6 : 5} />
      </>
    );
  } else if (t.kind === "tooth-handle") {
    // A short bar along the edge it moves, so it reads as "pull this side".
    const along = { x: -t.dir.y, y: t.dir.x };
    const h = hot ? 7 : 6;
    const a = { x: at.x - along.x * h, y: at.y - along.y * h };
    const b = { x: at.x + along.x * h, y: at.y + along.y * h };
    const d = `M${a.x} ${a.y}L${b.x} ${b.y}`;
    glyph = (
      <>
        <path className="sd-scene-bar-casing" d={d} />
        <path className="sd-scene-bar" d={d} />
      </>
    );
  } else {
    glyph = (
      <>
        <circle className="sd-scene-handle-casing" cx={at.x} cy={at.y} r={(hot ? 7 : 5.5) + (big ? 1.5 : 0)} />
        <circle className="sd-scene-dot" cx={at.x} cy={at.y} r={(hot ? 5.5 : 4) + (big ? 1.5 : 0)} />
      </>
    );
  }
  return (
    <g className={hot || selected ? "sd-scene-handle is-hot" : "sd-scene-handle"} tabIndex={0} role="button" aria-label={label} aria-pressed={selected} data-target={t.id}>
      <circle className="sd-scene-focus" cx={at.x} cy={at.y} r={11} />
      {glyph}
    </g>
  );
}

/** A point of the form (Points way): a main point, a fine one, the tilt ring, the turning grip. */
function PointHandle({ t, hot }: { t: Extract<Target, { kind: "tooth-point" }>; hot: boolean }) {
  const { at } = t;
  const fine = isFinePoint(t.name);
  let glyph;
  const cusp = t.name === "cusp";
  if (cusp && t.dir) {
    const u = t.dir, v = perp(u);
    const P = (along: number, across: number) => {
      const p = add(at, add(mul(u, along), mul(v, across)));
      return `${p.x} ${p.y}`;
    };
    const d = `M${P(-6, 0)}L${P(6, 0)}M${P(-3, -3)}L${P(-6, 0)}L${P(-3, 3)}M${P(3, -3)}L${P(6, 0)}L${P(3, 3)}`;
    glyph = <><path className="sd-scene-bar-casing" d={d} /><path className="sd-scene-bar" d={d} /></>;
  } else if (t.name === "tilt" || t.name === "turn") {
    const r = t.name === "turn" ? 6.5 : 5.5;
    glyph = (
      <>
        <circle className="sd-scene-handle-casing" cx={at.x} cy={at.y} r={r + 1.5} />
        <circle className="sd-scene-ring" cx={at.x} cy={at.y} r={hot ? r + 0.5 : r} />
        {t.name === "turn" && <path className="sd-scene-ring" d={`M${at.x - 3.5} ${at.y}h7M${at.x} ${at.y - 3.5}v7`} />}
      </>
    );
  } else {
    const r = fine ? 3.2 : 4.5;
    glyph = (
      <>
        <circle className="sd-scene-handle-casing" cx={at.x} cy={at.y} r={r + 1.8} />
        <circle className="sd-scene-dot" cx={at.x} cy={at.y} r={hot ? r + 1 : r} />
      </>
    );
  }
  return (
    <g className={hot ? "sd-scene-handle is-hot" : "sd-scene-handle"} role={cusp ? "button" : "img"} tabIndex={cusp ? 0 : undefined}
      aria-label={`${POINT_NAMES[t.name]} of tooth ${t.fdi}`} aria-description={cusp ? "Up or Down changes length" : undefined} data-target={t.id}>
      {cusp && <circle className="sd-scene-focus" cx={at.x} cy={at.y} r={11} />}
      {glyph}
    </g>
  );
}

const POINT_NAMES: Readonly<Record<Extract<Target, { kind: "tooth-point" }>["name"], string>> = {
  zenith: "Zenith", mContact: "Mesial contact", dContact: "Distal contact", mCorner: "Mesial corner", dCorner: "Distal corner", edge: "Edge",
  mHalf: "Mesial half of the edge", dHalf: "Distal half of the edge", mLine: "Mesial line angle", dLine: "Distal line angle",
  mRound: "Roundness of the mesial corner", dRound: "Roundness of the distal corner", cusp: "Length at the cusp", tilt: "Tilt", turn: "Rotation and inclination",
};

function Divider({ t, hot }: { t: Extract<Target, { kind: "divider" }>; hot: boolean }) {
  const { x, y0, y1, knob } = t;
  const chev = 3.5;
  return (
    <g
      className={hot ? "sd-scene-divider is-hot" : "sd-scene-divider"}
      tabIndex={0}
      role="slider"
      aria-label={targetLabel(t)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(t.fraction * 100)}
      data-target={t.id}
    >
      <path className="sd-scene-casing" d={`M${x} ${y0}V${y1}`} />
      <path className="sd-scene-stroke" d={`M${x} ${y0}V${y1}`} />
      <circle className="sd-scene-focus" cx={knob.x} cy={knob.y} r={20} />
      <circle className="sd-scene-knob" cx={knob.x} cy={knob.y} r={14} />
      <path
        className="sd-scene-chevrons"
        d={`M${knob.x - 4} ${knob.y - chev}l${-chev} ${chev}l${chev} ${chev}M${knob.x + 4} ${knob.y - chev}l${chev} ${chev}l${-chev} ${chev}`}
      />
    </g>
  );
}

function MeasurePlate({ at, text, view }: { at: Point; text: string; view: { w: number; h: number } }) {
  const x = Math.min(view.w - 72, Math.max(4, at.x + 16));
  const y = Math.min(view.h - 28, Math.max(4, at.y + 14));
  return (
    <div className="sd-scene-measure" style={{ transform: `translate(calc(${Math.round(x)} * var(--sd-scene-unit, 1px)), calc(${Math.round(y)} * var(--sd-scene-unit, 1px)))` }}>
      <span>{text}</span>
    </div>
  );
}
