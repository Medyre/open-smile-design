// The scene alone on a stand: a workbench for the scene lane, not a product page.
import { useCallback, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "../ui/tokens.css";
import { DEFAULT_DISPLAY, EMPTY_PLAN, type Display, type Tool, type ViewPlan } from "../core/view";
import { proposeDemoPlan, Scene, SmileMark } from "./index";
import { toothFrame } from "./teeth2d";
import "./dev.css";

const TOOLS: readonly Tool[] = ["none", "lines", "teeth", "mouth"];

async function photoFrom(file: File) {
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.src = url;
  await img.decode();
  return { url, name: file.name, widthPx: img.naturalWidth, heightPx: img.naturalHeight };
}

function Stand() {
  const [plan, setPlan] = useState<ViewPlan>(EMPTY_PLAN);
  const [tool, setTool] = useState<Tool>("none");
  const [display, setDisplay] = useState<Display>(DEFAULT_DISPLAY);
  const [selected, setSelected] = useState<number | null>(null);
  const [mark, setMark] = useState(false);
  const [markRun, setMarkRun] = useState(0);

  const load = useCallback(async (file: File | undefined) => {
    if (!file) return;
    const photo = await photoFrom(file);
    setPlan(proposeDemoPlan(photo));
    setSelected(null);
    setMark(false);
  }, []);

  useEffect(() => {
    const over = (e: DragEvent) => e.preventDefault();
    const drop = (e: DragEvent) => {
      e.preventDefault();
      void load(e.dataTransfer?.files[0]);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("drop", drop);
    };
  }, [load]);

  const [commits, setCommits] = useState(0);
  const commit = useCallback((next: ViewPlan) => {
    setCommits((n) => n + 1);
    setPlan(next);
  }, []);

  useEffect(() => {
    (window as unknown as { __sd: unknown }).__sd = { plan, display, tool, selected, commits };
  }, [plan, display, tool, selected, commits]);

  const calibrate = () => {
    if (plan.mmPerPx !== null) return setPlan({ ...plan, mmPerPx: null });
    const c = plan.teeth.find((t) => t.fdi === 11);
    if (c) setPlan({ ...plan, mmPerPx: 8.5 / toothFrame(c.outline).width });
  };

  const flag = (k: "lines" | "teeth" | "after") => setDisplay({ ...display, [k]: !display[k] });

  return (
    <div className="sd-stand">
      <div className="sd-stand-strip">
        <label className="sd-stand-file">
          Photo
          <input type="file" accept="image/*" data-testid="file" onChange={(e) => void load(e.target.files?.[0])} />
        </label>
        <span className="sd-stand-group" role="radiogroup">
          {TOOLS.map((t) => (
            <button key={t} type="button" data-testid={`tool-${t}`} aria-pressed={tool === t} onClick={() => setTool(t)}>
              {t}
            </button>
          ))}
        </span>
        <span className="sd-stand-group">
          {(["lines", "teeth", "after"] as const).map((k) => (
            <button key={k} type="button" data-testid={`show-${k}`} aria-pressed={display[k]} onClick={() => flag(k)}>
              {k}
            </button>
          ))}
          <button type="button" data-testid="show-split" aria-pressed={display.split !== null} onClick={() => setDisplay({ ...display, split: display.split === null ? 0.5 : null })}>
            split
          </button>
          <button type="button" data-testid="mm" aria-pressed={plan.mmPerPx !== null} onClick={calibrate}>
            mm
          </button>
        </span>
        <span className="sd-stand-group">
          <button
            type="button"
            data-testid="mark"
            aria-pressed={mark}
            onClick={() => {
              setMark(!mark);
              setMarkRun(markRun + 1);
            }}
          >
            mark
          </button>
        </span>
      </div>
      <div className="sd-stand-scene" data-testid="scene">
        {mark || !plan.photo ? (
          <div className="sd-stand-mark">
            <SmileMark key={markRun} animate />
          </div>
        ) : (
          <Scene plan={plan} tool={tool} display={display} selectedTooth={selected} onPlanChange={commit} onSelectTooth={setSelected} onDisplayChange={setDisplay} />
        )}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Stand />);
