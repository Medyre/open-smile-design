# Open Smile Design — notes for contributors and coding agents

Open Smile Design is a page for learning and research on the aesthetics of the
teeth and the smile: a retracted photograph of the teeth (and, if wanted, a
smiling portrait), the lines of the face, tooth proportions, new tooth outlines
over the photograph, a before / after picture. It runs entirely in the browser.
Scans and 3D design on them are an unfinished part, hidden behind `?scans`.

Read `ARCHITECTURE.md` for the map of the code and the data, `DESIGN.md` for
the screen, `ACCEPTANCE.md` for what must hold.

## Rules

1. **Licences.** Dependencies, models and data under MIT, BSD, ISC or
   Apache-2.0 only; fonts also under OFL-1.1. No GPL, LGPL or AGPL
   dependencies, no "non-commercial" or "research only" weights or datasets.
   Every new dependency, model file and data file gets a line in
   `THIRD_PARTY.md` (name, version, licence, source URL, what it is for). The
   licence check in the test suite fails on anything else. If the licence of a
   thing is unclear, it is not used. The project itself is AGPL-3.0
   (`LICENSE`).
2. **No private data, ever.** No photograph, scan or name of a real person, no
   local path, in any file or commit message: a face cannot be taken back out
   of a public history. Fixtures are synthetic or openly licensed, each listed
   in `fixtures/SOURCES.md`. Your own test photographs are read from the
   directory named by `SMILE_PRIVATE_FIXTURES` and never copied into the
   repository.
3. **Names and look.** The product is "Open Smile Design". No other company's
   or product's name, mark or link in code, tests, file names, documents or on
   the screen, except the credits a licence requires (`THIRD_PARTY.md`,
   `fixtures/SOURCES.md`). Do not reproduce the screens, icons or tooth
   libraries of another product.
4. **Records and coordinates.** The original photograph and scan are never
   rewritten. Every stored quantity names its coordinate frame; frames are
   joined by explicit matrices (`ARCHITECTURE.md`, "Coordinates"). Derived
   geometry is recomputed, not stored as truth.
5. **The program proposes, the hand corrects.** After the photographs are
   given, the lines and a first design appear without a press, and everything
   proposed stays editable by hand. The screen shows the work only: one scene,
   objects on the left, stages on the right, what is shown at the bottom; no
   status lines, counters or sentences about what was done. A wait says what
   is being done.
6. **Nothing leaves the computer.** Photographs are processed in the browser
   and sent nowhere; nothing is kept in the browser either — the work is saved
   as a file. A change that adds a request to another server, or storage in
   the browser, is refused by the tests (`own-origin.pw.ts`, `coming-back.pw.ts`).
7. **For learning and research, not a medical device.** On screen and in
   documents: a *project*, *teeth to design*, the *person* in the photo — no
   patient, treatment, clinic, diagnosis or laboratory words, and nothing that
   reads as a medical claim or promises a result.

## Checks

`pnpm test` (unit), `pnpm typecheck`, `pnpm e2e` (browser tests in Chromium,
Firefox and WebKit), `pnpm e2e:container` (WebKit in Docker, no window on the
screen). A change comes with the checks that show it works; say what you did
not exercise rather than call it done.
