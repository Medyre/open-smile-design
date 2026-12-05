/**
 * The first public version works from photographs only: it is a tool for
 * learning and showing smile ideas. Everything that needs a 3D scan (the scan
 * slots of a project, the scan in the editor, wax-up, crowns on the scan, STL)
 * stays in the code behind this switch and comes back with `?scans` in the
 * address.
 */
export const SCANS = typeof location !== "undefined" && new URLSearchParams(location.search).has("scans");
