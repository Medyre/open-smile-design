# What "good free software" means here, and how to check it

The aim: a dental student, or a dentist studying smile aesthetics, opens the
page, drops a photo, and in a minute sees a believable designed smile on it,
then changes it and sees what each change does — without instructions, without
an account, without the photo leaving the computer. It is a page for learning
and research, not a medical device; no check here asks it to diagnose or to
promise a result. Each section below is one goal with
checks a machine can run. A task for an agent is "make section X pass"; it is
done when every check of X passes in Chromium and WebKit, the evidence is in
`evidence/<section>/`, and what was not exercised is named.

Only one kind of check is not automatic: a dentist's eye (marked **eye**).
Nothing may be reported as passing on the strength of an eye check nobody has
made.

## The panel

Most checks run over a panel of photos, not one. It lives outside the
repository, in the directory named by `SMILE_PRIVATE_FIXTURES`:

- `faces-sfhq/` — synthetic faces, 1024 px. Use the first 60 that have a
  detected face with teeth visible (a fixed, sorted list written to
  `panel/sfhq.txt` in the fixtures directory on first run).
- `faces-easyportrait/` — real faces with masks (class 8 is teeth, lips have
  their own classes). Use the first 60 of the validation split in which the
  teeth mask has more than 1,500 pixels. Private: never copied, never shown.
- `scans-poseidon3d/`, `scans-prosthoobjects3d/` — upper-arch scans.

`pnpm panel:fit` (`scripts/fit-panel.mjs`, Playwright) runs the page over the
panel the way a person does (New project, photo, Design smile, Done) and
writes a report and a contact sheet outside the repository; its `acceptance`
part holds the numbers of sections A–C below (`scripts/panelSections.mjs`),
`--roll=N` adds B.6. Numbers below are read from that report. Where a length is in
millimetres on a photo, the scale is 63 mm between the pupils.

## A. First minute

1. From a cold load, dropping a photo shows facial lines and teeth within
   5 s on the panel's median photo (laptop, no throttling); within 12 s under
   4× CPU throttling.
2. No press is needed between the drop and the proposal.
3. Zero `pageerror` and zero `console.error` over the whole panel.
4. After the first load the whole path works offline
   (`context.setOffline(true)` before the drop).

## B. The proposal lands on the mouth

On both face sets:

1. A face is found in ≥ 95 % of the panel; where none is found the hand path
   opens by itself and says so in one plain line.
2. EasyPortrait: ≥ 95 % of teeth-mask pixels lie inside the proposed mouth
   opening, median over the panel; the opening's area is ≤ 2.2 × the area of
   teeth plus the dark between the lips.
3. The proposed midline is within 1.0 mm of the middle between the central
   incisors' mask columns (EasyPortrait) in ≥ 80 % of photos.
4. The incisal edge of the proposed centrals is within 1.0 mm of the lower
   edge of the upper teeth in the mask in ≥ 80 % of photos.
5. The proposed row 13–23 is within 10 % of the width of the visible upper
   teeth in ≥ 80 % of photos.
6. Head roll up to 15° changes none of 2–5 by more than 0.5 mm (rotate the
   photo, compare in the face frame).

## C. The "after" picture

1. Outside the mouth opening, dilated by 3 px, the "after" image equals the
   photo exactly (pixel difference 0).
2. Median luminance of the drawn enamel is within 0.85–1.25 of the median
   luminance of the original teeth (EasyPortrait mask) at the default shade;
   its hue is within 12° of theirs.
3. The transition at the mouth edge is feathered: no column of the difference
   image has a step larger than 40 % of the local contrast within 2 px.
4. Lips always cover teeth: no drawn pixel where the lip mask is set.
5. **eye**: on the contact sheet of 20 photos a dentist marks which look
   believable; the goal is 16 of 20.

## D. Correcting by hand

1. Each finished gesture makes exactly one history step; undo after any
   sequence of 30 random edits returns a plan equal to the one before them.
2. While dragging a tooth on a 4,000 px photo, 95 % of frames take ≤ 20 ms.
3. Every action reachable by pointer is reachable by keyboard; a scripted
   keyboard-only run goes from photo to PNG.
4. Touch: one finger pans, two pinch, a tooth drags (scripted touch events,
   and named as not checked on a real device until it is).

## E. Libraries

1. The built-in natural library (`public/libraries/natural/`, the first of three sets) is the default;
   its credit line stands on the Licences page, linked from the home screen.
2. No library file and no face model is requested before a photo is chosen.
3. Changing the library keeps every tooth's position, width and length within
   0.1 mm.
4. An imported private library never appears in a network request, an
   exported plan, or the repository.

## F. With a scan

1. An upper-arch STL of 100 MB opens in ≤ 10 s; orbiting holds 30 fps.
2. A synthetic arch rendered through a known camera: alignment recovers the
   camera within 0.5° and 0.2 mm; the residual shown equals the measured one.
3. On 20 Poseidon3D scans the placed crowns stand within 1.0 mm of the scan's
   own labelled crowns at the incisal edge (median).
4. Exported STL, reloaded over the scan, deviates from the design by
   ≤ 0.01 mm and is in the scan's own coordinates (no offset, no flip).

## G. What goes out

1. Before / after PNG at the photo's own resolution; nothing drawn outside
   the mouth; no interface elements in it.
2. The presentation page and the project file open in a browser with the
   network off and without an account; the project file reloads to an equal
   plan.
3. Plan JSON saved, loaded and saved again is byte-equal.

## H. Coming back

Nothing is kept in the browser: the work of
a sitting lives in the page's memory and the user keeps it as one file.

1. ⌘S saves the whole work (projects, photos, scans, designs, history,
   camera, own libraries) as one `.smiledesign` file; ⌘O or "Open a saved
   file" opens it again to the same screen, photo, design, history and camera.
2. Leaving the page with unsaved work asks first; right after a save it does
   not ask.

## I. Weight and speed

1. Before a photo is chosen the page has transferred ≤ 600 kB (compressed).
2. Choosing a photo adds ≤ 6 MB once, from this origin only, cached after.
3. Interactive within 3 s of load under 4× CPU throttling.

## J. Awkward input

Each has one expected behaviour, checked by a test with a made fixture:
a 12 MP phone photo with EXIF rotation (upright, proposal correct); HEIC
(opened, or one line saying to export as JPEG); no face (hand path); two
faces (the larger, no question); closed lips (lines, no teeth, a tool to open
the mouth polygon by hand); a profile view (hand path); a 20 kB thumbnail
(works, says nothing); a PDF or a video dropped (one plain line).

## K. Nothing leaves the computer

1. During the whole panel run every request is a `GET` to the page's own
   origin for a static file. No third-party origin at all, fonts included.
2. The page works under `Content-Security-Policy: default-src 'self';
   img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self'
   blob:; worker-src 'self' blob:; style-src 'self' 'unsafe-inline';
   script-src 'self' 'wasm-unsafe-eval'` (the tool reads its own blobs back
   with `fetch`: without `connect-src blob:` the facial lines silently do not
   appear).
4. A save or an open that fails says so in one plain line; it never fails
   silently.
3. Nothing is written into the browser's storage (IndexedDB, local or session
   storage, caches) at any time; the only copies are the files the user saves.

## L. Screen (DESIGN.md)

Checked by `tests/e2e/screen-rules.pw.ts` at 1280 × 800 and 1920 × 1147.

1. The home screen carries its title, its two actions and the line of
   promises DESIGN.md allows ("Words that are allowed"), nothing else. The
   project files before a photo: ≤ 25 words (the two empty slots carry their
   short capture hints; measured 25 on 1 December 2026). With a design open
   and no window: ≤ 30 (measured 12).
2. No `text-transform: uppercase`; no label of three or more capital letters
   other than FDI, STL, PNG, PLY, OBJ.
3. Every icon button has an accessible name; text contrast ≥ 4.5 : 1. The
   check judges text on a flat background; text over the gradients of the
   home and the files screens is counted and not judged (by eye there).
4. At 1280 px and 1920 px the rails are 64 px and 96 px; at 390 × 844 nothing
   overlaps and nothing scrolls sideways.
5. `prefers-reduced-motion`: no animation runs.
6. Every button, switch and slider of the screens a person meets (home,
   project files, the matching of the photographs, the teeth to design, the
   editor with each stage, part and window) has one short sentence on what a
   press does: its accessible description, shown beside it when the mouse
   rests on it, whole inside the window and not over the control; no word of a
   clinic, no sentence about what was done (`tests/e2e/control-hints.pw.ts`).

## M. Fit to publish

1. The repository builds and passes `pnpm test` and `pnpm e2e`.
2. Every dependency, model and data file is in `THIRD_PARTY.md` with a
   permissive licence; a test fails otherwise.
3. No other product's name in code, tests, file names or the interface.
4. No private photographs, personal names or local paths in any file or
   commit message.
5. Chromium, WebKit and Firefox pass the end-to-end run.

## Order of work

B, then C, then E — a proposal that lands and looks right is the product.
Then K and I (trust and speed on a public page), J, D, G, H, L, F, M.

## Not asked of the free version

Accounts, cloud, collaboration, a video from a single still, adapting the
lower gum to a design (lower teeth are designed, painted and edited as upper
ones: `tests/e2e/lower-teeth.pw.ts`; their gum stays the photograph's),
orthodontic movement, anything that claims a diagnosis or reads as treatment
planning.

## How to hand a section to an agent

"Read `AGENTS.md`, `DESIGN.md` and `ACCEPTANCE.md`.
Make section **B** pass. Write the checks first, show the numbers before and
after, keep every other section's checks passing, and say what you did not
exercise."
