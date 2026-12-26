<a href="https://medyre.com/smile-design/"><img src=".github/home.jpg" alt="The first screen of Open Smile Design" /></a>

# Open Smile Design

A free page for learning and research in smile aesthetics. A retracted
photograph of the teeth goes in, and a designed smile is drawn over it, before
and after.

**[Open it in the browser](https://medyre.com/smile-design/)**

Source: [github.com/Medyre/open-smile-design](https://github.com/Medyre/open-smile-design)

## What's new in v0.1.0 · 26 December 2026

Choose **View → Smile preview** to compare the design with the original
without guides or handles. Hold the picture to see the original, or use the
left and right arrow keys. Zoom in to compare the same teeth at the same scale.

- **More natural enamel.** Highlights and texture respond to the light in
  the photo. The first design has softer canine tips.
- **Better placement.** Bright reflections are less likely to be mistaken
  for gaps between teeth. When the second image is a crop of the portrait,
  the lips cover the teeth in both views and in the exported image.
- **Easier editing.** Tooth silhouettes sit above their numbers. Larger shade
  samples and a neutral background make colours easier to compare. On phones,
  the controls leave more room for the smile.

Existing `.smiledesign` files keep their saved outlines.
[Read the release notes](https://github.com/Medyre/open-smile-design/releases/tag/v0.1.0).

## What it is

- **For study.** For dental students and dentists who study smile aesthetics.
  It is not a medical device, makes no diagnosis and is not for planning or
  carrying out treatment. The picture is an illustration, not a prediction of
  any result.
- **Nothing leaves the computer.** Everything runs in the browser. The page
  loads only its own files: no account, no server, no analytics.
- **The work is one file.** Nothing is kept in the browser. A project is saved
  on the computer as a `.smiledesign` file and opened again from it.

## How it goes

Press **New project** and choose the retracted photograph, and a smiling
portrait of the same person if there is one. Confirm the teeth to design (the
upper front six by default; lower teeth too, if wanted), and a first design
appears. Shape a tooth by pulling its outline on the photograph; Face, Lips,
Teeth, Gingiva and Colour hold the rest. **Export** saves a before-and-after
picture or a presentation page.

## Run it locally

```sh
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm test` runs the unit tests. `pnpm e2e` builds the page and runs the
browser tests on synthetic photographs; set up their browser once with
`pnpm exec playwright install chromium`.

Where things are: [`ARCHITECTURE.md`](ARCHITECTURE.md) is the map of the code,
[`DESIGN.md`](DESIGN.md) describes the screen, [`ACCEPTANCE.md`](ACCEPTANCE.md)
says what must hold, and [`AGENTS.md`](AGENTS.md) has the rules for anyone who
changes the code. Intraoral scans, wax-ups and STL export are unfinished and
stay hidden unless the page is opened with `?scans`.

## Licence

Copyright © 2026 the Open Smile Design authors.

Open Smile Design is free software under the GNU Affero General Public
License, version 3 ([`LICENSE`](LICENSE)). Anyone may use, study, change and
share it; whoever passes a changed version on, or lets others use it over a
network, gives them its source under the same licence.

The licence does not give the names "Open Smile Design" and "Medyre": a
changed copy passed on to others carries another name.

Third-party code, models, fonts and data keep their own licences; the crown
sets, for one, are under CC BY 4.0. They are listed in
[`THIRD_PARTY.md`](THIRD_PARTY.md) and credited on the page's
[Licences](https://medyre.com/smile-design/licences.html) page. Test
photographs and their sources are in
[`fixtures/SOURCES.md`](fixtures/SOURCES.md).

## Contributing

Changes are welcome. By sending a change, its author agrees that it is
published under the project's licence and lets the project's owner use it in
other versions of the project as well.

## Contact

Questions, reports of a fault and anything about security:
[contact@medyre.com](mailto:contact@medyre.com).
