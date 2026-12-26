# How Open Smile Design is built

A map for whoever changes the code, person or agent. The rules are in
`AGENTS.md`, the screen in `DESIGN.md`, what must hold in `ACCEPTANCE.md`.

## The path of a photograph

1. **Project files** (`src/app/CaseStudio.tsx`, `CaseWorkspace.tsx`,
   `src/project/`). New project, the two photo slots (retracted photograph,
   smiling portrait), opening and saving the work file. Nothing is kept in the
   browser: the stores run on an in-memory IndexedDB (`project/workSession.ts`)
   and the work is one `.smiledesign` file (a ZIP).
2. **Reading the photographs** (`src/face/`). On the portrait: face landmarks
   (MediaPipe, `detectFace.ts`: in a worker, or on the page where the browser
   gives a worker no WebGL), lips, facial lines. On the retracted photograph:
   the upper row (`upperRow.ts`), its edges and gum line (`gumLine.ts`,
   `gingivalMargin.ts`), and the lower row (`lowerRow.ts`: the upper row's
   reader on the photograph turned upside down, and the upper teeth's edge
   over the lower crowns). The two are matched on tooth contacts
   (`matchPhotos.ts`, `pairPoints.ts`).
3. **The teeth to design** (`src/app/TreatmentScopePicker.tsx`). A chart of
   both arches drawn from the default crown set
   (`scripts/build-treatment-chart.mjs` → `treatmentChartShapes.ts`; rerun it if
   the set changes). The front six by default.
4. **The first design** (`src/scene/fitPairedCrowns.ts`, `placeRow.ts`,
   `src/arch/`). Crowns are laid on the teeth the photograph shows; the teeth
   behind the canines stand on a fitted arch. The proportions it aims at are in
   `src/core/aesthetics.ts`. Lower teeth stand as an even row on the lower
   row's reading (`scene/lowerRow.ts`), or under the upper row where it is
   not read.
5. **The editor** (`src/app/App.tsx`): one scene, stages on the right (Face,
   Lips, Teeth, Gingiva, Colour), project and objects on the left, what is shown
   at the bottom (Before / Compare / After, References, Outline, Measures,
   Layers, View).
   `App` calls the parts of one design in turn, each a hook given the ones
   before it: the history (`useDesignHistory`), the view (`useEditorView`), the
   chosen tooth (`useToothSelection`), what is open and in hand (`useStages`),
   the scans (`useScanWork`), the chart of teeth (`useScopeChart`), the open
   design and the files taken in (`useDesignSession`, `useFileIntake`), the
   picks on a photograph (`usePhotoPicks`), the keys (`useEditorKeys`), what is
   shown (`useShownDisplay`). It gives the plan to its windows through the
   editor's store (`editor.ts`: `useEditor()` reads the plan, `push`, and the
   named edits of `useDesignEdits.ts`). The rails (`ObjectsRail`, `ToolsRail`,
   `DisplayRail`), the windows over the scene (`SceneWindows`) and each window
   (`ParametersWindow`, `ToothWindow`, `ExportWindow`, …) are their own files,
   built on `Window` and `Rail` from `src/ui/controls.tsx`. The head of
   `App.tsx` says in which order to read it.
6. **Export** (`src/export/`): before-and-after picture, presentation page,
   video.

## The data

- **`ViewPlan`** (`src/core/view.ts`) is what the screen edits: the photograph,
  facial lines, mouth opening, and one `ToothDesign` per tooth (FDI number,
  closed outline in the photograph's pixels, form record, shade). A plan shown
  on the retracted photograph is projected from the portrait's
  (`scene/pairedDesign.ts`) and carries the photograph's gum line; edits are
  mapped back (`commitPairedCrowns`).
- **The plan document** (`src/core/plan.ts`, `smile-plan.schema.json`) is the
  saved form: outlines in the `face` frame, forms by id and version, 3D poses
  in the scan's `source` frame.
- **History**: every finished gesture is one step (`src/app/history.ts`); a
  drag is shown as a draft (`scene/store.ts`) and written once on release.
- **The photograph's scale** (`mmPerPx`, saved as `frames.scale`) is an
  assumption until the person gives the real width of their 11
  (`scaleCalibrated`, `calibrated: true` on the entered scale;
  `src/app/proportions.ts`), laid on their own 11 on the photograph: the two
  sides the hand pressed (landmarks `hand-11-side-left` / `-right`, the plan's
  frame) or else the retracted photograph's reading of 11, never the design's
  11. The first proposal is drawn at a central of
  average width, used where the program needs a size and never shown as a
  length. Only a measured scale (`measuredMmPerPx` in `core/view.ts`: a scan,
  or the real width of 11) gives mm on screen; until then a window tells a
  distance in per cent of a central's width (`lengthUnit` in
  `src/app/windowValues.ts`).

### Coordinates

Each stored quantity names its frame; frames are joined by explicit matrices
named `a<-b` (maps b to a), row-major, right-handed, each with a round-trip
test (`src/core/frames.ts`).

| Frame | Meaning | Unit |
|---|---|---|
| `photo` | Pixels of the original file, origin top-left; EXIF orientation is a recorded matrix | px |
| `face` | From the facial lines: origin on the midline, X to the person's left, Y down | mm after calibration |
| `source` | A scan's own coordinates, as in its file; never moved | mm |
| `photo<-source` | The camera that matches photograph and scan | — |

The original photograph and scan are never rewritten; derived geometry is
recomputed, not stored.

## The scene (`src/scene/`)

The largest part. `Scene.tsx` holds one canvas (the picture), one SVG overlay
(outlines and handles, `Overlay.tsx`) and the gestures.

- **Layers.** The picture is painted by `paintScene` (`paint.ts`) in three
  layers, each switched off on its own (`Display.hidden`): the photograph with
  its references; the designed teeth; the gum's fit to the teeth. `paint.ts`
  holds the order of the passes; the passes live beside it: the mouth's
  opening (`mouthMask.ts`), the teeth themselves (`paintAfter.ts`), and on a
  retracted photograph the corridor, the contacts and the gum
  (`retractedPasses.ts`). A crown is
  shown as the hand put it; with the gum layer on, a neck that reaches above the
  photograph's gum goes under it (`seatNecks.ts`) and the gum comes down to a
  neck moved below it (`designedGum.ts`, painted by `carryGumDown`). The gum
  layer off is a plan without a gum line. A lower crown is shown with the
  neck it is generated with, cut along the upper teeth's edge where they
  stand in front of it (`ViewPlan.upperCover`), and drawn before the upper
  crowns; the person's own lower teeth round the lower crowns are covered by
  the upper row's pass run on the window turned upside down
  (`coverOwnLowerTeeth` in `retractedPasses.ts`, on `ViewPlan.lowerGum`).
- **A crown.** Its outline is a skeleton (zenith, contacts, corners, edge,
  `crownSkeleton.ts`); the library crown is generated under it as a mesh
  (`crownShape.ts`; a lower tooth is the same crown on a frame turned half a
  turn, its mesial side by `mesialSign` in `teeth2d.ts`) and rendered as enamel over dentin (`crownRender.ts`, its
  shaders in `crownShader.ts`, the white spots, cracks and coloured mamelons
  grown from noise in `crownCharacter.ts`, its meshes in `crownMesh.ts`,
  `restorationOptics.ts`); the library windows' pictures are drawn by the same
  renderer (`crownThumbnails.ts`). The photograph's light, colour and grain are carried
  onto it (`photoLight.ts`, `photoComposite.ts`, `jpegTables.ts`).
- **Editing.** What the hand can take is one list (`targets.ts`) that the
  overlay draws and the pointer tests, so what is seen is what is hit. A drag is
  a pure function of where it began and where the hand is (`drag.ts`), applied
  through `edit.ts`, `toothPull.ts` (the outline pulled anywhere),
  `toothPoints.ts`, `groupScale.ts` (several teeth framed and scaled together)
  and `scopedEdit.ts` (a tooth, its pair, or a group).
- **Speed.** While a drag lasts the last whole picture is kept and the moved
  crowns are carried into their new boxes (`carryCrowns` in `Scene.tsx`); the
  whole painting runs once the hand rests. A wheel or pan scales the kept
  picture and repaints once at rest.
- **Over the picture, not in it.** Measures are drawn by the overlay from
  `measureMarks.ts` (the design's proportions, zenith steps and tilts as the
  photograph shows its crowns). The change light (`changeFlash.ts`) compares
  the whole picture at rest before an edit of the form or the colour with the
  one after it, in cells over the crowns, and lays the changed cells on a
  canvas of its own over the scene's; the app counts those edits
  (`changeFlash` in `SceneProps`).

## Crowns and libraries

- `public/libraries/natural*` — the built-in crown sets (CC BY 4.0, credited in
  `THIRD_PARTY.md`), read by `src/library/naturalLibrary.ts`.
- `src/teeth/` — parametric forms and the twelve starter collections.
- `src/library/` — the person's own libraries: STL, PLY, OBJ, ZIP, tooth-bow
  XML metadata (`toothBowXml.ts`).

## Behind `?scans`

Intraoral scans, photo-to-scan alignment, crowns on the scan, wax-ups and STL
export: `src/scan/`, `src/alignment/`, `src/placement/`, `src/waxup/`,
`scene/ScanScene.tsx`. Unfinished; hidden unless the page is opened with
`?scans`.

## Checks

- `pnpm test` — unit tests, beside their sources (`*.test.ts`).
- `pnpm e2e` — builds the page and runs the browser tests (`tests/e2e/`) on
  synthetic photographs (`fixtures/`) in Chromium, Firefox and WebKit; one
  browser alone: `--project=chromium`. `pnpm e2e:container` runs them in
  WebKit inside Docker, with no window on the screen
  (`scripts/e2e-container.sh`; its Firefox has no WebGL and cannot find a
  face, so it is left out). The test runner's Linux WebKit has no video
  recorder: the video checks are skipped there. Beside a page someone is working in,
  build elsewhere and give the run its own port: `SMILE_E2E_PORT` and
  `SMILE_E2E_DIST` (see `playwright.config.ts`). They leave their pictures under
  `test-results/evidence/` (`SMILE_EVIDENCE=1`: in `evidence/`); neither folder
  is kept in the repository.
- `pnpm typecheck`.
- `pnpm panel:fit` — the first design on a panel of photographs
  (`DATASETS.md`), for changes that must hold across many smiles.

## Other folders

- `scripts/` — the chart builder, the side-teeth builder, panel tools.

### Picture review and colour

The file comparison and the temporary preview (`app/SmilePreview.tsx`) share `pairRow` in `export/comparison.ts`.
Only an in-memory canvas is used. The editor stays mounted. No extra view state is written to a project.
`scene/drawnShade.ts` keys a light estimate by its photograph object. The controls observe just the onscreen
photograph. Repainting the other half of a pair no longer changes the readout.
`scene/portraitDetail.ts` checks the surroundings of the mouth in registered coordinates, with the photographs
in memory. A confirmed detail derives its lip curve from the current portrait through the registration matrix.
The test never assigns a lip mask to an independent retracted photo merely because the teeth match.
