import { describe, expect, it } from "vitest";
import { proposeDemoPlan } from "../scene/propose";
import { applyArchShade, applyCrownCollection } from "../scene/designCrowns";
import { crownCollectionById } from "../teeth";
import { describeRevision, historyReducer, START } from "./history";

describe("case revision history", () => {
  it("jumps non-destructively between steps and summarizes what changed", () => {
    const p0 = proposeDemoPlan({ name: "demo.png", url: "blob:test", widthPx: 1000, heightPx: 800 });
    const p1 = applyCrownCollection(p0, crownCollectionById("dominant-crisp")!);
    const p2 = applyArchShade(p1, "bleach-1");

    let h = historyReducer(START, { type: "open", history: { entries: [p0], index: 0 } });
    h = historyReducer(h, { type: "push", plan: p1 });
    h = historyReducer(h, { type: "push", plan: p2 });
    expect(h.index).toBe(2);
    expect(describeRevision(h.entries, 0)).toBe("Initial proposal");
    expect(describeRevision(h.entries, 1)).toBe("Crown library");
    expect(describeRevision(h.entries, 2)).toBe("Arch shade");

    const jumpedBack = historyReducer(h, { type: "jump", index: 0 });
    expect(jumpedBack.index).toBe(0);
    expect(jumpedBack.entries).toHaveLength(3);

    const jumpedForward = historyReducer(jumpedBack, { type: "jump", index: 2 });
    expect(jumpedForward.index).toBe(2);
  });
});
