# Third-party components

Everything the module ships or builds with. A new dependency, model or data
file gets a line here before it is used (`AGENTS.md`, rule 3).

## Shipped in the page

| Component | Version | Licence | Source | Used for |
|---|---|---|---|---|
| react, react-dom | 19.3.1 | MIT | https://github.com/facebook/react | The screen |
| fake-indexeddb | 6.2.8 | Apache-2.0 | https://github.com/dumbmatter/fakeIndexedDB | The work of a sitting kept in the page's memory instead of the browser's storage (`src/project/workSession.ts`) |
| @phosphor-icons/react | 2.1.10 | MIT | https://github.com/phosphor-icons/react | General interface icons |
| DM Sans (via @fontsource-variable/dm-sans) | 5.3.0 | OFL-1.1 | https://github.com/fontsource/font-files | Interface text, self-hosted |
| Geist (Fontsource Latin variable subset) | 5.3.0 | OFL-1.1 | https://fontsource.org/fonts/geist | Home title, project files and editor controls. License in `src/ui/fonts/geist-OFL.txt` |
| @mediapipe/tasks-vision and its module WASM loader and binary | 1.2.3 | Apache-2.0 | https://www.npmjs.com/package/@mediapipe/tasks-vision/v/1.2.3 | Self-hosted CPU inference in a browser worker |
| MediaPipe Face Landmarker (`public/face-detector/face_landmarker.task`) | float16/1 | Apache-2.0 | https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task | Detect one face, pupil locations and the inner lip contour |
| Natural crown libraries (`public/libraries/natural/`, `natural-2/`, `natural-3/`): crowns of three intraoral scans from "3D multimodal dental dataset based on CBCT and oral scan", Xiang Li | figshare, version 3, 2024 | CC BY 4.0 | https://doi.org/10.6084/m9.figshare.26965903.v3 | The visible crown of every built-in incisor: one side of one scan per set, mirrored, gum-line margin trimmed, smoothed, thinned to 6,000 faces |
| The same libraries: tooth models of the University of Dundee, School of Dentistry | 17 models, 2015–2016 | CC BY 4.0 | https://sketchfab.com/DundeeDental | The part of every built-in incisor that a scan does not show (under the gum, between the teeth): the Dundee tooth of the same kind warped onto the scanned crown, cut at its cemento-enamel junction. The whole crowns of the canines, premolars and molars of all three sets: the Dundee teeth cut at their cemento-enamel junction, closed, thinned to 5,000 faces, stood upright on each set's arch and scaled by one factor per jaw to the set's incisors (`scripts/build-side-teeth.mjs`). Both sources and the changes are in each set's `ATTRIBUTION.json` |

The decorative arch on the case home screen is rendered from the Natural 1 upper-crown STL meshes (same sources and CC BY 4.0 credit above), mirrored per the library metadata. Its three studio lighting passes share a camera, geometry and cervical opacity matte. The clinical toolbar symbols are original SVG drawings.

The treatment of that arch — the Hologram: lilac light over the crowns, refresh bands and sheens that cross them slowly, lines that roll, layers that part with the pointer — is the module's own code: one WebGL fragment shader over the rose render, written in `src/app/archLooks.ts` and run by `src/app/signalArch.ts`. The same treatment on the other screens is plain CSS, `src/app/signalStyle.css`. Neither uses a third-party shader, library, font or picture.

## Build and test only

| Component | Version | Licence | Used for |
|---|---|---|---|
| vite, @vitejs/plugin-react | 7.3.8, 5.2.0 | MIT | Build and dev server |
| typescript | 5.9.3 | Apache-2.0 | Type checking |
| vitest | 3.2.7 | MIT | Unit tests |
| @playwright/test | 1.65.1 | Apache-2.0 | Browser checks |

Licences as declared in each package's `package.json` on 26 November 2026.
The page carries these credits and the licence texts itself: `licences.html` and
`public/licences/`, linked from the foot of the home screen.
Synthetic fixtures and generated evidence are listed in `fixtures/SOURCES.md`.

The MediaPipe runtime is by the MediaPipe Authors. Google confirms Apache-2.0
applies to the [exact v1.2.3 npm WASM build](https://github.com/google-ai-edge/mediapipe/issues/6403).
The [v1.2.3 license](https://github.com/google-ai-edge/mediapipe/blob/v1.2.3/LICENSE)
is distributed with the app in `public/face-detector/LICENSE-APACHE-2.0.txt`.

Google's [Face Landmarker documentation](https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker)
describes the model. The [published model card](https://huggingface.co/litert-community/MediaPipe-FaceLandmarker)
identifies the unchanged Google blob (generation `1683136941468629`) and
references the license terms in its original Google model cards. The bundled
file matches the publisher's SHA-256
`64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff`.

## Values taken from the literature

No data file is copied; these are numbers in the source code, each with its reference.

| What | Where | Source | How it is used |
|---|---|---|---|
| Colour of natural upper incisors and canines measured in vivo, CIELAB (incisors L* 85.3 ± 3.3, C* 15.4 ± 3.4, h° 96.1 ± 6.4; canines 81.7, 24.4, 89.7) | `src/core/shade.ts`, `src/scene/photoLight.ts`, `src/scene/restorationOptics.ts` | Pop-Ciutrila IS, Colosi HA, Dudea D, Badea ME. Spectrophotometric color evaluation of permanent incisors, canines and molars. Clujul Med 2015;88(4):537–44. https://doi.org/10.15386/cjmed-497 | The middle step ("Natural") of the tool's own shade ladder takes the incisor mean's L* and h°; neighbouring steps are one standard deviation of L* apart along the incisor-to-canine direction (darker teeth are more chromatic and lower in hue angle). The ladder's chroma is the module's own measurement of teeth in photographs (median C* 9.8 of the upper centrals read by the tool's eyedropper on 39 real smiles and two paired cases, steps of 2.4, their robust spread), not this study's spectrophotometer value. The two bleach steps and the smaller hue step are the module's own reasoning, not measured values. No commercial shade guide's names or tab values are used. |
| The same measurements, as the range natural enamel can take | `src/scene/photoLight.ts` (`constrainTintToNaturalEnamel`) | The same paper | A check on the estimate of the photo's light: with the light divided out, the photo's own teeth must fall inside what enamel can be (b* from two standard deviations below the incisor mean to a stained canine; a* on the line between the two published means). The limits 8 and 27 are our rounding. |
| Reflectance of a scattering layer over a backing | `src/scene/crownRender.ts` (veneer) | Kubelka P. New contributions to the optics of intensely light-scattering materials. Part I. J Opt Soc Am 1948;38(5):448–57. https://doi.org/10.1364/JOSA.38.000448 | The formula only, to first order about an ordinary tooth: how much of the tooth under a veneer shows through 0.3–0.7 mm of ceramic. The scattering coefficient (2.6 per mm, a contrast ratio of 0.6 at 0.5 mm) and the thicknesses are the module's own choices, not measured values of any product. |
| Reflectance of enamel over dentin over the mouth: scattering of enamel 0.6 per mm at 550 nm falling as λ^−2.94, negligible absorption; dentin scattering; surface reflection of enamel (n 1.631); opalescence 22.9 ± 1.9 and translucency 18.7 of human enamel as checks | `src/scene/restorationOptics.ts`, `src/scene/crownRender.ts` | Kubelka P. J Opt Soc Am 1948;38:448–57 and 1954;44:330. Saunderson JL. J Opt Soc Am 1942;32:727. Ragain JC, Johnston WM. J Dent Res 2001;80:449. ten Bosch JJ, Coops JC. J Dent Res 1995;74:374. Fried D et al. Appl Opt 1995;34:1278. Chan KH et al. Proc SPIE 2014;8929:89290M. Meng Z et al. J Biomed Opt 2009;14:034010. Lee YK, Yu B. J Dent 2007;35:690. Yu B et al. Acta Odontol Scand 2009;67:57. | The formulas and the coefficients of the layer model that colours a designed crown. Dentin scattering (6 per mm), the lingual enamel share and the depth of the mamelons are the module's own choices within or beside the published ranges, and are said so where they stand. |
| Labial enamel thickness of a maxillary central incisor by height (0.48 / 0.81 / 0.95 / 1.10 mm) | `src/scene/restorationOptics.ts` | Jánosi KM et al. Diagnostics 2024;14:2518. | The thickness of the enamel layer along the crown. Laterals are scaled at the neck; canines and premolars take the central's profile, an assumption. |
| Colour of laterals and canines against the centrals of the same mouth (lateral L* −3.0, a* +0.8, b* +4.1; canine L* −3.6…−7.9, a* +1.9, b* +8.1…9.1) | `src/scene/restorationOptics.ts` | Ruan J, Wang Y. J Clin Exp Dent 2023;15:e281. Pop-Ciutrila et al. 2015 (above). | The step in colour from tooth class to tooth class under one chosen shade. Premolars take the canine's step, an assumption. |
| Saliva film 0.07–0.10 mm on the teeth; reflection of a smooth dielectric and of a microfacet surface | `src/scene/crownRender.ts` | Collins LMC, Dawes C. J Dent Res 1987;66:1300. Schlick C. Comput Graph Forum 1994. Walter B et al. Eurographics Symposium on Rendering 2007. | The wet highlight on a crown. The roughness of the film is not measured; its range is the module's own choice. |
| Contacts, papillae, zeniths and incisal corners of the upper teeth: connectors 50 / 40 / 30 % of the central's length, papilla at about 40 % of the crown, zenith 0.90 / 0.29 / 0.06 mm distal of the axis; crown widths at the contacts and at the neck | `src/scene/crownSkeleton.ts`, `src/scene/crownShape.ts` | Morley J, Eubank J. J Am Dent Assoc 2001;132:39–45. Chu SJ, Tarnow DP, Tan JH, Stappert CF. Int J Periodontics Restorative Dent 2009;29:385–93. Chu SJ et al. J Esthet Restor Dent 2009;21:113–20. Choi BR et al. J Korean Acad Prosthodont 2011. Nelson SJ. Wheeler's Dental Anatomy, Physiology and Occlusion, 10th ed., 2015. Chiche GJ, Pinault A. Esthetics of Anterior Fixed Prosthodontics. Quintessence 1994. | The skeleton a crown is generated under. The corner values are the module's reading of the descriptions, blended half and half with the chosen crown's own corners. |
| Warp that carries landmarks exactly and keeps the form between them | `src/scene/crownShape.ts` | Bookstein FL. IEEE Trans Pattern Anal Mach Intell 1989;11:567–85. | The thin-plate spline, the formula only. |
| Width a tooth shows from the front as a share of its mesial neighbour's (a recurring 70 %) | `src/scene/fitPairedCrowns.ts`, `src/scene/propose.ts` | Ward DH. Dent Clin North Am 2001;45:143–54. | The widths given to premolars that a retracted photograph did not show well enough to be measured; on the two photographs they were checked against, 0.34–0.37 and 0.22–0.25 of the central. |
