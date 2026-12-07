import type { ReactNode, SVGProps } from "react";

export type DentalIconProps = Omit<SVGProps<SVGSVGElement>, "children" | "name"> & { readonly size?: number | string };

/**
 * All instruments share a 24 px drawing grid and one stroke, and each thing has
 * its own sign: a face is a face with its eyes, a tooth is the molar everyone
 * reads as a tooth, the teeth to design are a row with the chosen ones filled,
 * a scan is the arch seen from the bite, a retracted photograph is the two rows
 * of front teeth closed on each other, the gum is the gum itself, filled, with
 * its scalloped margin and zeniths over three necks. A filled part says
 * "chosen" or "built", or is the thing the sign is about.
 */
const drawings = {
  case: <><path d="M3 7V5.5A1.5 1.5 0 0 1 4.5 4h5L12 7h7.5A1.5 1.5 0 0 1 21 8.5v10a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18.5ZM3 9h18"/><path d="M9 14h6"/></>,
  portrait: <><rect x="3" y="3" width="18" height="18" rx="2.5"/><circle cx="12" cy="9.8" r="3.3"/><path d="M5.8 20.6c.7-3.7 3.1-5.4 6.2-5.4s5.5 1.7 6.2 5.4"/></>,
  landmarks: <><circle cx="12" cy="12" r="9"/><circle cx="8.8" cy="9.8" r="1.15" fill="currentColor" stroke="none"/><circle cx="15.2" cy="9.8" r="1.15" fill="currentColor" stroke="none"/><path d="M7.8 14.2q4.2 4 8.4 0"/></>,
  placement: <><rect x="1.5" y="6" width="3" height="8.4" rx="1.5"/><rect x="6.6" y="6" width="3.9" height="11.6" rx="1.8" fill="currentColor"/><rect x="13.5" y="6" width="3.9" height="11.6" rx="1.8" fill="currentColor"/><rect x="19.5" y="6" width="3" height="8.4" rx="1.5"/></>,
  shape: <><path d="M12 6.2C10.6 5 9 4.2 7.4 4.2 5 4.2 3.8 6 3.8 8.3c0 2.2 1 3.6 1.5 5.6.6 2.6.9 6 2.6 6 1.6 0 1.5-4.7 4.1-4.7s2.5 4.7 4.1 4.7c1.7 0 2-3.4 2.6-6 .5-2 1.5-3.4 1.5-5.6 0-2.3-1.2-4.1-3.6-4.1-1.6 0-3.2.8-4.6 2Z"/></>,
  gingiva: <><path fill="currentColor" stroke="none" d="M1.5 6A1.5 1.5 0 0 1 3 4.5h18A1.5 1.5 0 0 1 22.5 6v9.1c-.4-4-1.4-6-3.5-6s-3 2-3.3 6c-.6-5.6-1.900-8.300-3.700-8.300s-3.100 2.700-3.700 8.300c-.3-4-1.200-6-3.300-6s-3.100 2-3.500 6Z"/><path d="M8 15.100c0 2.700.400 4.400 1.200 4.400h5.600c.800 0 1.200-1.700 1.200-4.400M1.500 15.100c0 2 .3 3.400 1 3.400h3.300M22.500 15.100c0 2-.3 3.400-1 3.400h-3.300"/></>,
  color: <><path d="M12 3c3.6 4.3 6 7.4 6 10.6a6 6 0 0 1-12 0C6 10.400 8.400 7.300 12 3Z"/><path d="M12 6.800c2.200 2.800 3.500 4.900 3.500 6.800a3.500 3.500 0 0 1-3.500 3.500Z" fill="currentColor" stroke="none"/></>,
  curve: <><path d="M3 7q9 15 18 0"/><circle cx="3" cy="7" r="1.4"/><circle cx="12" cy="14.5" r="1.4"/><circle cx="21" cy="7" r="1.4"/></>,
  mouth: <><path d="M2.5 12c3-3.5 6-5.4 7.7-5L12 8l1.8-1c1.7-.4 4.7 1.5 7.7 5-3.5 4.8-6.5 6-9.5 6s-6-1.2-9.5-6Z"/><path d="M2.5 12c4.5-1 7 .6 9.5.6s5-1.6 9.5-.6"/></>,
  compare: <><rect x="2.5" y="5" width="19" height="14" rx="2"/><path d="M12 2.5v19M4 16l3.8-4 4 3.6"/></>,
  library: <><path d="M7 5.5V4.6A1.6 1.6 0 0 1 8.6 3h10.8A1.6 1.6 0 0 1 21 4.6v10.8a1.6 1.6 0 0 1-1.6 1.6h-.900"/><rect x="3" y="6" width="15" height="15" rx="2.5"/><path d="M10.5 10.3c-.7-.600-1.5-1-2.3-1-1.2 0-1.8.900-1.8 2 0 1.1.5 1.8.7 2.8.3 1.3.5 3 1.3 3s.8-2.3 2.1-2.3 1.3 2.3 2.1 2.3 1-1.7 1.3-3c.2-1 .7-1.7.7-2.8 0-1.1-.6-2-1.8-2-.8 0-1.6.4-2.3 1Z"/></>,
  scan: <><path d="M3.2 20.5C3.2 12 6.4 3.5 12 3.5s8.8 8.5 8.8 17h-4.9c0-6-1.5-11.3-3.9-11.3S8.1 14.5 8.1 20.5Z"/><path d="M3.7 15.5h4.8M15.5 15.5h4.8M5.3 10l4 1.8M18.7 10l-4 1.8M8.6 5.4l2 3.9M15.4 5.4l-2 3.9"/></>,
  align: <><rect x="3" y="3" width="13" height="13" rx="2.5"/><rect x="8" y="8" width="13" height="13" rx="2.5" strokeDasharray="2.6 2.2"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/></>,
  measure: <><path d="m2.8 15.5 12.7-12.7 5.7 5.7L8.5 21.2Z"/><path d="m6.9 11.4 2.2 2.2M10.1 8.2l2.2 2.2M13.3 5l2.2 2.2"/></>,
  retracted: <><path d="M3.6 12.6V8.1a1.9 1.9 0 0 1 3.8 0v-1a2.3 2.3 0 0 1 4.6 0 2.3 2.3 0 0 1 4.6 0v1a1.9 1.9 0 0 1 3.8 0v4.5H3.6M7.4 8.1v4.500M12 7.1v5.500M16.600 8.1v4.500"/><path d="M4.800 12.600v3.600a1.800 1.800 0 0 0 3.600 0v1a1.800 1.800 0 0 0 3.600 0 1.800 1.800 0 0 0 3.600 0v-1a1.800 1.800 0 0 0 3.600 0v-3.600M8.400 12.600v3.600M12 12.600v4.600M15.600 12.600v3.600"/></>,
  "face-scan": <><path d="M8 3H4.5A1.5 1.5 0 0 0 3 4.5V8M16 3h3.5A1.5 1.5 0 0 1 21 4.5V8M3 16v3.5A1.5 1.5 0 0 0 4.5 21H8M21 16v3.5a1.5 1.5 0 0 1-1.5 1.5H16"/><path d="M12 6.2c2.6 0 4.3 1.9 4.3 4.7 0 3.4-1.9 6.9-4.3 6.9s-4.3-3.5-4.3-6.9c0-2.8 1.7-4.7 4.3-4.7Z"/><path d="M5.5 12h13" strokeDasharray="1.8 1.8"/></>,
  waxup: <><path d="M3.2 20.5C3.2 12 6.4 3.5 12 3.5s8.8 8.5 8.8 17h-4.9c0-6-1.5-11.3-3.9-11.3S8.1 14.5 8.1 20.5Z"/><path d="M5.3 10 9.3 11.8c.700-1.6 1.6-2.6 2.7-2.6s2 1 2.7 2.6L18.7 10C17.2 6 14.9 3.5 12 3.5S6.8 6 5.3 10Z" fill="currentColor"/><path d="M3.7 15.5h4.8M15.5 15.5h4.8"/></>,
  outline: <><path strokeDasharray="2.6 2.2" d="M8 4.3q4-1.5 8 0c1.8 4.8 2 10 .9 15.2q-4.9 1.7-9.8 0C6 14.3 6.2 9.1 8 4.3Z"/></>,
  sliders: <><path d="M3 6.5h3.3M10.7 6.5H21M3 12h10.3M17.7 12H21M3 17.5h5.3M12.7 17.5H21"/><circle cx="8.5" cy="6.5" r="2.2"/><circle cx="15.5" cy="12" r="2.2"/><circle cx="10.5" cy="17.5" r="2.2"/></>,
  "tooth-settings": <><path d="M12 4.3c-1-.9-2.2-1.5-3.4-1.5-1.8 0-2.7 1.3-2.7 3 0 1.6.7 2.6 1.1 4.1.4 1.9.7 4.4 1.9 4.4s1.1-3.4 3.1-3.4 1.9 3.4 3.1 3.4 1.5-2.5 1.9-4.4c.4-1.5 1.1-2.5 1.1-4.1 0-1.7-.9-3-2.7-3-1.2 0-2.4.6-3.4 1.5Z"/><path d="M3 19.5h9.3M16.7 19.5H21"/><circle cx="14.5" cy="19.5" r="2.2"/></>,
  place: <><path d="M3.2 20.5C3.2 12 6.4 3.5 12 3.5s8.8 8.5 8.8 17h-4.9c0-6-1.5-11.3-3.9-11.3S8.1 14.5 8.1 20.5Z"/><path d="M12 12.5v8M9.3 17.8l2.7 2.7 2.7-2.7"/></>,
} satisfies Record<string, ReactNode>;
export type DentalSymbolName = keyof typeof drawings;
export function DentalSymbol({ name, size = "1em", ...props }: DentalIconProps & { name: DentalSymbolName }) {
  return <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" {...props}>{drawings[name]}</svg>;
}
export function FaceLinesIcon(props: DentalIconProps) { return <DentalSymbol name="landmarks" {...props}/>; }
export function ToothIcon(props: DentalIconProps) { return <DentalSymbol name="shape" {...props}/>; }
export function TeethRowIcon(props: DentalIconProps) { return <DentalSymbol name="placement" {...props}/>; }
export function MouthIcon(props: DentalIconProps) { return <DentalSymbol name="mouth" {...props}/>; }
