import { describe, expect, it } from "vitest";
import { toScreen } from "./camera";
import { dragResult } from "./drag";
import { proposeDemoPlan } from "./propose";
import { buildTargets, hitTest, inDrawingOrder } from "./targets";
import { toothFrame } from "./teeth2d";

const plan = proposeDemoPlan({ url: "x", name: "x", widthPx: 1024, heightPx: 1024 });
const cam = { s: 0.7, x: 100, y: 20 };
const view = { w: 1280, h: 800 };

describe("hit testing", () => {
  it("a click inside a tooth finds that tooth in the looking tool", () => {
    const f = toothFrame(plan.teeth.find((t) => t.fdi === 21)!.outline);
    const t = hitTest(buildTargets({ plan, tool: "none", cam, selectedTooth: null, split: null, view }), toScreen(cam, f.centre));
    expect(t?.kind).toBe("tooth");
    expect(t && "fdi" in t ? t.fdi : 0).toBe(21);
  });

  it("the chosen tooth has its points on the outline and the ring below; elsewhere where the hand is beside it decides the zone", () => {
    const targets = buildTargets({ plan, tool: "teeth", cam, selectedTooth: 11, split: null, view });
    expect(targets.some((t) => t.kind === "tooth-handle")).toBe(false);
    const f = toothFrame(plan.teeth.find((t) => t.fdi === 11)!.outline);
    const S = (u: number, v: number) => toScreen(cam, { x: f.zenith.x + f.u.x * u + f.v.x * v, y: f.zenith.y + f.u.y * u + f.v.y * v });
    const mid = (f.vMin + f.vMax) / 2;
    expect(hitTest(targets, S(f.length * 0.5, mid))?.id).toBe("tooth:11:body");
    // 24 screen px below the edge: the ring that tilts the tooth.
    const below = (px: number) => { const p = S(f.length, mid); return { x: p.x + f.u.x * px, y: p.y + f.u.y * px }; };
    expect(hitTest(targets, below(24))?.id).toBe("tooth:11:pt:tilt");
    // Beside the sides: the width of that side; above the neck: the neck.
    const side = (v: number, px: number) => { const p = S(f.length * 0.5, v); return { x: p.x + f.v.x * px, y: p.y + f.v.y * px }; };
    const ids = [hitTest(targets, side(f.vMax, 12))?.id, hitTest(targets, side(f.vMin, -12))?.id].sort();
    expect(ids).toEqual(["tooth:11:side-d", "tooth:11:side-m"]);
    const zen = toScreen(cam, f.zenith);
    expect(hitTest(targets, { x: zen.x - f.u.x * 10, y: zen.y - f.u.y * 10 })?.id).toBe("tooth:11:neck");
  });

  it("empty space hits nothing; lines only in their tool", () => {
    expect(hitTest(buildTargets({ plan, tool: "none", cam, selectedTooth: null, split: null, view }), { x: 5, y: 5 })).toBeNull();
    const lines = buildTargets({ plan, tool: "lines", cam, selectedTooth: null, split: null, view });
    const mid = plan.lines.find((l) => l.key === "midline")!.points;
    const p = toScreen(cam, { x: mid[0]!.x + 3, y: 120 });
    expect(hitTest(lines, p)?.id).toBe("line-body:midline");
  });

  it("the divider's knob is taken from anywhere near it", () => {
    const targets = buildTargets({ plan, tool: "none", cam, selectedTooth: null, split: 0.5, view });
    const d = targets.find((t) => t.kind === "divider")!;
    expect(d.kind === "divider" && Math.abs(d.x - (cam.x + 512 * cam.s)) < 1e-9).toBe(true);
    expect(hitTest(targets, { x: (d as { x: number }).x + 15, y: (d as { knob: { y: number } }).knob.y })?.id).toBe("divider");
  });
});

describe("drags", () => {
  it("a drag beside a side reports the new width in mm when calibrated, said to be approximate on an assumed scale, nothing without one", () => {
    const f = toothFrame(plan.teeth.find((t) => t.fdi === 11)!.outline);
    const start = { x: f.zenith.x + f.v.x * f.vMax + f.u.x * f.length * 0.5, y: f.zenith.y + f.v.y * f.vMax + f.u.y * f.length * 0.5 };
    const h = hitTest(buildTargets({ plan, tool: "teeth", cam, selectedTooth: 11, split: null, view }), toScreen(cam, { x: start.x + 12 / cam.s * f.v.x, y: start.y + 12 / cam.s * f.v.y }))!;
    expect(h.kind).toBe("tooth-zone");
    const cur = { x: start.x + 4, y: start.y };
    expect(dragResult({ target: h, plan, start }, cur, false).measure).toBeNull();
    const assumed = { ...plan, mmPerPx: 8.5 / f.width };
    expect(dragResult({ target: h, plan: assumed, start }, cur, false).measure?.text).toMatch(/^≈ \d+\.\d mm$/);
    const r = dragResult({ target: h, plan: { ...assumed, scaleCalibrated: true }, start }, cur, false);
    expect(r.measure?.text).toMatch(/^\d+\.\d mm$/);
    expect(Number(r.measure!.text.split(" ")[0])).toBeGreaterThan(8.5);
  });

  it("a drag back to where it began gives the same plan shape", () => {
    const targets = buildTargets({ plan, tool: "lines", cam, selectedTooth: null, split: null, view });
    const h = targets.find((t) => t.kind === "line-point")!;
    const start = { x: 300, y: 300 };
    const r = dragResult({ target: h, plan, start }, start, false);
    expect(r.plan.lines).toEqual(plan.lines);
  });

  it("a drag beside a corner tilts the tooth about its neck and shows the tilt in degrees", () => {
    const f = toothFrame(plan.teeth.find((t) => t.fdi === 21)!.outline);
    const corner = { x: f.zenith.x + f.u.x * f.length + f.v.x * f.vMax, y: f.zenith.y + f.u.y * f.length + f.v.y * f.vMax };
    const out = { x: (f.u.x + f.v.x) * 8 / cam.s, y: (f.u.y + f.v.y) * 8 / cam.s };
    const start = { x: corner.x + out.x, y: corner.y + out.y };
    const h = hitTest(buildTargets({ plan, tool: "teeth", cam, selectedTooth: 21, split: null, view }), toScreen(cam, start))!;
    expect(h.id).toBe("tooth:21:tilt");
    const r = dragResult({ target: h, plan, start }, { x: start.x + 10, y: start.y }, false);
    expect(r.measure?.text).toMatch(/°$/);
    // The neck stays where it was: the tilt turns the crown about its zenith.
    const before = plan.teeth.find((t) => t.fdi === 21)!.outline[0]!, after = r.plan.teeth.find((t) => t.fdi === 21)!.outline[0]!;
    expect(Math.hypot(after.x - before.x, after.y - before.y)).toBeLessThan(1e-6);
    expect(r.plan.teeth.find((t) => t.fdi === 21)!.outline).not.toEqual(plan.teeth.find((t) => t.fdi === 21)!.outline);
  });
});

describe("the order the crowns are drawn in", () => {
  it("is the lower row before the upper one, and in each the back teeth before the centrals", () => {
    const teeth = [11, 31, 13, 43, 21, 41, 23, 33, 15].map((fdi) => ({ fdi }));
    expect(inDrawingOrder(teeth).map((t) => t.fdi)).toEqual([33, 43, 31, 41, 15, 13, 23, 11, 21]);
  });

  it("leaves an upper row in the order it had before lower teeth were designed", () => {
    const teeth = [21, 13, 11, 22, 14, 12, 23].map((fdi) => ({ fdi }));
    expect(inDrawingOrder(teeth).map((t) => t.fdi)).toEqual([14, 13, 23, 12, 22, 11, 21]);
  });
});
