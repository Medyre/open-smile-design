/**
 * The Teeth stage in one strip, at the head of each of its windows: its parts (Select, Library, Arrange, Form,
 * Tooth), then the teeth to pick. The list of teeth also stands alone on the left rail over the 3D view
 * (`ToothList`). Apart from the editor because three windows carry the same strip.
 */
import { crossesMidline } from "./toothOrder";
import type { ScopeChart } from "./useScopeChart";
import type { Stages } from "./useStages";
import type { ToothSelection } from "./useToothSelection";

const PARTS = [
  ["library", "Crown library", "Library"],
  ["arrangement", "Arrangement", "Arrange"],
  ["form", "Form", "Form"],
  ["tooth", "Tooth settings", "Tooth"],
] as const;

export function TeethStrip({ tools, scope, selection, hasPhoto, showWaxup }: {
  readonly tools: Stages;
  readonly scope: ScopeChart;
  readonly selection: ToothSelection;
  readonly hasPhoto: boolean;
  /** The wax-up is shown instead of the design: no teeth to pick. */
  readonly showWaxup: boolean;
}) {
  const { panel, paramGroup, setArchReference, setIntroScope, setPanel, openTeethPart } = tools;
  const { activeTooth, teeth, selectedToothNow, setSelectedTooth } = selection;
  return (
    <div className="sd-stage-strip" role="group" aria-label="Teeth stage" data-window-head="">
      <div className="sd-stage-parts">
        <button type="button" aria-label="Select teeth to design" aria-pressed={panel === "scope"} disabled={!hasPhoto} onClick={() => {
          setArchReference(null);
          scope.setScopeDraft(scope.requested);
          setIntroScope(false);
          setPanel("scope");
        }}>Select</button>
        {PARTS.map(([part, name, word]) => {
          const on = part === "library" ? panel === "library" : part === "tooth" ? panel === "tooth"
            : panel === "proportions" && paramGroup === part;
          return <button key={part} type="button" aria-label={name} aria-pressed={on}
            disabled={part !== "library" && !hasPhoto} onClick={() => {
              // Tooth with none chosen: the program chooses the first central rather than leave the part dim.
              if (part === "tooth" && !activeTooth) {
                const first = teeth.find((t) => t.fdi === 11 && t.state !== "kept") ?? teeth.find((t) => t.state !== "kept") ?? teeth[0];
                if (!first) return;
                selectedToothNow.current = first.fdi;
                setSelectedTooth(first.fdi);
              }
              openTeethPart(part);
            }}>{word}</button>;
        })}
      </div>
      {hasPhoto && teeth.length > 0 && !showWaxup && <ToothList selection={selection} />}
    </div>
  );
}

/** The teeth to design as buttons, in the order the photograph shows them; `list`: a list of its own (the left rail). */
export function ToothList({ selection, list = false }: {
  readonly selection: ToothSelection;
  readonly list?: boolean;
}) {
  const { teeth, selectedTooth, affectedTeeth, selectFromChart } = selection;
  const Item = list ? "li" : "span";
  const items = teeth.map((t, i) => (
    <Item key={t.fdi} className="sd-teeth-item">
      {/* A break where the list crosses the midline or passes to the other arch. */}
      {crossesMidline(teeth[i - 1]?.fdi, t.fdi) && <span className="sd-teeth-mid" aria-hidden="true" />}
      <button
        type="button"
        className="sd-tooth"
        aria-label={`Tooth ${t.fdi}`}
        aria-description={t.state === "kept" ? "Original area kept" : undefined}
        data-kept={t.state === "kept" ? "" : undefined}
        aria-pressed={selectedTooth === t.fdi || affectedTeeth.includes(t.fdi)}
        // The chosen tooth itself; the others pressed are the ones its edits reach (its twin by default).
        aria-current={selectedTooth === t.fdi || undefined}
        onClick={(event) => selectFromChart(t.fdi, event)}
      >
        {t.fdi}
      </button>
    </Item>
  ));
  return list
    ? <ul className="sd-teeth" aria-label="Teeth">{items}</ul>
    : <div className="sd-teeth" role="group" aria-label="Teeth">{items}</div>;
}
