import { describe, expect, it } from "vitest";
import { buildPatientPresentationHtml } from "./presentation";

describe("patient presentation HTML", () => {
  it("generates a self-contained offline page with no external links or scripts", () => {
    const html = buildPatientPresentationHtml({
      beforeDataUrl: "data:image/jpeg;base64,/9j/BEFORE",
      afterDataUrl: "data:image/jpeg;base64,/9j/AFTER",
      meta: {
        title: "Case <Preview>",
        libraryLabel: "Natural Soft",
        shadeLabel: "Light",
        designedCount: 10,
        hasWaxup: false,
        widthPx: 1200,
        heightPx: 900,
      },
    });

    expect(html).toContain("<!doctype html>");
    expect(html).toContain("Case &lt;Preview&gt;");
    expect(html).toContain("Natural Soft · Shade Light");
    expect(html).toContain("data:image/jpeg;base64,/9j/BEFORE");
    expect(html).toContain("data:image/jpeg;base64,/9j/AFTER");
    expect(html).toContain("@media print");
    expect(html).toContain('aria-label="Before and after divider"');
    expect(html).toContain("A smile idea for learning and research, not for diagnosis or treatment.");
    // Zero external network fetches
    expect(html).not.toMatch(/https?:\/\//i);
    expect(html).not.toMatch(/<script[^>]+src=/i);
    expect(html).not.toMatch(/<link[^>]+href=/i);
  });

  it("gives a pair's retracted photograph its own view, Teeth, beside the face; a photograph alone has none", () => {
    const meta = { title: "Project 1", designedCount: 6, hasWaxup: false, widthPx: 1200, heightPx: 1600 };
    const pair = buildPatientPresentationHtml({
      beforeDataUrl: "data:image/jpeg;base64,/9j/FACEBEFORE", afterDataUrl: "data:image/jpeg;base64,/9j/FACEAFTER", meta,
      retracted: { beforeDataUrl: "data:image/jpeg;base64,/9j/TEETHBEFORE", afterDataUrl: "data:image/jpeg;base64,/9j/TEETHAFTER", widthPx: 1600, heightPx: 700 },
    });
    expect(pair).toContain('data-photo="teeth"');
    expect(pair).toContain("TEETHBEFORE");
    expect(pair).toContain("TEETHAFTER");
    expect(pair).toContain('data-teeth-ratio="1600 / 700"');
    const alone = buildPatientPresentationHtml({ beforeDataUrl: "data:image/jpeg;base64,/9j/B", afterDataUrl: "data:image/jpeg;base64,/9j/A", meta });
    expect(alone).not.toContain("data-photo=");
  });
});
