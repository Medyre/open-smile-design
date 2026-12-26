# Design of the screen

Who uses it: a dental student, or a dentist studying smile aesthetics, at a
laptop, alone, without a manual. The job: a retracted photo (and sometimes a
smiling portrait) goes in, a designed smile appears over it, and changing the
proportions, form, gum line and colour shows what each does to the smile,
before and after.

## The idea

The home screen, project files and editor share a deep burgundy and plum
frame. The home screen is the title and the two ways in, with the haze of the
site's first screen at the top and the foot of the room; the same haze lies
behind the project files. Everything is calm: one typeface, filled
surfaces without drawn outlines, no line between the bar and the room. In the editor the
portrait is the brightest surface. Pale guides with a dark casing stay
readable on skin and enamel.

## Rules

1. **Only the work is on screen.** One scene. Objects on the left, tools on
   the right, what is shown at the bottom, a thin bar on top. Panels lie over
   the scene; the shape is the same at any window size (`--sd-*` layout
   tokens, no breakpoints that rearrange the rails on a laptop).
2. **Almost no text.** No eyebrow labels above anything. No all-caps labels.
   No headings inside panels that repeat what an icon already says. No status
   lines, counters or sentences about what was done. A tool on the right is an
   icon; its name is in the tooltip. A switch at the bottom is an icon with one
   word. If a word can go, it goes. What a button or a switch does is said once,
   on hover, in its tooltip: one short sentence, which is also its accessible
   description.
3. **Colour and state.** The surrounding frame can grade from burgundy
   (`#2f1025`) to plum-black (`#100917`). Teal (`#79b9c2`) and dusty rose
   (`#c774a4`) can trace the edge of a primary action or an active control.
   Selection has a solid edge or an inset mark, keyboard focus has its own
   visible outline, and an error appears in burnt vermilion with a message.
   Keep tint, chromatic offsets and decorative motion outside the image,
   including in the comparison and export. The one light laid on the picture
   is the change light (see "The change light"), and it is never exported.
4. **Typography.** One typeface, Onest, the same as the site the tool stands on. Use sentence case and tabular figures for any
   number that changes. Sizes from the scale in `src/ui/tokens.css`.
5. **Settings are a temporary window in the centre.** A tool that works in the
   scene closes the window and puts a Done / Cancel strip at the bottom of the
   scene; Escape cancels.
6. **The program proposes, the hand corrects.** After a photo is dropped the
   lines and teeth appear without a press, and the teeth to design of a
   project's new design are asked first, on a page of their own
   (`TeethToDesignPage.tsx`): the room, title and
   step forward of the project files, and the chart large — both arches seen
   from the front in occlusion, drawn as outlines from the default crown set
   (`scripts/build-treatment-chart.mjs`), the numbers of each arch in one row;
   a chosen tooth is filled from neck to edge, rose above and periwinkle below
   (the colours of the two photographs on the files). Nothing of the editor
   shows behind the page — a photograph coming up under the chart looked
   home-made (7 December 2026); when the page leaves, the photograph is
   there, placed. Chosen again inside the Teeth stage the chart is a window
   beside the teeth, filled burgundy above and plum below; so it is, in the
   centre, after a photograph chosen inside the editor with no project. A new design is
   the front six, 13–23 (as most smile design
   programs do, the design ends at the canines); the person's own premolars
   and molars stay on the picture untouched — nothing drawn, filled, lit or
   shaded over them — until they are marked in the chart. A saved
   design opens with its own teeth. Handles are neutral and turn accent
   under the pointer. A length is shown next to what is being dragged, while
   it is dragged, and not otherwise: in mm once the photograph is measured
   (the real width of 11, Teeth › Arrange), and until then said to be
   approximate («≈ 0.8 mm»), its scale being a central of average width.
7. **A wait names the step.** A small card carries the current action: in the
   middle of the scene, at the foot of the project files (clear of the
   photographs). Its mark is three rows that keep slipping, and a scan line
   passes through the card for as long as the work lasts. With reduced motion
   the same label and the still mark carry the full message. Nothing moves to
   make room for the card, and a wait that is over at once is not shown.
8. **Artwork belongs in empty space.** The home screen has no drawing but
   the haze: no marks, no figures, no object beside the title. In an empty editor the module's own smile
   curve and front teeth, parted into the two traces, accompany a single line
   of words. A loaded scene gives that space back to the photograph.
9. **One shape at any window.** The whole screen grows with the window's
   width: drawn for 1280 px, 1.5 times larger from 1920 px (a 13-inch laptop
   at its native width, where the unscaled rails were too small). Sizes in CSS are `rem`, never `px` (hairlines excepted); the scene
   draws its handles and lines in the same unit. Works down to a phone held
   upright; visible keyboard focus; `prefers-reduced-motion` respected; every
   icon button has an accessible name.
10. **Icons**: the signs of the face and the teeth are drawn in `src/ui/icons.tsx` on a 24-unit grid
    with one stroke; utility actions (save, undo, arrows, export) use
    regular-weight Phosphor. Each thing has its own sign and no sign serves two
    things: a face with its eyes and lines, the molar for a tooth, a row of
    front teeth with the chosen ones filled for the teeth to design, the arch
    seen from the bite for a scan, sliders for parameters, a rule for
    measurements. A filled part means chosen or built.

11. **The teeth are worked on close.** Once the teeth to design are chosen the
    picture glides to the mouth and stays there. The photo's thumbnail on the
    left shows the whole face and marks the part on screen; a press on it goes
    to the face and back (and brings the portrait forward when a stage has
    given the room to the retracted photograph). The References tool (the facial references are
    points and lines alike, so it is not called Lines) works on the whole face
    and puts the framing back when it is left. A hand on the picture is not overruled.
12. **A window that changes the teeth stands beside them.** Design parameters,
    the measurements, the crown library, the tooth window and the chart of
    teeth chosen again within Teeth (Select) stand on the right, over the
    scene (their width is `--sd-stage-window`); the picture is fitted as large as
    the pane allows and placed so that the designed row, with a small margin,
    stands clear of their place (the cheek beside it may lie under a window):
    moved left only as far as the photograph's edge allows, made smaller only
    as far as the row needs. The camera the person set stays through windows,
    stages, Before / Compare / After and the swap of a pair (a moving picture is felt as jerking). Where the Tooth
    window would cover the chosen tooth, the picture shifts far enough to
    show it at the same zoom. On a phone with Whole photo on, the whole
    image fits above the window. Closing puts the camera back at the same
    place and zoom unless the person moved it while the window was open.
    The chart that follows
    new photographs is no window but a page over the editor (rule 6): the
    design does not exist yet; Enter or Done finishes it, Escape leaves the
    teeth proposed.
13. **Three things at the bottom.** What is shown is one choice: Before,
    Compare, After. What is drawn over it are three switches: References (the
    facial references), Outline (the contour lines of the designed teeth) and
    Measures (the design's proportions on the photo, see "Measures");
    off, the picture is left alone. View opens Black and white and Mirror
    photo beside the scene. A switch shows or hides one thing, the same in both
    photographs and in every stage, and is lit exactly when that thing is on
    the picture. Where a stage holds the picture (References while the lines
    are edited, everything while a colour is picked from the photo) the switch
    shows what is there and cannot be pressed. The facial references are drawn
    on the portrait only: with the retracted photograph alone on screen,
    References is off and cannot be pressed. The teeth as they were are
    Before and Compare, not a line over the design: Before is the photographs
    as they were taken, without the outlines or a handle, and Outline is off
    there and cannot be pressed; so is Measures. Compare is a picture to look
    at: a chosen tooth keeps its window, but neither its points nor the gum's
    stand over the comparison, and nothing is taken by hand on it but the
    divider (7 December 2026: points left on the picture spoiled it).
14. **Export is one word in the top bar.** Its window lists the ways out, each
    one press that gives the file: the before-and-after image (for a pair the
    retracted photograph's before and after stand under the face's, at the
    same width; Before and After are named over their columns), the presentation (one HTML
    file named after the project, which prints itself; for a pair it shows
    the face or the teeth, the retracted photograph, in the same views),
    the video where there is a face to move (not on a retracted photograph
    alone, and only where the browser records one): Video makes the before and
    after of the portrait and gives the file; Video from a clip asks for a
    frontal clip of the same smile and gives the file; and the STL and the
    project bundle (ZIP) with the scans. Nothing is typed before a file goes,
    and the wait card names what is being made. The disk beside it carries a dot while the work holds
    changes its file does not. The rail on the right holds only the stages.
15. **Lines on the photo are thin and single.** A pale stroke about one pixel
    wide with a faint dark edge, the comparison divider included; the edge
    keeps the line readable and must never read as a second line.
17. **The work goes by stages.** The right rail is five stages in the order a
    smile is analysed (Calamita, Lasserre: face, smile, crown, gingiva): Face
    (the facial references), Lips (the lip contour), Teeth, Gingiva, Colour. A
    stage opens its window beside the photo and puts its own handles on it.
    Face and Lips are short corrections on the portrait: Done ends them,
    Cancel or Escape take them back. Teeth, Gingiva and Colour are windows and
    nothing to finish: an edit is made at once, ⌘Z takes it back step by step,
    and no press loses more than the last step; another stage's sign goes
    straight there, its own sign or Escape puts the window away. The teeth
    are worked on the photograph whatever is open: a press on a tooth or a
    pull on any designed tooth's outline chooses it and shapes it, no stage
    needed. A pull on the outline reshapes a short stretch round the point
    taken, on every designed tooth, the canine and the side teeth included:
    the lit stretch (about a fifth of the tooth) moves most and the line eases
    out beyond it, reaching about a third of a side each way and further for a
    larger pull, so that no pull up to a third of the tooth's width leaves a
    corner or dent sharper than the tooth's own. A pull goes in no further than four tenths of the tooth and out no
    further than half of it; the part of a move that would cross the outline over itself or bend a corner into a
    spike is refused, and what was lit for a drag goes with it on release. Only the middle of the
    incisal edge, and of the neck under the zenith, lengthen or shorten the
    tooth (the whole edge or neck is lit); beside a side nothing whole-tooth is
    taken. While Face is open only the
    references take the hand (the midline and the lines across), in Lips only
    the lip contour. While Gingiva is open the zenith of every designed tooth
    stands on the photo as a large handle that lights its tooth: it moves that
    tooth's margin only, where the hand takes it — up and down by the distance
    dragged, and sideways along the crown's contacts, within the middle half
    of the crown. Pressing a zenith chooses it (Restore photo margin then
    puts it back). A press beside it leaves the selection and the design alone. A gum pattern is laid by its own press,
    one step of ⌘Z.
    Teeth holds five parts of one window with one place and width: Select
    (the teeth to design), Library, Arrange (with what is measured on the
    photo, under the sliders that move it), Form,
    Tooth (the chosen one). Under
    the parts stand the teeth of the design, to choose one without hunting for
    it on the photo; the left rail keeps only the photograph. A tooth is also
    chosen by a press on it, and a tooth chosen either way opens Tooth; put
    away, the window goes back to the part it came from. Tooth is never dim:
    pressed with no tooth chosen, it chooses 11. In the 3D scan view (behind `?scans`) the teeth
    and their two windows keep their old places on the rails.
    With a matched retracted photograph a stage works on one of the two
    photographs: Face and Lips on the portrait, Teeth, Gingiva and Colour on
    the retracted one. That photograph takes the room; the other stands as a
    thumbnail in the corner of the scene, and a press on it swaps them. What
    the hand swapped stays swapped while the stage is open; another stage
    starts from its own photograph. Without a stage the teeth are still the
    work: the retracted photograph keeps the room as in Teeth (a swap made
    there carries into Teeth and back), and the two stand side by side only
    under the chart that follows new photographs. While the references or the lips are edited the portrait is shown,
    without a thumbnail: their handles are on it alone.
16. **Photographs only.** A project is designed from a retracted frontal
    photograph, alone or with a smiling portrait; a portrait alone is not
    designed (Design smile waits for a retracted photograph: the teeth are
    read and drawn on it). The retracted photograph
    alone is a whole design (dentists have many
    intraoral photographs and few portraits): it has the screen to itself, the
    stages are Teeth, Gingiva and Colour, and nothing is matched. A portrait
    adds the face: the references, the lips, the smile in the face; with both,
    the two are matched first. Scans are behind `?scans` (`src/app/features.ts`).
    Where the program reads no teeth on a retracted photograph alone, nothing
    is asked and nothing refused: a standard row
    stands at the best estimate it has — the front teeth that were read, the
    gum over the middle, else how such a photograph frames the teeth — and the
    person moves it. **Place the row** in Teeth › Arrange lays it by hand on
    any retracted photograph, from three places as a dentist would mark them:
    the contact of the central incisors at their edge, then the tip of each
    canine (either first; the side tells them apart). The whole source photo
    shows the landmarks. A small drawing of the six front teeth lights the
    place asked for and Undo point removes the last mark. The row is laid
    on those places, its necks go onto the gum read under it, and After shows
    the result. One step of ⌘Z undoes the placement. Cancel or Escape restore
    the previous display and camera.

## The haze

The home screen, the project files and the page that asks the teeth to design stand in the site's haze
(`silk.ts`, `SilkHaze.tsx`): the same field of paint as the site's first screen, in a colder light, masked to
the top and the foot of the room so that the bar and the footer need no line. It draws about a million pixels
thirty times a second, stops off screen, and is one still frame with `prefers-reduced-motion`. Behind the
files it lies under the scrolling section, so it stays in place.

The editor stands in the same room and the same haze, held still and dim behind the work (`SilkHaze still`):
nothing moves beside a photograph, and nothing is drawn while it is edited. What lies on the room's ground
there — the stages' rail, the bar of what is shown — is a veil of light with round ends, not a box; the way
back and the project's name read as on the pages before; Export, the way out, is the pale pill at the end of
the top bar, and the picture shown (Before, Compare, After) is the one pale word of the bottom bar. Until
7 December 2026 the editor had a greyer ground of its own and boxed panels, and read as another program after
the first screens.

It is one canvas handed from screen to screen, and it is drawn off the page's thread (`silk.worker.ts`; on the
page where the browser cannot). Each screen starting its own haze brought it in a second late on the next
page, and drawn on the page it stood still while a design opened — three and a half seconds of the page's
thread at once (7 December 2026).

Until 7 December 2026 the home screen carried an arch of crowns drawn as a faulty hologram, and its split
edges, raster and slips ran over the other screens. Beside the site they read as noise and were taken out;
`signalStyle.css` keeps only the small card of a wait.

## Project files and the editor

**New project** opens the empty project and nothing else: no chooser opens by
itself ("the folder opens by itself, that must not
be"); a press on a photo slot opens it. Photographs dropped anywhere on the
home screen start a project with them. The program tells a portrait from a
retracted photograph itself (a face is found in it or not,
`project/photoRole.ts`), wherever a photograph was given. Photographs given
to a slot stay on the project files, and **Design smile** goes on; dropped on
the home screen, one photograph or a portrait with one retracted photograph
goes on by itself, to the chart of teeth or to the matching first.

Project files stand in the same burgundy-to-plum room as the home screen,
without cards. The project name and **Design smile** share one row; **Save to
file** joins them once there is a photograph to keep. A photo slot is a
viewfinder: four short corners, the role's symbol while it is empty, the photo
itself at its own sharpness once it is there. The whole slot takes a dropped
file and opens the chooser on a press, and the whole screen takes dropped
photographs too; a photograph goes to the slot it belongs to, not to the one
it was dropped on, and the menu of its file moves it to the other slot where
the program was wrong. The retracted slot comes first. The empty face slot
says that it is optional with a retracted photograph.
A picture given as the face photo in which neither a face is found nor teeth
are read is shown in both slots, in a window, and the slot pressed takes it.
An empty slot says in words which photograph it takes and what it should show, each slot in its own colour
(rose for the retracted photograph, a cold blue for the face); under a filled one are its name, in that colour,
and its files. There is no guide to photographing on this screen (taken out 7 December 2026). A saved file opens on the design that was
saved in it. The optional scans are narrow rows beside the photos, one per
anatomy, and each whole row takes a file.

In the editor, keep the tools close to the frame. An active tool has a short
edge mark, and a before/after divider has a neutral line and a distinct grip.
A temporary settings window uses a dark translucent surface, a hairline and an
opaque fallback. Pair each parameter with its value; how the program got a
value is not written beside it (see "What a window holds"). Use tabular
figures so values hold their position during adjustment.

## Matching records

Beside a portrait, a retracted photo is of use only once it is matched to it.
**Design smile** with an unmatched pair matches it first. Where the program
stands by its own match (its verdict, `suggestUpperPhotoPairs`: pair 01 of the
open set, not 05, 08, 09), the match is saved and the design opens, past the
matching screen, under the wait card. Otherwise
the matching opens with the two photographs, the places asked for by hand and
**Continue**; beside it **Retracted photo alone** designs on the retracted
photograph by itself and keeps the portrait in the project for later. A valid
photograph never ends in a sentence that the program failed: no "No match
found", only the way on and the hand's way beside it. A matched pair opens the
design at once; **Align** over the photographs goes back to the matching,
to check or correct the points.

The program offers five pairs on places that have names and can be checked
by eye: the contacts 11/21, 11/12, 21/22, 12/13 and 22/23 at the incisal edge.
By hand the same places are asked for one after another: a drawing of the six
front teeth beside the heading lights the place and names it, and a press on
another place of the drawing asks for that one. Either photograph may be
marked first; the other takes a teal edge. A loupe with a crosshair follows
the pointer while a point is placed or dragged. From three pairs on, one press
marks both points: the program puts the match on the other photograph for the
hand to correct. A point the others contradict turns red on both photographs.
Points carry no numbers, and the fit is not reported in pixels.

A photo that is being marked is handled like a map: two fingers, the wheel or a
pinch bring it nearer at the pointer, a held button moves it, and only a press
that does not move marks a point. A set of points the program offers is shown
near at once. A point is moved by dragging it and by the
arrow keys once chosen; the chosen point is drawn in a colour neither enamel
nor gum has, in both panes. A press on an empty place puts the chosen point
away and never moves it. Every change of the points goes back with ⌘Z / Ctrl+Z
and forward again; Escape drops a point that waits for its match; Delete
removes the chosen pair.

Beside **Overlay**, under the photographs, a slider with its value in per cent
and no word fades the laid-over retracted photo from none of it to all of it, to judge the match by
eye (the same slider fades it in the combined view). It is a way of looking:
it holds while the matching is open, is no step of ⌘Z and no change to save.

## The neck and the gum

A crown keeps the form of a tooth; what a photograph measures says where it
stands, never what its outline is. On the retracted photograph the gingival
margin is read across the whole upper row (`face/gumLine.ts`), and a line read
from a photograph is rough where the gum is wet or pale. So a crown's neck is
never that line: it is one smooth arch of a tooth's own kind
(`scene/seatNecks.ts`), leaving each contact along the crown's side and
rounding over the zenith. The top of the neck stands on the gum's zenith;
where the line over the crown is one clean arch its shoulders are as full as
the gum's, where it is rough they have a tooth's own fullness.

The teeth and the gum are separate layers ("the
photo with its references in one layer, the teeth in another, the gum's
adaptation in another"). A crown stands exactly where the hand put it: moving,
widening, lengthening, turning or reshaping a tooth never stretches it to the
gum. With the gum layer on (the default), a neck that reaches above the
photograph's gum goes under it, and the gum comes down to a neck moved below
it: the photograph's own gum, woven down from a strip above its wet margin,
never a flat colour, at the level of the photograph's gum it continues (a strip
in the shadow at the top of the photograph is not a dark band) and opaque over
what of the old tooth it covers. A crown whose gum was planned in the Gingiva stage (a
pattern, the zeniths moved, a zenith dragged: `gum.planned` in its form record)
keeps the planned neck, shown whole. **Necks: As in the photo** puts the crowns back on the
photograph's gum.

**Layers** at the bottom switches each layer off on its own: the photograph
(with its references; the crowns then stand on the scene's ground), the teeth
(with their outlines), the gum's fit (Gum fit: off, the crowns as designed over
the photograph, its gum untouched). The Gingiva stage always shows the gum layer.
Exports carry the layers shown.

While edits follow one another (buttons pressed in a row, a slider held) the
last whole picture stays, its changed crowns carried into their new places,
until the new picture is painted when the edits rest: a crown is never drawn
flat or white in between.

What of the old teeth would still show round the new crowns is covered by the
design itself, never by pixels taken from the mouth's background: the crowns are laid
over the old teeth, the designed gum covers what a gingival correction covers,
and what still shows is the person's own old tooth, as the photograph has it.
The designed gum is the photograph's own gum woven down, and only what is no
gum is covered: between two crowns a papilla fills the gingival embrasure down
to their contact, narrowing as it goes (between two a hand moved apart, to a
rounded tip); over every neck and papilla it reaches about a millimetre over the
gum line read, where only the old enamel and the dark between old teeth are
covered, so no old neck stands over a new crown as a pale arc. Under a contact,
in the mouth of the incisal embrasure, and in a space a hand opened between two
crowns, the old enamel is the embrasure's shade: its own pixels darkened to the
mouth's dark, above the old upper edge only (the lower teeth stay).

## The first row on a retracted photograph alone

A design is what the teeth should be, not a tracing of what they are. With no
portrait the first proposal is an ideal row (`scene/generalRow.ts`): the
library's crowns in the proportions of a proposed row, standing on a few
places of the reading, each taken from several teeth — the contact of the
centrals and the lower of their two edges, the row's direction and size from
both sides' seams and canine tips, the centrals' length from the gum over
them. It is not fitted to each tooth's width, tilt or edge; a lateral is
made longer only where its own edge would still show, and never nearer the
centrals' edge than its own step (about 0.7 mm): a lateral as long as a central
reads as a fourth central, and the person's own edge showing under it is their
own tooth. Where the reading
numbers no teeth, the same row stands at the best estimate (Rule 16). The necks
then go to the gum they stand over, but no zenith above the row's line: a
lateral's at least about 0.6 mm below the centrals', a canine's on one line with
the centrals' (no more than about 0.25 mm above them), a premolar's or molar's
below its canine's (taken no higher than the centrals') by a standard row's step
less about 0.6 mm. Where the gum has receded the neck does not follow it up;
the designed gum comes down to it, as to a neck moved down by hand. A tooth whose place a close-up does not
show is not drawn on it, and one the photograph's edge cuts ends at the edge.
With a portrait the row is still fitted tooth by tooth. The hand has every
freedom afterwards.

The canine is the row's canine, the same way on every photograph ("simply put normal aesthetic canines, in proportion to the
central incisors"): the library's canine of the chosen set, a whole clean
tooth with its cusp, standing where the arch goes on from the lateral, in
contact with it, upright, its neck on the gum as the others'. It is drawn
nearly frontal (turned at most 14°: at the arch's own turn its silhouette was
a slanted almond with the cusp at its mesial side) and fills its place's width.
Its size is the row's proportion to the centrals where the person's own canine
is smaller or not read; where the own canine is wider, longer or its neck
higher, the new one covers it — its distal side out past the old one's, its
cusp down to the old cusp, its neck up to the old neck (but not above the
row's line of zeniths: over a receded gum the designed gum covers the old neck),
each within a measure,
and a canine whose own was not read takes its twin's cover — because an old
tooth showing round a new one reads as a double image. Only the own canine's extent is read for this
(`OWN_CANINE_EXTENT`); a canine that covers its own may be longer than the
longest real canine.
It is about as long as a central (at least 0.88 of the centrals' length by their
width, its cusp never below their edge) and never longer than the longest real
canine (width to length 0.42). Its colour is the central's shade with the
lateral's lightness step and a canine's extra chroma. Nothing is carried from
the old canine's picture; only where it stands bounds the new one
(`scene/ownCanine.ts`, `face/canineForm.ts`). Where
the old canine's wider neck stands between the new one's rounded distal
shoulder and the gum, the designed gum comes down there as a small soft
triangle; the canine's labial ridge, its two slopes and its cusp's edge are
shaded as an incisor's line angles are. A hand's pull above the contacts
stays on the photograph: the neck is seated on the tooth without its pull and
the pull is laid on again. A
canine saved as the person's own outline in a project made before is drawn
the same way, as a body inside the saved outline, without its picture.

A side tooth is drawn as what it is ("real
bodies, not a silhouette stretched into a flat place"): the canine and every
upper tooth behind it is its own whole crown, with its cusps, proximal walls
and cemento-enamel junction, rigid, at the camera's scale where the arch
stands it — turned as the arch turns it, smaller as it is further, upright
(the person's own canines on 63 sides lean one degree). A premolar's mesial
part goes on behind the nearer tooth, which covers it; what is seen of it
holds its cusp. A canine fills its place up to the lateral. What the
photograph sees of a side tooth is its buccal half: the palatal cusp behind
the buccal one is not drawn beside it. Its neck goes under the gum; where the
gum stands higher than the crown's own junction, the neck goes on up as a
root does and the cusps keep their form. Premolars and molars, when marked,
stand as a standard arch: the arch form seen by
the camera the front teeth give, not fitted to the person's own side teeth;
their cusps rise along the smile's arc behind the canine and none ends below
the canine's tip. A premolar or a molar keeps its own proportion (stretched to
its place's length it read as a narrow pill; its neck goes on up to the gum
instead), and is darker towards the corridor by the corridor's light (no deeper
than six tenths of the lit front), never grey or blue; a chromatic crown's hue
there turns up to 12° towards orange and no further than 60°, as the person's
own teeth in a cheek's shade stand (darkened alone, its yellow read olive; a
pale crown keeps its hue), and it takes no light
carried from the old teeth. Where the person's own cusp of it, or the side's
occlusal line, is read lower than the arch puts it, it goes down to cover it. The hand moves it, scales it (its width), lengthens it,
tilts it, turns it about its long axis and inclines it, and these really turn
the body; a body has no points of form to bend. Its outline is its
silhouette where it is seen. The two
centrals are a pair: where the gum over one stands lower, both necks stand on
the higher gum, and the shorter tooth is shown lengthened. Between the
centrals a margin hangs down as a papilla; where the line read has none
there, it was not the margin (a gum blanched white, a wet highlight, a worn
crown), and the centrals' margin is taken at the laterals' level
(`face/gumLine.ts`).

## The lower teeth

A lower tooth chosen in the chart is a designed crown like an upper one: the
same library crown under the same skeleton, standing on its neck, painted by
the same renderer in the same shade and the photograph's light, taken by the
same handles and moved by the same windows. Upper and lower teeth stand in one
design. The first lower row is an even one on what the photograph shows of the
lower arch (`face/lowerRow.ts`, `scene/lowerRow.ts`): the lower gum line under
the necks, the contacts between the lower teeth, their free edge where the
mouth is open; the lower centrals meet at the contact nearest the upper
midline. Where the lower row is not read, it stands under the upper row at the
best estimate: nothing is asked and nothing is pressed (Rule 16). In a closed
bite the upper teeth stand in front: a lower crown is cut along the upper
teeth's edge as read, and is drawn before the upper crowns. With a portrait
the lower teeth come once the lower jaw is matched (Match lower teeth), as the
upper ones come with the photographs' match.

The first lower row covers the person's own lower teeth as the upper one covers
theirs: neighbouring crowns lap into a contact, the two centrals stand on the
lower of the two gums read under them, and a tooth longer than a lower central
can be (an extruded one, a deep recession) gets a crown that ends at its old
edge. What still shows round the crowns is covered by the upper row's own
pass turned upside down (`coverOwnLowerTeeth`): the papilla between two
crowns up to their contact, the photograph's gum continued to a neck that
stands off it, the shade of the embrasure over a contact, each from the
photograph's own pixels and rolled back where it does not come out clean.
A lower tooth's outline, like its crown, is drawn where it is seen: not behind
the upper teeth of a closed mouth.

Beyond that the lower gum is not adapted to a design: no neck drawn again on
the gum line, no Gingiva pattern or zenith handle for the lower row (Photo
line and the patterns leave lower necks as they are), and with the gum's layer
off nothing is laid on the lower gum either. A root bared further than a
crown's reach, and the person's own teeth beside the last designed crown,
stay as the photograph has them.

In a design of lower teeth alone Teeth › Arrange is about the lower front row:
the three proportions are its own (43 : 42 : 41), shown without the upper row's
drawings and reported bands, and Row size, Midline, Incisal level and Cant move
it. With both rows designed the proportions are the upper row's, Row size is
both rows', and Midline, Incisal level and Cant move both together. The
photograph's light is read under the person's own upper front teeth either
way, so lower crowns are the colour upper ones would be.

## The chosen tooth

In the Teeth stage a tooth's form is changed as a curve is in a drawing
program ("pull by the outline, or by points"). The
chosen tooth shows seven points on its outline — the two line angles, the two
contacts, the two incisal corners, the middle of the edge — and the ring of its
tilt below the edge. A canine or side tooth shows a length grip on its cusp.
A point, or the outline taken anywhere between points,
goes where the hand goes; the outline on either side follows smoothly over
about a side of the tooth and the rest stays (`pullAtBox`), on the twin
mirrored. While the hand is on the outline the whole outline is lit, thin, with
a dot where it is taken; nothing is drawn apart to be taken. Inside, the tooth
moves from its first drag (with ⌘ it turns). A dashed outline shows which
other teeth will follow. A chosen tooth has a Single / Pair choice when both
can be edited: over the scene's corner while no window is open, and as the
first field of the Tooth window while that is open — nothing comes up beside
a window (7 December 2026: a switch appearing next to the window read as a
stray). It is the one place that says whether the twin follows. Alt edits a single tooth for a
gesture. The neck stands on the
gum, which the Gingiva stage changes. Its size and shape are the hand's, on the
photo; its window (Teeth › Tooth) holds its Tilt (a number in degrees, to
make 11 and 21 match). Detailed settings holds its lock, Turn about long axis
and Labial inclination, in degrees to either side of where the arch puts the
crown, and Back to proposal (its form as proposed where it stands: nothing
pulled, no turn or inclination by hand). The turn and the inclination change
the form inside the tooth's place and the way its surface takes the light;
the place itself is moved by the bars. Each slider's notch stands where the
program last proposed the tooth (the latest step no hand had changed it in);
the turn and the inclination at zero.

Several teeth are chosen together by a frame: in the Teeth stage a drag that
does not start on a tooth or a handle draws it, and the designed teeth whose
middle it holds are chosen; Shift and a press on a tooth adds it or takes it
away, a press on the photograph chooses nothing. About teeth chosen together
stands a frame squared to the midline (`groupScale.ts`): a corner scales them
— their sizes and the spaces between them — keeping proportions; the middle of
a side scales across the row or along the teeth. The opposite side stays;
across the row, with both centrals chosen, the midline between them stays.
The photograph moves with two fingers on a trackpad or with the mouse wheel
held down, as in the 3D view; on a touch screen and in the other stages a drag
moves it too.
It stays in the scene: a photograph that fits stays whole in view, a larger one
brings its edge into the scene by as much as it is larger and no farther than
the middle (a scroll with momentum sent it almost out of the window, 8
December 2026).

## Less on the screen

Less on the screen. A photo slot is a frame
and the sign of what belongs in it: no plus, no dotted oval. The files screen
stands in the window without scrolling. Two photographs side by side carry no
captions and no switch above them: a quiet corner of each opens it alone and
brings the pair back. In a stage the photograph it works on has the room and
the other is a thumbnail without a caption (rule 17). A sign is the plainest picture of its thing: a smiley
for the face, a papilla for the gingiva.

## What a window holds

A window holds what the person decides there, and no account of how the
program got its values. The words «found», «proposed», «by hand» are not
shown, nor a status nobody can change. A value that another part already
shows is not repeated (the chosen library in Form, the chosen shade as a row,
the black-and-white check in Colour, the image export in the presentation
window). The credits a licence asks for (crown forms, face model, type) are
not on the working screens: they stand on the page's own **Licences** page,
one press from the foot of the home screen.

A stage's window is 18 rem wide (`--sd-stage-window-width` in `tokens.css`;
the scene leaves the photograph `--sd-stage-window-room` clear of it), so the
picture stays large while a window is open. Every window is made of the same
few controls (`src/ui/controls.tsx`): a
**slider** with its name and value on one line and its track on its own line
the window's full width (about 300 px at 1920 px: a hand lands on a step), in
mm, % or ° (never pixels; a millimetre only once the photograph is measured
by the real width of 11 — before that a distance is told in per cent of a
central's width, since a millimetre made from an assumed scale measures
nothing), with a notch where the program's proposal stands once the
value has left it (a press on it, or a double press on the track, goes back;
at the proposal there is no notch, which would read as a pin under the knob)
and, for a value that goes to
both sides, a small drawn sign at each end instead of «(right +)» — a sign is
a stepper: a press moves the value one fine step that way, held it repeats,
one step of ⌘Z when let go; pressing
the value lets it be typed. A small choice of forms is **drawn**: each option
is the little picture of what it makes, its name in the tooltip (a gum line's
scallops, the widths of a half row). A thing done on the photograph is an
**action**: a full-width button with its sign. What a learner seldom needs is
under **Detailed settings**, one disclosure at the foot, closed when the
window opens. A drag on a slider shows its effect as it goes and is one step
of ⌘Z when let go. Every control kept changes the picture on a real
photograph, and none answers with a refusal or by doing nothing: a control
either works or is not there. A window that can be used shows the same
controls on a retracted photograph alone as on a pair, and they do the same:
the proportions of the row (its widths along the row, lateral / central,
canine / lateral, the centrals' width / length) are laid on the row as it
stands (`layRow`, `setCentralRatio`), which keeps its place, its level and
its contacts; a new proposal from the guides is its own step. Place the row is
one action: three presses on a retracted photograph, one press (where 11 and
21 should meet at the edge) on a portrait alone, where only the guides can lay
the row (the editor without a project). A midline with nothing to choose is
not offered.

- **Face**: which line is the horizon and which the midline, each chosen on
  small drawn faces (the eyes' line, the mouth corners', the line between
  them, the photograph's own level; the facial midline or the seam of 11 / 21).
  The references themselves are on the photo. Under the choices stand the
  face's measures: the tilt of the eyes' line, its angle to the lips' line, and
  how far the centrals' contact stands from the facial midline (in mm once the
  photograph is measured, else in per cent of a central's width).
- **Teeth › Arrange**: in the order a design is formed:
  first where the row stands — Place the row (on the photo), Real width of 11,
  then Midline (left / right), Incisal level (up / down), Cant (°) — then the
  row's size (Row size, in per cent of the size the guides propose: the
  centrals and every lateral and canine with them, in the proportions they
  have, from the centrals' contact; a later proposal from the guides keeps
  it), then the widths along the row as four drawings (Recurring 70 %,
  Golden 62 %, Two thirds, 25 · 15 · 10 %; the average widths a proposal
  starts from are none of them, and none is lit then), then the centrals'
  width / length, lateral / central and canine / lateral as sliders. The
  three proportions show the value the photograph measures now over the band
  the literature reports, and dragged they move what they measure (sources in
  `src/app/windowValues.ts`; nothing is called ideal). Then, at the foot,
  what no slider moves: the buccal corridors on a scale whose value is a fine
  mark (not a knob: nothing there is dragged), the smile line, and the change
  of the incisal edge once the photograph is measured. Pixel counts, the
  program's own source points and their long list are not on screen. Under
  Detailed settings, where the row has guides: Propose again, keeping hand
  edits (a new proposal from the guides that keeps the teeth a hand has
  shaped). The proportions and Row size keep a tooth the hand has shaped as it
  is; the next tooth meets it where it stands. The gingival line has its own
  stage, Gingiva.
  **Real width of 11** is a field of its own, empty until it is given: the
  width of the person's own central, in mm (a calliper, a model). It is laid
  on their own 11 on the photograph: its two sides as the hand pressed them
  (the hand beside the field: two presses on the photograph as it was taken),
  else as the retracted photograph's reading has them. Never on the design's
  11, whose width is whatever the design made it: while the person's 11 is
  not known the field cannot be filled. Given, it measures the photograph;
  pressed again, the sides keep the width given. From then on lengths are in mm
  (Midline and Incisal level, the length beside a drag, Measures, the face's
  midline offset). Emptied, it is taken back. A saved project keeps it; one
  saved before keeps its assumed scale. The first proposal is drawn at a
  central of average width, which is used only where the program needs a
  size (the colour picker's circle) and never shown as a length.
- **Teeth › Library** shows one library whole, Natural 1: its crowns are the
  one form every other control bends. Under **Variants**, folded, open while
  one of them is the design's, stand the sets that read differently from it on
  a real photograph: Natural 2, Natural 3 and Natural Soft (a smooth starter
  form). The other starter forms differed from these by less than a shade of
  form and are not offered; a design made with one still opens with it, and it
  shows among the variants then. The shape type is Form's alone (Shape): there
  is no Crown family here.
- **Teeth › Form**: with a tooth chosen, Apply to (all teeth, or the tooth
  with the reach Single | Pair gives it, «Teeth 11, 21» when its twin
  follows); then Shape (three drawn crowns: oval, square, tapered; none lit
  while the crowns are the library's own or an even mix), Age (Young … Adult
  … Older, the words at the ends and the stage as the value: it sets the
  shape, the edge and its lobes, the angles and the wear of every tooth
  together, but never a value a hand has set, a type included), Incisal edges
  (three drawn crowns: square, natural, rounded angles, each class keeping its
  own) and Transition lines (three drawn widths; their course follows the
  shape type). Detailed settings holds the finer numbers in parts parted by a
  hairline, without headings: Edge curve (hollow / bowed, drawn at the ends),
  Mesial and Distal angle rounding, Wear; Neck width and Widest point (where
  the crown is widest, a crown drawn at each end: nearer the neck, nearer the
  edge); the Mesial and Distal contacts (their height from the edge, an arrow
  at each end); on a canine or premolar the Cusp angle; surface texture. What
  another control already sets is not offered again — the oval, square and
  tapered shares (Shape), the lobes (Age), the lines' width (Transition
  lines), their taper and sharpness, the M/D asymmetry, the cusp tip (the
  hand on the cusp) — and a value of them a project saved stays in effect.
  The window shows the numbers of one tooth (the chosen one, else a
  central, a canine for the cusp) and a row takes a change as each tooth's
  own: the same value, the same step, or the same factor for the angles'
  radii, so a lateral stays a lateral. A slider's notch is the value the age
  gives that tooth (the library crown's own before any age). On a starter or
  imported form Form offers what bends it: Shape (its family, not on an
  imported crown), Incisal edges and transition lines, with surface texture
  under Detailed settings. A change of crown form carries the surface
  settings already edited.
- **Gingiva** opens the editable zeniths on the photo; each is dragged where
  the hand takes it, up, down and sideways over its crown (there are no step
  buttons for what the hand does). The three gum patterns show their curves
  and names together (Shallow step, Deep step, Near level) under Gum pattern.
  The steps are relative to the centrals' height. The current pattern is
  marked while it holds, and applying one makes a single undo step. If an
  edited zenith would leave the source photo, the scene previews the result
  and the panel asks whether to apply it. The numbers mark the affected
  teeth at the edges of the source photo. Necks — Designed or As in the photo
  (the necks on the photograph's own gum) — is offered when the photo has a
  measured margin. Show photo margin draws that photograph's trace as a
  dashed guide, without an edit. A chosen zenith that has left the
  photograph's margin offers Restore photo margin, which moves it back to the
  measured position. Each local action keeps the contact body and the incisal
  edge in place.
- **Colour**: the shade ladder first (a colour that is no step — the drawn
  default, a hand-set or picked colour — lights the edge of the step it stands
  nearest to; a pressed step is lit whole; a design opens on the step whose
  lightness is nearest the person's own teeth made a little lighter, lit, with
  lighter steps above it), then Pick colour from photo,
  Lightness (darker / lighter; its value in L*, which a learner with a
  spectrophotometer reads) and Warmth (cooler / warmer). The middle third is
  the shade itself: its chroma and hue are Warmth's, not sliders of their own.
  Detailed settings holds sliders for incisal translucency and highlights and
  the layer (opaque or thin), then in parts parted by a hairline, without
  headings: the Neck and the Edge, one value each against the middle (the neck
  lighter … warmer: lighter and paler towards the middle's colour, or darker,
  more chroma and turned to orange as dentin under thin enamel is; the edge
  greyer … lighter) — then the opalescence (how strong, and once it is set,
  the form of its zone, three small drawings with the zone shaded below the
  dentin's end: Mamelons, tongues of enamel rising between three lobes, the
  form a crown no hand set has; Even band, from corner to corner; Sides, up
  the proximal sides of a worn edge — told apart by where they lie, at the
  default strength too; a project saved with the five forms there were
  before opens with the nearest: the split and the many mamelons as
  Mamelons), the halo, and the
  characterisations (white spots as three drawings — spot, cloud, bands —
  none lit while they are off, and once one is chosen its strength; cracks,
  up to five, and once there are some their colour from amber to white; the
  mamelons' colour from amber to white, while there are mamelons: not with
  the band or the sides; while any is set, Vary lays another pattern of
  them). A value that only says how something set looks stands
  once that thing is set. Values no longer offered (a third's own lightness,
  chroma and hue, the translucency pattern, the halo's spikes, a worn rim, a
  spot's size) stay in effect in a saved project. Each
  colour slider's ends are drawn as the colour they lead to. A third's colour
  stays a tooth's: its chroma no more than 30 C*, its hue between orange and
  yellow. Warm is warm: the ladder lies on one warm path (`core/shade.ts`:
  a* never below zero and rising with b*, the deepest step still light), and
  every colour a control sets is a tooth's (`toothLch`): no end and no pair of
  ends paints a tooth green, grey, lemon, orange or pink. An explicitly
  selected Bleach 1 or Bleach 2 retains more of its lightness and neutral
  colour under a warm photograph's light, with room left for the
  photograph's own reflections. The neck is the
  tooth's own colour: by default a natural central's cervical third, 1.8 L*
  lighter than the middle, 0.7 of its chroma and 1.5 C* more (at most 7),
  turned 8° towards orange as dentin under thin enamel is (at the middle's
  hue a darker neck read khaki-olive on Warm); a canine's neck takes more of
  that chroma (its extra chroma over the lateral is its neck's), on every
  step of the ladder; nothing of the gum's red is laid on it (no such red is
  seen near the gum in a mouth). The incisal edge's translucency shows what
  the photograph has behind the crown; the body lets through less of it (the
  cervical and middle thirds 0.17 and 0.44 of the edge), never more than
  1.5 L* either way, so translucency does not grey a crown. Less is more:
  no white spots, cracks or coloured mamelons unless set, and a canine's or
  premolar's opalescence only at its cusp. Age (Teeth › Form) sets these
  with the form, never over a value a hand has set. Pick colour from photo takes a circle of the tooth, not a
  pixel: while it is picked a ring under the pointer shows the circle a press
  takes (3 mm across on the tooth, so the same part of it at any zoom; with
  the pointer off the photograph it rests in the middle, where Enter takes),
  and a small chip beside it the colour that circle has; a press takes that colour,
  the circle's glare, dark lines and any gum in it left out. Escape or Cancel
  leave the colour as it was.
- **Teeth › Tooth**: at once its Tilt. Under Detailed settings (open when
  the tooth is locked): its lock, Turn about long axis, Labial inclination and
  Back to proposal. Its width and length are taken on the photo, never typed:
  a number in mm there would measure nothing until the photograph is
  measured. Which teeth are designed is Select's; which teeth an edit reaches
  is Single | Pair over the scene, or a frame drawn round them.
- **Matching**: a point is chosen on the photo; there is no list of points.

## Measures

Measures at the bottom puts the design's numbers on the photograph, thin and
pale with a dark casing like every line there, and moves nothing: under the
row a bracket under each front tooth with its visible width as a share of the
central on its side (13 : 12 : 11, as a frontal photograph shows them) and the
centrals' width / length; the level of each central's zenith across to its
canine, with how far the zeniths of 12 and 13 stand from it; the long axis of
11 and 21 with its tilt to the midline. A designed lower front row has the
same under its necks (43 : 42 : 41, the zeniths' steps of 42 and 43, the tilt
of 41 and 31 beside their widths). A length is in mm only once the
photograph is measured (Real width of 11), then beside the share; until then
a zenith's step is a share of the central's length. Before has none.

## The change light

An edit made in Form or Colour (a slider let go, a drawing or a step pressed)
lights for two seconds where it changed the picture: the picture before the
edit and after it are compared over the crowns in small cells, and the cells
that changed are laid as a soft blue over the photograph, fading out, so the
eye knows where to look when a change is small. No word goes with it. It is
not drawn while a slider is held, a hand on the picture puts it away at once,
the view moved takes it away, and an arrangement, a tooth's edit or an undo
is not lit. With reduced motion there is none (a light that comes and goes is
motion). It lies on a
layer of its own over the picture: never in the picture, the comparison or an
export.

## Words that are allowed

On a phone held upright (8 December 2026) the photograph in the editor takes the whole width and the short rails stand over its edges; the project’s name leaves the bar (it is on the project files); a stage’s sheet lifts the picture so the designed teeth stay above it; the small controls take a press from about 44 px around them; the chart of teeth lights the side it shows, and on a phone turned on its side stands whole.

The home screen is titled “Open Smile Design”; its opening action is “New project”. At its top left stands “Medyre”, the way back to the site (8 December 2026); on the screens past it, where leaving would lose the work, that place holds the page’s name. Its foot holds still and says one thing: what the page is for (for learning and research in smile aesthetics, not for diagnosis or treatment); under it Privacy Policy, Terms of Service and the source link, and no other statement. The project files screen offers a retracted frontal photo and a smiling portrait with short, sourced capture instructions; scans are named only behind `?scans`, labelled by anatomy. Words name the work, not a care setting: *project*, *photo*, *teeth to design*, the *person* in the photo, *design*, *before* / *after*. Not: patient, case, treatment, clinic, clinical, diagnosis, consultation, presentation to a patient, laboratory, lab sheet, prescription. Use captions, control names, measured values and actionable errors. Keep decorative eyebrow copy off the canvas.

## What the tool is for

Learning and research: a visualisation for students and dentists who study the
aesthetics of teeth and the smile — a picture to change, compare and talk
about. It is not a medical device and not for diagnosis, treatment planning or
a consultation; the picture is an illustration, not a promised result. The
canines to the sixes are meant to look satisfactory, not perfect. The words on
screen keep to that (see "Words that are allowed"). Saving is one file on the
computer (⌘S); nothing is kept in the browser and nothing is sent anywhere.

## Reviewing the picture

On the first row of a new project the upper canines start with a small wear facet and a slightly more open cusp.
These are ordinary form values and the age control can change them. The library, saved outlines and hand edits stay
as drawn. The active photograph supplies its own first shade. In a dim picture a warm shadow under the row must not
turn neutral upper enamel orange.

The two picture controls sit together on the left. One changes the framing, the other swaps the pictures. When
the swap already shows the portrait, the framing control shows corners instead of a second portrait. In Teeth the
front row has the same little silhouettes as the selection chart. Long rows use numbers so the controls remain
reachable. In Colour the field surrounding the photo is neutral and shape grips leave the enamel clear. The seven
shade steps, four above three, carry the same central outline with a warmer neck and a cooler edge. A tick means
the exact step. A near step has an edge and the approximation sign. The arrows move along the ladder.

View → Smile preview opens the same before and after pictures as the comparison image, one at a time, without
guides. Hold the picture for the original, or use the two choices or the left and right arrows. The magnifier takes
the same crop around the designed teeth on both pictures. With a pair choose between Portrait and Retracted.
Escape or the close button returns to the unchanged working view.

If the second photograph is demonstrably a crop of the portrait, its lips still cover the crowns. A faint continuation
of the contour beyond the lip keeps the hidden part editable. An independent retracted photo keeps its own opening.
