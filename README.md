# Open Smile Design

A free page for learning and research on the aesthetics of teeth and the
smile. A retracted frontal photograph of the teeth goes in — and, if wanted, a
smiling portrait of the same person — and a designed smile is drawn over it,
before and after. Change the proportions, the form, the gum line and the
colour, and watch what each change does to the smile.

It is meant for dental students and dentists who study smile aesthetics. It is
a visualisation for study and discussion: it is not a medical device, it makes
no diagnosis and it is not for planning or carrying out treatment. The picture
it draws is an illustration, not a prediction of any result.

Everything runs in the browser. Photographs are read on the computer and are
sent nowhere: the page loads nothing but its own files, and has no account, no
server and no analytics. Nothing is kept in the browser either — the work is
saved as one file on the computer (`.smiledesign`, ⌘S) and opened again from
that file.

How it goes: **New project**, press the photo slot and choose the retracted photograph (and the
portrait, if there is one: the page tells the two apart and matches them on
tooth contacts, or asks for the contacts by hand), confirm the teeth to design
(the front six by default), and a first design appears. Shape a tooth by
pulling its outline on the photograph; the stages on the right — Face, Lips,
Teeth, Gingiva, Colour — hold the rest. **Export** saves a before-and-after
picture or a presentation page on the computer.

Run it locally:

```sh
pnpm install --frozen-lockfile
pnpm dev
```

`pnpm test` runs the unit tests. `pnpm e2e` builds the page and runs the
browser tests on synthetic photographs (set up their browser once with
`pnpm exec playwright install chromium`).

Intraoral scans, wax-ups and STL export are an unfinished part of the code and
stay hidden unless the page is opened with `?scans`.

## Licence

Copyright © 2026 the Open Smile Design authors.

Open Smile Design is free software under the GNU Affero General Public
License, version 3 (`LICENSE`). Anyone may use, study, change and share it;
whoever passes a changed version on, or lets others use it over a network,
gives them its source under the same licence.

The licence does not give the names "Open Smile Design" and "Medyre": a
changed copy passed on to others carries another name.

Third-party code, models, fonts and data keep their own licences — the crown
sets, for one, are under CC BY 4.0. They are listed in `THIRD_PARTY.md` and credited on
the page's Licences page (`licences.html`); test photographs and their sources
are in `fixtures/SOURCES.md`.

## Contributing

Changes are welcome. By sending a change, its author agrees that it is
published under the project's licence and lets the project's owner use it in
other versions of the project as well.

## Contact

Questions, reports of a fault and anything about security: contact@medyre.com.
