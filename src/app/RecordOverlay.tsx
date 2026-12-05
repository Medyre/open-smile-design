/**
 * A photograph laid over another to judge their match by eye (`LaidPhoto`), and how much of it shows
 * (`OverlayOpacity`). Apart from the screen because the pair editor and the combined view both lay one.
 */
import { useId } from "react";
import type { ImportedPhoto } from "./photo";

/** How much of the laid-over photograph shows when the matching opens: half and half. */
export const OVERLAY_OPACITY = 0.5;

/**
 * A photograph laid over another one. It fades out from its middle to its border, so what is compared is the
 * teeth of the two photographs and not a rectangle with a hard edge across the lips.
 */
export function LaidPhoto({ photo, matrix, opacity }: { photo: ImportedPhoto; matrix: ArrayLike<number>; opacity: number }) {
  const id = "sd-laid" + useId().replace(/[^a-zA-Z0-9]/g, "");
  return (
    <>
      <defs>
        <radialGradient id={id + "-soft"}>
          <stop offset="0.5" stopColor="white" />
          <stop offset="1" stopColor="black" />
        </radialGradient>
        <mask id={id + "-fade"} maskUnits="userSpaceOnUse" x={0} y={0} width={photo.widthPx} height={photo.heightPx}>
          <rect width={photo.widthPx} height={photo.heightPx} fill={`url(#${id}-soft)`} />
        </mask>
      </defs>
      <image
        className="sd-record-overlay"
        href={photo.url}
        width={photo.widthPx}
        height={photo.heightPx}
        opacity={opacity}
        pointerEvents="none"
        mask={`url(#${id}-fade)`}
        transform={`matrix(${[0, 3, 1, 4, 2, 5].map((i) => matrix[i]).join(" ")})`}
      />
    </>
  );
}

/**
 * How much of the photograph laid over the other one shows, from not at all to
 * all of it: the hand fades between the two to judge the match by eye. A way of
 * looking, kept while the matching is open; it is not part of the work and not
 * a step of its history.
 */
export function OverlayOpacity({
  value,
  onChange,
  disabled,
}: {
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  // The slider shows where it stands: how much of the laid-over photograph is seen, in per cent.
  return (
    <>
      <input
        type="range"
        className="sd-record-opacity"
        aria-label="Overlay opacity"
        aria-valuetext={`${Math.round(value * 100)} %`}
        min={0}
        max={1}
        step={0.05}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
      />
      <output className="sd-record-opacity-value" aria-hidden="true" data-disabled={disabled || undefined}>
        {Math.round(value * 100)} %
      </output>
    </>
  );
}
