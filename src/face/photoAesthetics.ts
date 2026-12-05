import { measuredMmPerPx, type Point, type ViewPlan } from "../core/view";
export type PhotoSource = "portrait" | "retracted";
type Mark = NonNullable<ViewPlan["landmarks"]>[number];
export type ObservationOverlay = {
  id: string;
  label: string;
  points: readonly Point[];
  closed?: boolean;
  category: "face" | "lips" | "teeth" | "gingiva";
};
export const FRONT = [13, 12, 11, 21, 22, 23, 43, 42, 41, 31, 32, 33] as const;
const TOOTH_ORDER = [
  17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37,
];
export const FACE_POINTS = {
  "right-pupil": "Right pupil",
  "left-pupil": "Left pupil",
  "right-commissure": "Right commissure",
  "left-commissure": "Left commissure",
  trichion: "Trichion · hairline (mark by hand)",
  glabella: "Glabella",
  subnasale: "Subnasale",
  "philtrum-base": "Philtrum",
  menton: "Chin",
  "right-alar": "Right alar point",
  "left-alar": "Left alar point",
  "upper-vermilion-mid": "Upper vermilion border",
  "lower-vermilion-mid": "Lower vermilion border",
  "right-inner-canthus": "Right inner canthus",
  "left-inner-canthus": "Left inner canthus",
  "enamel-left": "Visible enamel · photo left",
  "enamel-right": "Visible enamel · photo right",
};
export const DENTAL_POINTS = {
  incisal: "Incisal / occlusal edge",
  cervical: "Facial gingival margin",
  left: "First interdental boundary",
  right: "Second interdental boundary",
  cusp: "Canine cusp tip",
};
const SIMPLE = new Set(Object.keys(FACE_POINTS));
const valid = (p: Point | undefined): p is Point => !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
function averaged(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

export function sourceDentalPoints(plan: ViewPlan, source: PhotoSource): Map<string, Mark> {
  const result = new Map<string, Mark>(),
    marks = plan.landmarks ?? [];
  const fromSource = (id: string) =>
    id.startsWith("observed-" + source + "-") ? id.slice(("observed-" + source + "-").length) : null;
  for (const m of marks) {
    const key =
      fromSource(m.id) ??
      (source === "portrait"
        ? SIMPLE.has(m.id)
          ? m.id
          : m.id === "observed-upper-seam"
            ? "upper-seam"
            : /^observed-facial-midline-\d+$/.test(m.id)
              ? m.id.slice(9)
              : null
        : null);
    if (key && !/-(?:base|fit)-\d$/.test(key) && valid(m.point)) result.set(key, m);
  }
  // Earlier designs can contain explicitly confirmed contours, with no automatic per-tooth hit.
  if (source === "portrait")
    for (const m of marks) {
      const match = /^confirmed-photo-fdi-(\d+)-(cervical|incisal|contact-1|contact-2)$/.exec(m.id);
      if (match)
        result.set(
          "fdi-" + match[1] + "-" + (match[2] === "contact-1" ? "left" : match[2] === "contact-2" ? "right" : match[2]),
          m,
        );
    }
  const prefix = `manual-${source}-`;
  for (const m of marks) if (m.id.startsWith(prefix) && valid(m.point)) result.set(m.id.slice(prefix.length), m);
  return result;
}

export function setObservationPoint(plan: ViewPlan, source: PhotoSource, key: string, point: Point | null): ViewPlan {
  if (
    point &&
    (!valid(point) ||
      !plan.photo ||
      point.x < 0 ||
      point.y < 0 ||
      point.x > plan.photo.widthPx ||
      point.y > plan.photo.heightPx)
  )
    return plan;
  const linked = [key];
  const contact = /^fdi-(\d+)-(left|right)$/.exec(key);
  if (contact) {
    const fdi = Number(contact[1]),
      idx = TOOTH_ORDER.indexOf(fdi),
      right = contact[2] === "right";
    const partner = TOOTH_ORDER[idx + (right ? 1 : -1)];
    if (partner && fdi < 30 === partner < 30) {
      const otherKey = `fdi-${partner}-${right ? "left" : "right"}`;
      const current = sourceDentalPoints(plan, source),
        a = current.get(key)?.point,
        b = current.get(otherKey)?.point;
      if (a && b && dist(a, b) < 1) linked.push(otherKey);
    }
  }
  const ids = new Set(linked.map((k) => `manual-${source}-${k}`));
  const others = (plan.landmarks ?? []).filter((m) => !ids.has(m.id));
  if (!point && others.length === (plan.landmarks?.length ?? 0)) return plan;
  return {
    ...plan,
    landmarks: point ? [...others, ...[...ids].map((id) => ({ id, point, origin: "hand" as const }))] : others,
  };
}
function series(points: Map<string, Mark>, prefix: string): Point[] {
  return [...points]
    .filter(([k]) => k.startsWith(prefix) && /^\d+$/.test(k.slice(prefix.length)))
    .sort(([a], [b]) => Number(a.slice(prefix.length)) - Number(b.slice(prefix.length)))
    .map(([, m]) => m.point);
}
export function photoObservationOverlays(plan: ViewPlan, source: PhotoSource): ObservationOverlay[] {
  const points = sourceDentalPoints(plan, source),
    overlays: ObservationOverlay[] = [];
  const add = (id: string, label: string, category: ObservationOverlay["category"], keys: string[]) => {
    const ps = keys.map((k) => points.get(k)?.point);
    if (ps.length && ps.every(valid)) overlays.push({ id, label, category, points: ps });
  };
  if (source === "portrait") {
    add("pupils", "Pupillary line", "face", ["right-pupil", "left-pupil"]);
    add("commissures", "Commissural line", "lips", ["right-commissure", "left-commissure"]);
    const outline = series(points, "face-outline-");
    if (outline.length === 36)
      overlays.push({
        id: "face-outline",
        label: "Facial silhouette",
        category: "face",
        points: outline,
        closed: true,
      });
    add("face-thirds", "Facial thirds", "face", ["trichion", "glabella", "subnasale", "menton"]);
    add("alar", "Alar width", "face", ["right-alar", "left-alar"]);
    for (const [id, label, category] of [
      ["facial-midline-", "Facial midline", "face"],
      ["upper-lip-", "Upper inner lip", "lips"],
      ["lower-lip-", "Lower inner lip", "lips"],
    ] as const) {
      const ps = series(points, id);
      if (ps.length >= 2) overlays.push({ id, label, category, points: ps });
    }
  }
  for (const jaw of ["upper", "lower"])
    add(jaw + "-seam-axis", jaw + " central seam axis", "teeth", [jaw + "-seam-top", jaw + "-seam-bottom"]);
  for (const jaw of ["upper", "lower"])
    add(jaw + "-seam", jaw === "upper" ? "11 / 21 seam" : "41 / 31 seam", "teeth", [jaw + "-seam"]);
  for (const id of TOOTH_ORDER) {
    const p = "fdi-" + id + "-";
    if (source === "retracted") {
      const margin = series(points, p + "gingival-margin-");
      if (margin.length >= 2)
        overlays.push({ id: p + "gingival-margin", label: id + " photographed gingival contour", category: "gingiva", points: margin });
    }
    add(p + "axis", id + " projected crown axis", "teeth", [p + "cervical", p + "incisal"]);
    add(p + "width", id + " apparent width", "teeth", [p + "left", p + "right"]);
    for (const [feature, label] of Object.entries(DENTAL_POINTS)) {
      if (feature === "cusp" && id % 10 !== 3) continue;
      add(p + feature, id + " " + label, feature === "cervical" ? "gingiva" : "teeth", [p + feature]);
    }
  }
  for (const [key] of points) {
    const junction = /^interdental-(\d+)-(\d+)-(papilla|notch)$/.exec(key);
    if (junction)
      add(
        key,
        junction[1] + " / " + junction[2] + (junction[3] === "papilla" ? " papilla tip" : " incisal embrasure"),
        junction[3] === "papilla" ? "gingiva" : "teeth",
        [key],
      );
  }
  // Contours can join adjacent observed teeth only; a missing tooth breaks the visible trace.
  for (const row of [TOOTH_ORDER.slice(0, 14), TOOTH_ORDER.slice(14)])
    for (const feature of ["incisal", "cervical"]) {
      let run: Point[] = [];
      let first = 0;
      function flush() {
        if (run.length >= 2)
          overlays.push({
            id: `${feature}-row-${first}`,
            label: feature === "incisal" ? "Observed incisal levels" : "Facial gingival margins",
            category: feature === "incisal" ? "teeth" : "gingiva",
            points: run,
          });
        run = [];
      }
      for (const fdi of row) {
        const point = points.get("fdi-" + fdi + "-" + feature)?.point;
        if (!point) flush();
        else {
          if (!run.length) first = fdi;
          run.push(point);
        }
      }
      flush();
    }
  return overlays;
}

export type PhotoMetric = { key: string; label: string; value: number | null; unit: string; detail?: string };
export function photoObservationMetrics(plan: ViewPlan, source: PhotoSource, fdi = 11): PhotoMetric[] {
  const marks = sourceDentalPoints(plan, source),
    values: PhotoMetric[] = [];
  const p = (key: string) => marks.get(key)?.point;
  const measured = measuredMmPerPx(plan);
  const scale = measured ?? 1;
  const unit = measured !== null ? "mm" : "px";
  const eyes = [p("right-pupil"), p("left-pupil")],
    face = series(marks, "facial-midline-"),
    upperLip = series(marks, "upper-lip-"),
    lowerLip = series(marks, "lower-lip-");
  const angle = (a: Point, b: Point) => Math.atan2(b.y - a.y, b.x - a.x);
  const axis = source === "portrait" && valid(eyes[0]) && valid(eyes[1]) ? angle(eyes[0], eyes[1]) : 0;
  const across = (a: Point, b: Point) => (b.x - a.x) * Math.cos(axis) + (b.y - a.y) * Math.sin(axis);
  const down = (a: Point, b: Point) => (b.y - a.y) * Math.cos(axis) - (b.x - a.x) * Math.sin(axis);
  const length = (key: string, label: string, value: number | null) =>
    values.push({ key, label, value: value === null ? null : value * scale, unit });
  const pair = (a: string, b: string, op: (a: Point, b: Point) => number) => {
    const x = p(a),
      y = p(b);
    return x && y ? op(x, y) : null;
  };
  const deg = (n: number) => (Math.atan2(Math.sin(n), Math.cos(n)) * 180) / Math.PI;
  const ratio = (a: number | null, b: number | null) =>
    a !== null && b !== null && Math.abs(b) > 0.01 ? (a / b) * 100 : null;
  const toothValue = (id: number, a: string, b: string, op: (a: Point, b: Point) => number) =>
    pair(`fdi-${id}-${a}`, `fdi-${id}-${b}`, op);
  const width = (id: number) => toothValue(id, "left", "right", (a, b) => Math.abs(across(a, b)));
  const cusp = (id: number) => p(`fdi-${id}-cusp`),
    incisal = (id: number) => p(`fdi-${id}-incisal`);
  if (source === "portrait") {
    length("mouth-width", "Commissure span", pair("right-commissure", "left-commissure", dist));
    values.push({
      key: "cant",
      label: "Commissural cant to eye line",
      value: eyes.every(valid) ? pair("right-commissure", "left-commissure", (a, b) => deg(angle(a, b) - axis)) : null,
      unit: "°",
    });
    const upper = p("upper-lip-5"),
      lower = p("lower-lip-5");
    length("lip-gap", "Midline lip opening", upper && lower ? down(upper, lower) : null);
    length("upper-vermilion", "Upper lip vermilion height", pair("upper-vermilion-mid", "upper-lip-5", down));
    length("lower-vermilion", "Lower lip vermilion height", pair("lower-lip-5", "lower-vermilion-mid", down));
    length(
      "enamel-span",
      "Visible upper enamel span",
      pair("enamel-left", "enamel-right", (a, b) => Math.abs(across(a, b))),
    );
    const spans = [pair("right-commissure", "enamel-left", across), pair("enamel-right", "left-commissure", across)];
    length(
      "right-corridor",
      "Buccal corridor on the person's right",
      spans[0] !== null && spans[0] !== undefined && spans[0] >= 0 ? spans[0] : null,
    );
    length(
      "left-corridor",
      "Buccal corridor on the person's left",
      spans[1] !== null && spans[1] !== undefined && spans[1] >= 0 ? spans[1] : null,
    );
    values.push({
      key: "corridor-ratio",
      label: "Combined corridors / commissure span",
      value: spans.every((v) => v !== null && v >= 0)
        ? ratio(spans[0]! + spans[1]!, pair("right-commissure", "left-commissure", dist))
        : null,
      unit: "%",
    });
    length("interalar", "Interalar width", pair("right-alar", "left-alar", dist));
    const heights = [
      pair("trichion", "glabella", down),
      pair("glabella", "subnasale", down),
      pair("subnasale", "menton", down),
    ];
    for (const [i, label] of [
      "Upper facial third · trichion–glabella",
      "Middle facial third · glabella–subnasale",
      "Lower facial third · subnasale–chin",
    ].entries())
      length("facial-third-" + i, label, heights[i] ?? null);
    const faceWidth = pair("face-outline-28", "face-outline-8", dist);
    length("face-width", "Projected cheek-to-cheek width", faceWidth);
    const cheekRight = p("face-outline-28"),
      cheekLeft = p("face-outline-8");
    if (cheekLeft && cheekRight && face.length >= 2) {
      const a = face[0]!,
        b = face.at(-1)!,
        dy = down(a, b);
      const half = (c: Point) => (dy !== 0 ? across(a, c) - (down(a, c) * across(a, b)) / dy : NaN);
      const rightWidth = -half(cheekRight),
        leftWidth = half(cheekLeft);
      length("hemi-right", "Midline to right cheek", rightWidth > 0 ? rightWidth : null);
      length("hemi-left", "Midline to left cheek", leftWidth > 0 ? leftWidth : null);
    } else {
      length("hemi-right", "Midline to right cheek", null);
      length("hemi-left", "Midline to left cheek", null);
    }
    const cr = cusp(13),
      cl = cusp(23),
      canineSpan = cr && cl ? Math.abs(across(cr, cl)) : null;
    length("canine-span", "Upper canine cusp span", canineSpan);
    values.push({
      key: "canine-to-alar",
      label: "Canine cusp span / interalar width",
      value: ratio(canineSpan, pair("right-alar", "left-alar", dist)),
      unit: "%",
    });
    values.push({
      key: "facial-index",
      label: "Hairline–chin / cheek width",
      value: ratio(pair("trichion", "menton", down), faceWidth),
      unit: "%",
    });
    values.push({
      key: "face-heights",
      label: "Glabella–subnasale / subnasale–chin",
      value: ratio(pair("glabella", "subnasale", down), pair("subnasale", "menton", down)),
      unit: "%",
    });
    for (const kind of ["upper", "lower"] as const) {
      const seam = p(kind + "-seam");
      let off: number | null = null;
      if (seam && face.length >= 2) {
        const a = face[0]!,
          b = face[face.length - 1]!,
          dy = down(a, b);
        if (Math.abs(dy) > 0.01) off = across(a, seam) - (down(a, seam) * across(a, b)) / dy;
      }
      length(kind + "-offset", kind === "upper" ? "Maxillary midline offset" : "Mandibular midline offset", off);
    }
    const incisors = [incisal(11), incisal(21)].filter(valid);
    function lipAt(lip: Point[], target: Point) {
      for (let i = 1; i < lip.length; i++) {
        const a = lip[i - 1]!,
          b = lip[i]!,
          span = across(a, b),
          dx = across(a, target);
        if (span > 0.01 && dx >= 0 && dx <= span)
          return { x: a.x + (dx * (b.x - a.x)) / span, y: a.y + (dx * (b.y - a.y)) / span };
      }
    }
    const center = incisors.length === 2 ? averaged(incisors[0]!, incisors[1]!) : incisors[0],
      ul = center && lipAt(upperLip, center),
      ll = center && lipAt(lowerLip, center);
    length("upper-display", "Upper lip to central incisal edge", center && ul ? down(ul, center) : null);
    const visibleHeight = (id: number, lip: Point[], upper: boolean) => {
      const edge = incisal(id),
        neck = p("fdi-" + id + "-cervical"),
        border = edge && lipAt(lip, edge);
      if (!edge || !neck || !border) return null;
      return Math.max(0, Math.min(down(neck, edge) * (upper ? 1 : -1), down(border, edge) * (upper ? 1 : -1)));
    };
    length("upper-enamel", "Visible enamel height · 11", visibleHeight(11, upperLip, true));
    length("smile-arc-gap", "Central incisal edge to lower lip", center && ll ? down(center, ll) : null);
    const lowers = [incisal(41), incisal(31)].filter(valid),
      low = lowers.length === 2 ? averaged(lowers[0]!, lowers[1]!) : lowers[0],
      lip = low && lipAt(lowerLip, low);
    length("lower-display", "Lower central incisal edge to lower lip", low && lip ? down(low, lip) : null);
    length("lower-enamel", "Visible enamel height · 41", visibleHeight(41, lowerLip, false));
    const rightEdge = incisal(13),
      leftEdge = incisal(23),
      rc = rightEdge && lipAt(lowerLip, rightEdge),
      lc = leftEdge && lipAt(lowerLip, leftEdge);
    if (center && rightEdge && leftEdge && ll && rc && lc) {
      const span = across(rightEdge, leftEdge),
        f = span > 0 ? across(rightEdge, center) / span : -1;
      const archBow = down(rightEdge, center) - f * down(rightEdge, leftEdge),
        lipBow = down(rc, ll) - f * down(rc, lc);
      length("incisal-bow", "Central incisal bow against canine chord", f >= 0 && f <= 1 ? archBow : null);
      length("arc-bow-difference", "Incisal bow minus lower-lip bow", f >= 0 && f <= 1 ? archBow - lipBow : null);
    } else {
      length("incisal-bow", "Central incisal bow against canine chord", null);
      length("arc-bow-difference", "Incisal bow minus lower-lip bow", null);
    }
    const registered = sourceDentalPoints(plan, "retracted").get("fdi-" + fdi + "-cervical")?.point;
    const zenith = p("fdi-" + fdi + "-cervical") ?? registered,
      upperAt = zenith && lipAt(upperLip, zenith);
    if (fdi < 30) {
      length(
        "gum-display",
        "Gingival display at " + fdi,
        zenith && upperAt ? Math.max(0, down(upperAt, zenith)) : null,
      );
      if (registered && !p("fdi-" + fdi + "-cervical"))
        values[values.length - 1]!.detail = "Facial gingival margin transferred from the aligned retracted record";
    }
  }
  const height = toothValue(fdi, "cervical", "incisal", dist),
    w = width(fdi);
  length("visible-width", fdi + " apparent width", w);
  length("visible-height", fdi + " visible crown height", height);
  values.push({ key: "w/h", label: fdi + " apparent width / height", value: ratio(w, height), unit: "%" });
  const direction = toothValue(fdi, "cervical", "incisal", (a, b) =>
    deg(Math.atan2(across(a, b) * (fdi < 30 ? 1 : -1), down(a, b) * (fdi < 30 ? 1 : -1))),
  );
  values.push({
    key: "crown-axis",
    label: fdi + " projected crown axis",
    value: direction,
    unit: "°",
    detail:
      source === "portrait" && eyes.every(valid)
        ? "Relative to pupillary vertical"
        : "Relative to source-image vertical",
  });
  const q = Math.floor(fdi / 10) * 10;
  values.push({
    key: "lateral-ratio",
    label: q + 2 + " / " + (q + 1) + " apparent width",
    value: ratio(width(q + 2), width(q + 1)),
    unit: "%",
  });
  values.push({
    key: "canine-ratio",
    label: q + 3 + " / " + (q + 2) + " apparent width",
    value: ratio(width(q + 3), width(q + 2)),
    unit: "%",
  });
  const front = (fdi < 30 ? FRONT.slice(0, 6) : FRONT.slice(6)).map((id) => width(id));
  const sum = front.reduce<number>((sum, v) => sum + (v ?? 0), 0);
  if (fdi % 10 <= 3)
    values.push({
      key: "anterior-share",
      label: fdi + " share of six anterior widths",
      value: front.every((v) => v !== null) ? ratio(w, sum) : null,
      unit: "%",
    });
  const partner = q === 10 ? fdi + 10 : q === 20 ? fdi - 10 : q === 30 ? fdi + 10 : fdi - 10;
  const myNeck = p("fdi-" + fdi + "-cervical"),
    theirNeck = p("fdi-" + partner + "-cervical");
  const leftMark = p("fdi-" + fdi + "-left"),
    rightMark = p("fdi-" + fdi + "-right");
  length(
    "zenith-offset",
    "Gingival margin offset from tooth-span centre",
    myNeck && leftMark && rightMark ? across(averaged(leftMark, rightMark), myNeck) : null,
  );
  values.push({
    key: "paired-width",
    label: fdi + " / " + partner + " apparent width",
    value: ratio(w, width(partner)),
    unit: "%",
  });
  length(
    "paired-neck",
    "Gingival level " + fdi + " relative to " + partner,
    myNeck && theirNeck ? down(theirNeck, myNeck) : null,
  );
  const ct = incisal(q + 1),
    lat = incisal(q + 2),
    canine = cusp(q + 3);
  length("step", "Central–lateral incisal step", ct && lat ? down(lat, ct) * (fdi < 30 ? 1 : -1) : null);
  length(
    "canine-step",
    "Canine cusp relative to central incisal edge",
    ct && canine ? down(ct, canine) * (fdi < 30 ? 1 : -1) : null,
  );
  for (const neighbor of [TOOTH_ORDER[TOOTH_ORDER.indexOf(fdi) - 1], TOOTH_ORDER[TOOTH_ORDER.indexOf(fdi) + 1]]) {
    if (!neighbor || fdi < 30 !== neighbor < 30) continue;
    const pair = TOOTH_ORDER.indexOf(fdi) < TOOTH_ORDER.indexOf(neighbor) ? [fdi, neighbor] : [neighbor, fdi];
    const stem = "interdental-" + pair.join("-") + "-",
      sign = fdi < 30 ? 1 : -1;
    const papilla = p(stem + "papilla"),
      c1 = p("fdi-" + fdi + "-cervical"),
      c2 = p("fdi-" + neighbor + "-cervical");
    const notch = p(stem + "notch"),
      e1 = incisal(fdi),
      e2 = incisal(neighbor);
    const relative = (a: Point, b: Point, target: Point) => {
      const span = across(a, b);
      return Math.abs(span) > 0.01 ? sign * (down(a, target) - (across(a, target) * down(a, b)) / span) : null;
    };
    length(
      stem + "papilla-height",
      pair.join(" / ") + " papilla tip below cervical chord",
      papilla && c1 && c2 ? relative(c1, c2, papilla) : null,
    );
    const gap = notch && e1 && e2 ? relative(e1, e2, notch) : null;
    length(stem + "notch-depth", pair.join(" / ") + " incisal embrasure depth", gap === null ? null : -gap);
  }
  for (const kind of ["upper", "lower"]) {
    const d = pair(kind + "-seam-top", kind + "-seam-bottom", (a, b) => deg(Math.atan2(across(a, b), down(a, b))));
    values.push({
      key: kind + "-seam-tilt",
      label: kind === "upper" ? "Maxillary central seam tilt" : "Mandibular central seam tilt",
      value: d,
      unit: "°",
      detail:
        source === "portrait" ? "Relative to facial horizontal normal" : "Relative to the native photograph vertical",
    });
    const central = kind === "upper" ? [11, 21] : [41, 31],
      a = incisal(central[0]!),
      b = incisal(central[1]!);
    values.push({
      key: kind + "-incisal-cant",
      label: kind === "upper" ? "Maxillary central incisal cant" : "Mandibular central incisal cant",
      value: a && b ? deg(angle(a, b) - axis) : null,
      unit: "°",
    });
  }
  const uncertainty = toothValue(fdi, "cervical-band-top", "cervical-band-bottom", dist);
  if (uncertainty !== null && marks.get("fdi-" + fdi + "-cervical")?.origin !== "hand")
    length("cervical-ambiguity", "Gingival boundary transition band", uncertainty);
  const rs = p("upper-seam"),
    ls = p("lower-seam");
  length("interseam", "Lower-to-upper midline offset", rs && ls ? across(rs, ls) : null);
  return values;
}
