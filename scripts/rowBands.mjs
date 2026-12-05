import { add, curveThrough, dot, mul, norm, polygonCentroid, sampleCurve, sub } from "../src/scene/geometry.ts";

export function measureCrownFrame(outline) {
  const z = outline[0];
  const curve = sampleCurve(curveThrough(outline, true), 6);
  const center = polygonCentroid(curve).c;
  const u = norm(sub(center, z));
  const v = { x: u.y, y: -u.x };
  const local = curve.map((p) => sub(p, z));
  const width = local.map((p) => dot(p, v));
  const left = Math.min(...width), right = Math.max(...width);
  const length = Math.max(...local.map((p) => dot(p, u)));
  return { center, width: right - left, length, z, v, left, right,
    tip: add(z, mul(u, length)), contact: add(z, mul(u, length * 2 / 3)) };
}

/** Outlines run from photo-left canine to photo-right canine. */
export function anteriorRowBands(outlines) {
  const frames = outlines.map(measureCrownFrame);
  const first = frames[0];
  const last = frames.at(-1);
  const outerLeft = mul(first.v, first.left);
  const outerRight = mul(last.v, last.right);
  return {
    row: [add(first.z, outerLeft), ...frames.map((f) => f.z), add(last.z, outerRight),
      add(last.tip, outerRight), ...frames.map((f) => f.tip).reverse(), add(first.tip, outerLeft)],
    contacts: frames.slice(1).map((f, i) => [frames[i].z, f.z, f.contact, frames[i].contact]),
  };
}
