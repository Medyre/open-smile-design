/**
 * The one set of controls of the module. Every screen element is built from
 * these; styles in `controls.css`, all under `.sd-root`.
 */
import {
  cloneElement,
  isValidElement,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import "./controls.css";
import { placeTip, type Side } from "./tipPlace";

export type { Side };

/* ------------------------------------------------------------------ Tooltip */

const TIP_DELAY_MS = 380;

/**
 * Where the last press was. A press often swaps what stands under the pointer (a window opens with its own strip):
 * the control that comes there is not pointed at until the pointer moves.
 */
let lastPress: { x: number; y: number } | null = null;
if (typeof document !== "undefined") {
  document.addEventListener("pointerdown", (e) => { lastPress = { x: e.clientX, y: e.clientY }; }, true);
  document.addEventListener("pointermove", (e) => {
    if (lastPress && (lastPress.x !== e.clientX || lastPress.y !== e.clientY)) lastPress = null;
  }, true);
}

/**
 * What a control is and does, shown beside it on hover (after a pause) and on keyboard focus (at once): its name
 * where the control shows none (an icon), the keys that do the same, and one sentence on what a press does. The
 * sentence is also the control's accessible description (`aria-description`, set on the child when it is one
 * element); the tip itself is only visual. The anchor takes no box of its own: the control lays out as if unwrapped.
 */
export function Tooltip(props: {
  /** The control's name, where the control does not show it in words. */
  readonly label?: string;
  /** The keys that do the same (e.g. «Ctrl+Z»). */
  readonly keys?: string;
  /** What a press does, in one plain sentence. */
  readonly hint?: string;
  readonly side?: Side;
  readonly children: ReactNode;
}) {
  const { label, keys, hint, side = "right", children } = props;
  const anchor = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLSpanElement>(null);
  const timer = useRef<number | undefined>(undefined);
  const [at, setAt] = useState<DOMRect | null>(null);
  const [placed, setPlaced] = useState<CSSProperties | null>(null);
  // The tip stands in the app itself, not beside its anchor: a window lies in the scene, whose containment would make
  // it the frame of a fixed tip (placed off its anchor) and cut it at the scene's edge.
  const host = useRef<Element | null>(null);

  const show = useCallback(() => {
    const el = anchor.current;
    // The anchor has no box (display: contents): the control inside it is what the tip points at.
    const target = el?.firstElementChild ?? el;
    if (!el || !target) return;
    // A modal dialog stands in the top layer, over anything else: a tip of its own controls stays inside it.
    host.current = el.closest("dialog[open]") ?? el.closest(".sd-app") ?? el.closest(".sd-root") ?? document.body;
    setPlaced(null);
    setAt(target.getBoundingClientRect());
  }, []);
  const hide = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    setAt(null);
    setPlaced(null);
  }, []);
  useEffect(() => hide, [hide]);
  // Measured once drawn (hidden), then placed whole inside the view.
  useLayoutEffect(() => {
    const el = tip.current;
    if (!at || !el || placed) return;
    const size = el.getBoundingClientRect();
    const where = placeTip(at, size, side, { width: document.documentElement.clientWidth, height: document.documentElement.clientHeight });
    setPlaced({ left: where.left, top: where.top });
  }, [at, placed, side]);

  const child = hint && isValidElement<Record<string, unknown>>(children) && typeof children.type === "string"
    && children.props["aria-description"] === undefined
    ? cloneElement(children, { "aria-description": hint })
    : children;
  if (!label && !hint && !keys) return <>{children}</>;

  return (
    <span
      ref={anchor}
      className="sd-tip-anchor"
      onPointerMove={(e) => {
        if (e.pointerType !== "mouse" || at || timer.current !== undefined) return;
        if (lastPress && lastPress.x === e.clientX && lastPress.y === e.clientY) return;
        timer.current = window.setTimeout(() => { timer.current = undefined; show(); }, TIP_DELAY_MS);
      }}
      onPointerLeave={hide}
      onPointerDown={hide}
      onFocus={(e) => {
        if ((e.target as HTMLElement).matches(":focus-visible")) show();
      }}
      onBlur={hide}
    >
      {child}
      {at && host.current && createPortal(
        <span ref={tip} className="sd-tip" style={placed ?? { left: 0, top: 0, visibility: "hidden" }} aria-hidden="true"
          data-named={label ? "" : undefined}>
          {(label || keys) && (
            <span className="sd-tip-name">
              {label}
              {keys && <span className="sd-tip-keys">{keys}</span>}
            </span>
          )}
          {hint && <span className="sd-tip-hint">{hint}</span>}
        </span>,
        host.current,
      )}
    </span>
  );
}

/* ------------------------------------------------------------- IconButton */

/**
 * An icon without a caption; its name is the accessible name and the tooltip, with what a press does under it.
 * `active` makes it a toggle (aria-pressed) drawn in accent when on.
 */
export function IconButton(props: {
  readonly label: string;
  readonly caption?: string;
  readonly icon: ReactNode;
  readonly onPress: () => void;
  readonly active?: boolean;
  readonly disabled?: boolean;
  /** What a press does, in one sentence. */
  readonly hint: string;
  /** The keys that do the same. */
  readonly keys?: string;
  readonly side?: Side;
  readonly size?: "md" | "sm";
}) {
  const { label, caption, icon, onPress, active, disabled, hint, keys, side = "right", size = "md" } = props;
  return (
    <Tooltip label={label} keys={keys} hint={hint} side={side}>
      <button
        type="button"
        className="sd-icon-button"
        data-size={size}
        data-active={active ? "" : undefined}
        aria-label={label}
        aria-pressed={active === undefined ? undefined : active}
        aria-keyshortcuts={keys}
        disabled={disabled}
        onClick={onPress}
      >
        {icon}
        {caption && <span className="sd-tool-caption" aria-hidden="true">{caption}</span>}
      </button>
    </Tooltip>
  );
}

/* ------------------------------------------------------------------- Rail */

/** A column of objects or tools on the frame, or the row of display switches. */
export function Rail(props: {
  readonly side: "left" | "right" | "bottom";
  readonly label: string;
  readonly children: ReactNode;
  /** Placement in the host layout. */
  readonly className?: string;
}) {
  const { side, label, children, className } = props;
  return (
    <div
      className={className ? `sd-rail ${className}` : "sd-rail"}
      data-side={side}
      role="toolbar"
      aria-label={label}
      aria-orientation={side === "bottom" ? "horizontal" : "vertical"}
      onKeyDown={event => {
        if (!(event.target instanceof HTMLButtonElement) || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        const next = side === "bottom" ? "ArrowRight" : "ArrowDown";
        const previous = side === "bottom" ? "ArrowLeft" : "ArrowUp";
        if (![next, previous, "Home", "End"].includes(event.key)) return;
        const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")]
          .filter(button => button.getClientRects().length > 0);
        const index = buttons.indexOf(event.target);
        if (index < 0) return;
        event.preventDefault();
        const target = event.key === "Home" ? 0 : event.key === "End" ? buttons.length - 1
          : (index + (event.key === next ? 1 : -1) + buttons.length) % buttons.length;
        buttons[target]?.focus();
      }}
    >
      {children}
    </div>
  );
}

/** A quiet break between groups on a rail. */
export function RailGap() {
  return <span className="sd-rail-gap" aria-hidden="true" />;
}

/* ----------------------------------------------------------- BottomSwitch */

/** What is shown: an icon with one word under it; accent when shown. */
export function BottomSwitch(props: {
  readonly word: string;
  readonly icon: ReactNode;
  readonly on: boolean;
  readonly onToggle: () => void;
  readonly disabled?: boolean;
  /** What a press will do, in one plain sentence; shown above the switch on hover. */
  readonly hint: string;
}) {
  const { word, icon, on, onToggle, disabled, hint } = props;
  const button = (
    <button
      type="button"
      className="sd-switch"
      data-on={on ? "" : undefined}
      aria-pressed={on}
      aria-description={hint}
      disabled={disabled}
      onClick={onToggle}
    >
      <span className="sd-switch-icon">{icon}</span>
      <span className="sd-switch-word">{word}</span>
    </button>
  );
  return <Tooltip hint={hint} side="top">{button}</Tooltip>;
}

/* ----------------------------------------------------------------- Window */

const FOCUSABLE =
  'button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [href], [tabindex]:not([tabindex="-1"])';

/**
 * A temporary settings window in the centre of the scene. Escape and a press
 * outside close it; Tab stays inside; focus goes back where it came from.
 * Place it inside a positioned scene element.
 */
export function Window(props: {
  readonly label: string;
  readonly className?: string;
  /** A window that stands beside the scene while the scene is worked on: a press outside does not put it away. */
  readonly stay?: boolean;
  /** The word at the head of the window when it is not the window's own name: the stage it belongs to. */
  readonly title?: string;
  readonly onClose: () => void;
  readonly onEscape?: () => void;
  readonly children: ReactNode;
}) {
  const { label, onClose, children, stay = false } = props;
  const box = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    const back = document.activeElement as HTMLElement | null;
    // Focus goes to the first thing decided in the window, past its head (the close button, a stage's strip).
    const shown = Array.from(box.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []).filter(control => control.getClientRects().length);
    const first = shown.find(control => !control.closest("[data-window-head]")) ?? shown[0];
    (first ?? box.current)?.focus();
    return () => {
      if (back && back.isConnected) back.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    if (stay) return;
    // Registered after the press that opened the window has finished.
    const outside = (e: MouseEvent) => {
      const el = box.current;
      if (el && e.target instanceof Node && e.target.isConnected && !el.contains(e.target)) closeRef.current();
    };
    const id = window.setTimeout(() => document.addEventListener("click", outside), 0);
    return () => {
      window.clearTimeout(id);
      document.removeEventListener("click", outside);
    };
  }, [stay]);

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      e.preventDefault();
      (props.onEscape ?? onClose)();
      return;
    }
    // A window that stays beside the photo does not hold Tab: the photograph and its handles are reached from it.
    if (e.key !== "Tab" || !box.current || stay) return;
    const items = Array.from(box.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(control => control.getClientRects().length);
    const first = items[0];
    const last = items[items.length - 1];
    if (!first || !last) {
      e.preventDefault();
      return;
    }
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      ref={box}
      className={props.className ? `sd-window ${props.className}` : "sd-window"}
      role="dialog"
      aria-modal={stay ? undefined : true}
      aria-label={label}
      tabIndex={-1}
      onKeyDown={onKeyDown}
    >
      <div className="sd-mobile-panel-bar" data-window-head="">
        <strong>{props.title ?? label}</strong>
        <Tooltip label="Close" hint="Put this window away" side="bottom">
          <button type="button" aria-label={`Close ${label}`} onClick={onClose}>
            <svg width="17" height="17" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><path d="m4 4 10 10M14 4 4 14"/></svg>
          </button>
        </Tooltip>
      </div>
      {children}
    </div>
  );
}

/* -------------------------------------------------------------- DoneCancel */

/** The strip of a tool that works in the scene. */
export function DoneCancel(props: { readonly onDone: () => void; readonly onCancel: () => void }) {
  return (
    <div className="sd-done-cancel" role="group" aria-label="Finish the tool">
      <Tooltip hint="Leave the tool and put back what it changed" side="top">
        <button type="button" className="sd-button" data-tone="quiet" onClick={props.onCancel}>
          Cancel
        </button>
      </Tooltip>
      <Tooltip hint="Keep the changes made on the photo and leave the tool" side="top">
        <button type="button" className="sd-button" data-tone="accent" onClick={props.onDone}>
          Done
        </button>
      </Tooltip>
    </div>
  );
}

/* --------------------------------------------------------------- WorkCard */

/** A real wait: the step being done, and a wheel. */
export function WorkCard(props: { readonly step: string }) {
  return (
    <div className="sd-work-card" role="status" aria-live="polite">
      <span className="sd-wheel" aria-hidden="true" />
      <span>{props.step}</span>
    </div>
  );
}

/* ------------------------------------------------------------------ Button */

/** A button with words, for the few places a word is clearer than an icon. */
export function Button(props: {
  readonly children: ReactNode;
  readonly onPress: () => void;
  readonly tone?: "accent" | "quiet";
  readonly size?: "md" | "lg";
  readonly disabled?: boolean;
  /** What a press does, in one sentence. */
  readonly hint: string;
  readonly side?: Side;
}) {
  const { children, onPress, tone = "quiet", size = "md", disabled, hint, side = "top" } = props;
  return (
    <Tooltip hint={hint} side={side}>
      <button type="button" className="sd-button" data-tone={tone} data-size={size} disabled={disabled} onClick={onPress}>
        {children}
      </button>
    </Tooltip>
  );
}

/**
 * One choice among a few words at the bottom of the scene: the pressed word is
 * what is shown. Pressing the lit word again is passed on, so that a choice
 * laid over the others (the comparison) can be put away.
 */
export function BottomChoice<T extends string>(props: {
  readonly label: string;
  readonly options: readonly { readonly value: T; readonly word: string; readonly hint: string }[];
  readonly value: T;
  readonly onChoose: (value: T) => void;
  readonly disabled?: boolean;
}) {
  const { label, options, value, onChoose, disabled } = props;
  return (
    <div className="sd-choice" role="group" aria-label={label}>
      {options.map((option) => {
        const button = (
          <button
            key={option.value}
            type="button"
            className="sd-choice-word"
            data-on={option.value === value ? "" : undefined}
            aria-pressed={option.value === value}
            aria-description={option.hint}
            disabled={disabled}
            onClick={() => onChoose(option.value)}
          >
            {option.word}
          </button>
        );
        return <Tooltip key={option.value} hint={option.hint} side="top">{button}</Tooltip>;
      })}
    </div>
  );
}

/* ------------------------------------------------------------ NumberField */

function formatNumber(value: number, decimals: number): string {
  return value.toFixed(decimals);
}

/**
 * A length or another number with its unit. Typed values are taken on Enter
 * or when the field is left; arrow keys step (Shift: ten steps). Escape puts
 * back the value the field had.
 */
export function NumberField(props: {
  readonly label: string;
  readonly value: number;
  readonly onCommit: (value: number) => void;
  readonly unit?: string;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly decimals?: number;
  readonly disabled?: boolean;
}) {
  const { label, value, onCommit, unit = "mm", min = -Infinity, max = Infinity, step = 0.1, decimals = 1, disabled } = props;
  const [draft, setDraft] = useState(() => formatNumber(value, decimals));
  const editing = useRef(false);

  useEffect(() => {
    if (!editing.current) setDraft(formatNumber(value, decimals));
  }, [value, decimals]);

  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const commit = (next: number) => {
    const v = clamp(Number(next.toFixed(decimals)));
    setDraft(formatNumber(v, decimals));
    if (v !== value) onCommit(v);
  };
  const commitDraft = () => {
    editing.current = false;
    const parsed = Number.parseFloat(draft.replace(",", "."));
    if (Number.isFinite(parsed)) commit(parsed);
    else setDraft(formatNumber(value, decimals));
  };

  return (
    <label className="sd-field" data-disabled={disabled ? "" : undefined}>
      <span className="sd-field-label">{label}</span>
      <span className="sd-field-box">
        <input
          className="sd-field-input"
          type="text"
          inputMode="decimal"
          autoComplete="off"
          spellCheck={false}
          disabled={disabled}
          value={draft}
          onChange={(e) => {
            editing.current = true;
            setDraft(e.target.value);
          }}
          onBlur={commitDraft}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commitDraft();
            } else if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              const base = Number.parseFloat(draft.replace(",", "."));
              const from = Number.isFinite(base) ? base : value;
              const delta = (e.key === "ArrowUp" ? 1 : -1) * step * (e.shiftKey ? 10 : 1);
              editing.current = false;
              commit(from + delta);
            } else if (e.key === "Escape" && editing.current) {
              e.preventDefault();
              e.stopPropagation();
              editing.current = false;
              setDraft(formatNumber(value, decimals));
            }
          }}
        />
        {unit && <span className="sd-field-unit">{unit}</span>}
      </span>
    </label>
  );
}

/**
 * A number that may be left out (e.g. a measurement not taken yet): empty, it shows a dash; a typed value is
 * taken on Enter or when the field is left, and emptied again it is taken back (`onCommit(null)`).
 */
export function OptionalNumberField(props: {
  readonly label: string;
  readonly value: number | null;
  readonly onCommit: (value: number | null) => void;
  readonly unit?: string;
  readonly min?: number;
  readonly max?: number;
  readonly decimals?: number;
  readonly disabled?: boolean;
}) {
  const { label, value, onCommit, unit = "mm", min = -Infinity, max = Infinity, decimals = 1, disabled } = props;
  const shown = (v: number | null) => (v === null ? "" : v.toFixed(decimals));
  const [draft, setDraft] = useState(() => shown(value));
  const editing = useRef(false);
  useEffect(() => {
    if (!editing.current) setDraft(shown(value));
  }, [value, decimals]);
  const commit = () => {
    editing.current = false;
    const text = draft.trim().replace(",", ".");
    if (!text) { if (value !== null) onCommit(null); return; }
    const parsed = Number.parseFloat(text);
    if (!Number.isFinite(parsed)) { setDraft(shown(value)); return; }
    const v = Number(Math.min(max, Math.max(min, parsed)).toFixed(decimals));
    setDraft(shown(v));
    if (v !== value) onCommit(v);
  };
  return (
    <label className="sd-field" data-empty={value === null ? "" : undefined} data-disabled={disabled ? "" : undefined}>
      <span className="sd-field-label">{label}</span>
      <span className="sd-field-box">
        <input className="sd-field-input" type="text" inputMode="decimal" autoComplete="off" spellCheck={false}
          aria-label={label} placeholder="—" value={draft} disabled={disabled}
          onChange={(e) => { editing.current = true; setDraft(e.target.value); }}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === "Enter") { e.preventDefault(); commit(); }
            else if (e.key === "Escape" && editing.current) {
              e.preventDefault();
              e.stopPropagation();
              editing.current = false;
              setDraft(shown(value));
            }
          }} />
        {unit && <span className="sd-field-unit">{unit}</span>}
      </span>
    </label>
  );
}

/* ----------------------------------------------------------------- Slider */

function decimalsOf(step: number): number {
  if (step >= 1) return 0;
  return Math.min(3, Math.max(0, Math.ceil(-Math.log10(step) - 1e-9)));
}

/** A small drawn sign for the end of a centred slider: which way the value goes there. */
export function DirectionSign(props: { readonly to: "left" | "right" | "up" | "down" | "cw" | "ccw" | "less" | "more" }) {
  const { to } = props;
  const path = {
    left: "M13 5 6 10l7 5",
    right: "M7 5l7 5-7 5",
    up: "M5 13l5-7 5 7",
    down: "M5 7l5 7 5-7",
    // A line that leans: its left (ccw) or right (cw) end lower.
    ccw: "M4 14 16 7",
    cw: "M4 7l12 7",
    less: "M5 10h10",
    more: "M5 10h10M10 5v10",
  }[to];
  return (
    <svg className="sd-direction-sign" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={path} />
    </svg>
  );
}

/**
 * A value on a track: its name, the track, the value beside it in the
 * person's unit. A drag previews (`onPreview`) and is one change when let go
 * (`onCommit`); an arrow key is one change of one step (Shift: ten). Where the
 * program's own value is given (`proposed`) a mark stands on the track: a press
 * on the mark, or a double press on the track, puts the value back there.
 * Pressing the value lets it be typed (Enter takes it, Escape leaves it).
 * `centred` draws the fill from zero, for values that go to both sides; `ends`
 * are the two small signs of what each end does.
 */
export function Slider(props: {
  readonly label: string;
  readonly value: number;
  readonly min: number;
  readonly max: number;
  readonly step: number;
  readonly unit?: string;
  readonly decimals?: number;
  readonly proposed?: number;
  readonly centred?: boolean;
  readonly ends?: readonly [ReactNode, ReactNode];
  readonly disabled?: boolean;
  readonly onPreview?: (value: number) => void;
  readonly onCommit: (value: number) => void;
  /** Shown instead of the number (e.g. «1 : 1.6»); typing still takes the number. */
  readonly format?: (value: number) => string;
  /** Going back to the proposal is not a value (e.g. «from the gum line again»): the mark calls this instead. */
  readonly onBack?: () => void;
  /** What each end does, in a person's words (the accessible names of the end steppers): e.g. ["darker", "lighter"]. */
  readonly endNames?: readonly [string, string];
  /** A range reported for the value (e.g. by the literature), drawn as a band along the track. */
  readonly band?: readonly [number, number];
  /** What the value changes, in one sentence: the tip of the slider's name and the track's description. */
  readonly hint?: string;
}) {
  const { label, value, min, max, step, unit = "", proposed, centred = false, ends, disabled, onPreview, onCommit, format, band } = props;
  const decimals = props.decimals ?? decimalsOf(step);
  const clamp = (v: number) => Math.min(max, Math.max(min, v));
  const round = (v: number) => Number(clamp(Math.round(v / step) * step).toFixed(Math.max(decimals, decimalsOf(step))));
  const [draft, setDraft] = useState<number | null>(null);
  const [typing, setTyping] = useState<string | null>(null);
  const shown = draft ?? value;
  const span = max - min || 1;
  const fraction = (v: number) => (clamp(v) - min) / span;
  const zero = centred ? fraction(Math.min(max, Math.max(min, 0))) : 0;
  const at = fraction(shown);
  // Over a reported band the value is the knob alone: a fill from the track's start would hide the band.
  const lo = props.band ? at : Math.min(zero, at);
  const hi = props.band ? at : Math.max(zero, at);
  const text = format ? format(shown) : shown.toFixed(decimals);
  const sign = centred && shown > 0 && !format ? "+" : "";

  // The value when the drag began: while it is previewed, `value` may already show the dragged one.
  const start = useRef<number | null>(null);
  const finish = (next: number) => {
    const from = start.current ?? value;
    start.current = null;
    setDraft(null);
    if (Math.abs(next - from) > 1e-9) onCommit(next);
    else onPreview?.(from);
  };
  const back = () => {
    if (proposed === undefined || disabled) return;
    if (props.onBack) { setDraft(null); props.onBack(); return; }
    finish(round(proposed));
  };
  // The signs at the ends are steppers: a press is one fine step that way, a hold repeats; one change when let go.
  const hold = useRef<{ timer: number; value: number } | null>(null);
  const valueRef = useRef(shown);
  valueRef.current = shown;
  const stepBy = (dir: 1 | -1) => {
    const now = hold.current?.value ?? valueRef.current;
    const v = round(now + dir * step);
    if (start.current === null) start.current = value;
    if (hold.current) hold.current.value = v;
    setDraft(v);
    onPreview?.(v);
    return v;
  };
  const pressEnd = (dir: 1 | -1) => {
    if (disabled) return;
    hold.current = { timer: 0, value: valueRef.current };
    stepBy(dir);
    const repeat = () => {
      if (!hold.current) return;
      stepBy(dir);
      hold.current.timer = window.setTimeout(repeat, 70);
    };
    hold.current.timer = window.setTimeout(repeat, 420);
  };
  const releaseEnd = () => {
    const h = hold.current;
    if (!h) return;
    window.clearTimeout(h.timer);
    hold.current = null;
    finish(h.value);
  };
  useEffect(() => () => { if (hold.current) window.clearTimeout(hold.current.timer); }, []);
  const endButton = (i: 0 | 1) => {
    const dir = i === 0 ? -1 : 1;
    if (!ends) return <span className="sd-slider-end" aria-hidden="true" />;
    // At its end of the range the button has nothing to give and says so; it is not switched off, so that a
    // press held until the end still comes up as a press let go.
    const spent = dir < 0 ? shown <= min + 1e-9 : shown >= max - 1e-9;
    return (
      <button type="button" className="sd-slider-end" tabIndex={-1} disabled={disabled} aria-disabled={spent || undefined}
        aria-label={`${label}: ${props.endNames ? props.endNames[i] : dir < 0 ? "less" : "more"}`}
        onPointerDown={(e) => { e.preventDefault(); pressEnd(dir); }}
        onPointerUp={releaseEnd} onPointerLeave={releaseEnd} onPointerCancel={releaseEnd}
        onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); finish(round(valueRef.current + dir * step)); } }}>
        {ends[i]}
      </button>
    );
  };

  // The native `change` comes once a drag is let go (wherever the pointer is) and once per key step.
  const input = useRef<HTMLInputElement>(null);
  const finishRef = useRef(finish);
  finishRef.current = finish;
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const changed = () => finishRef.current(Number(el.value));
    el.addEventListener("change", changed);
    return () => el.removeEventListener("change", changed);
  }, []);

  return (
    <div className="sd-slider" data-disabled={disabled ? "" : undefined} data-centred={centred ? "" : undefined}>
      {props.hint
        ? <Tooltip hint={props.hint} side="top"><span className="sd-slider-label">{label}</span></Tooltip>
        : <span className="sd-slider-label">{label}</span>}
      {typing === null ? (
        <button type="button" className="sd-slider-value" disabled={disabled}
          aria-label={`${label}: ${sign}${text}${unit ? ` ${unit}` : ""}, type a value`}
          onClick={() => setTyping(shown.toFixed(decimals))}>
          {sign}{text}{unit && <span className="sd-slider-unit">{unit}</span>}
        </button>
      ) : (
        <input className="sd-slider-type" type="text" inputMode="decimal" autoComplete="off" spellCheck={false}
          aria-label={label} value={typing} autoFocus
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => setTyping(e.target.value)}
          onBlur={() => {
            const parsed = Number.parseFloat((typing ?? "").replace(",", "."));
            setTyping(null);
            if (Number.isFinite(parsed)) finish(round(parsed));
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              e.currentTarget.blur();
            } else if (e.key === "Escape") {
              e.preventDefault();
              e.stopPropagation();
              setTyping(null);
            }
          }} />
      )}
      <span className="sd-slider-track-row">
        {endButton(0)}
        <span className="sd-slider-track" style={{ "--sd-lo": lo, "--sd-hi": hi, "--sd-zero": zero } as CSSProperties}>
          {band && <span className="sd-slider-band" aria-hidden="true"
            style={{ "--sd-band-lo": fraction(band[0]), "--sd-band-hi": fraction(band[1]) } as CSSProperties} />}
          <input ref={input} type="range" className="sd-slider-input" aria-label={label} aria-description={props.hint} disabled={disabled}
            aria-valuetext={`${sign}${text}${unit ? ` ${unit}` : ""}`}
            min={min} max={max} step={step} value={shown}
            onChange={(e) => {
              const v = Number(e.currentTarget.value);
              if (start.current === null) start.current = value;
              setDraft(v);
              onPreview?.(v);
            }}
            onKeyDown={(e) => {
              if (e.shiftKey && ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) {
                e.preventDefault();
                const dir = e.key === "ArrowRight" || e.key === "ArrowUp" ? 1 : -1;
                finish(round(shown + dir * step * 10));
              }
            }}
            onBlur={() => { if (draft !== null) finish(draft); }}
            onDoubleClick={back} />
          {/* The notch shows once the value has left the proposal: at the proposal it would read as a pin under the knob. */}
          {proposed !== undefined && Math.abs(proposed - shown) >= step / 2 && (
            <Tooltip hint="Put the value back where the program proposed it" side="top">
              <button type="button" className="sd-slider-mark" tabIndex={-1} disabled={disabled}
                aria-label={`${label}: back to the proposal`}
                style={{ "--sd-at": fraction(proposed) } as CSSProperties}
                onClick={back} />
            </Tooltip>
          )}
        </span>
        {endButton(1)}
      </span>
    </div>
  );
}

/* -------------------------------------------------------- DetailedSettings */

const DETAILED_HINT = "Show or hide the finer settings of this window";

/**
 * What a learner seldom needs, at the foot of a window: one disclosure,
 * closed by default, the same in every window.
 */
export function DetailedSettings(props: { readonly children: ReactNode; /** Stands open while this holds (e.g. nothing else in the window can be used). */ readonly open?: boolean }) {
  return (
    <details className="sd-detailed" open={props.open ? true : undefined}>
      {/* The summary must stay the disclosure's first child: the tip is held by its words. */}
      <summary className="sd-detailed-head" aria-description={DETAILED_HINT}>
        <Tooltip hint={DETAILED_HINT} side="top">
          <span className="sd-detailed-words">
            <svg className="sd-detailed-sign" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7"
              strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 5l6 5-6 5" /></svg>
            Detailed settings
          </span>
        </Tooltip>
      </summary>
      <div className="sd-detailed-body">{props.children}</div>
    </details>
  );
}

/* ----------------------------------------------------------------- Action */

/**
 * «Do this on the photograph»: a button that looks pressable and carries a
 * sign (pick a colour, place the row, mark a target, edit a line). `active`
 * when the hand is now doing it on the photograph.
 */
export function Action(props: {
  readonly icon: ReactNode;
  readonly children: ReactNode;
  readonly onPress: () => void;
  readonly active?: boolean;
  readonly disabled?: boolean;
  /** An accessible name when the words are not the whole name. */
  readonly label?: string;
  /** What a press does, in one sentence. */
  readonly hint: string;
}) {
  const { icon, children, onPress, active, disabled, label, hint } = props;
  return (
    <Tooltip hint={hint} side="top">
      <button type="button" className="sd-action" aria-label={label} disabled={disabled}
        aria-pressed={active === undefined ? undefined : active} data-active={active ? "" : undefined}
        onClick={onPress}>
        <span className="sd-action-sign" aria-hidden="true">{icon}</span>
        <span className="sd-action-word">{children}</span>
      </button>
    </Tooltip>
  );
}

/* -------------------------------------------------------------- Segmented */

/** A small choice of two to four values in one row; none lit while the value is none of them (null). */
export function Segmented<T extends string>(props: {
  readonly label: string;
  readonly options: readonly { readonly value: T; readonly word: string; /** What choosing it does, in one sentence. */ readonly hint: string }[];
  readonly value: T | null;
  readonly onChange: (value: T) => void;
}) {
  const { label, options, value, onChange } = props;
  const group = useRef<HTMLDivElement>(null);
  const move = (dir: 1 | -1) => {
    const i = options.findIndex((o) => o.value === value);
    const n = (i + dir + options.length) % options.length;
    const next = options[n];
    if (!next) return;
    onChange(next.value);
    group.current?.querySelectorAll<HTMLButtonElement>(".sd-segment")[n]?.focus();
  };
  return (
    <div className="sd-field">
      <span className="sd-field-label">{label}</span>
      <div
        ref={group}
        className="sd-segmented"
        role="radiogroup"
        aria-label={label}
        onKeyDown={(e) => {
          if (e.key === "ArrowRight" || e.key === "ArrowDown") {
            e.preventDefault();
            move(1);
          } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
            e.preventDefault();
            move(-1);
          }
        }}
      >
        {options.map((o) => (
          <Tooltip key={o.value} hint={o.hint} side="top">
            <button
              type="button"
              role="radio"
              className="sd-segment"
              aria-checked={o.value === value}
              tabIndex={o.value === value || (value === null || !options.some((x) => x.value === value)) && o === options[0] ? 0 : -1}
              onClick={() => onChange(o.value)}
            >
              {o.word}
            </button>
          </Tooltip>
        ))}
      </div>
    </div>
  );
}
