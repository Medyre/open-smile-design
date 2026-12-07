# Fixture sources

| Fixture | Provenance | Use |
|---|---|---|
| `orientedPhoto.ts` | Four solid colors drawn and encoded in the browser, with a generated EXIF orientation tag. | JPEG rotation check |
| `syntheticPortrait.ts` | Original geometric illustration drawn by this module. Contains no human likeness derived from a photo. | Browser checks and generated screenshots |
| `syntheticRetracted.ts` | Original raster drawing of a frontal row. | Upper row detection and editing a measured gum margin |
| `frontal-synthetic.jpg` | Original OpenAI ImageGen synthetic portrait of a fictional adult, created with the built-in ImageGen tool for this repository's facial-landmark test. Prompt: front-facing dental reference portrait with the complete head in frame, visible natural upper incisors, and the lower lip below the incisal edge. No source photographs were used. | Real local model inference and rendered evidence |
| `syntheticArch.ts` | Original generated ten-crown OBJ with an offset source frame. No scan or patient data was used. | Local mesh review, camera controls and rendering evidence |
| `frontal-motion.webm` | A 1.6-second local camera pan generated with FFmpeg from `frontal-synthetic.jpg`. No additional source was used. | Offline video tracking, rendering and download checks |
| `crownArchive.ts` | Original synthetic tetrahedron exported as a simple OBJ or plaintext EOFF and packed into a minimal stored ZIP in code. | User library importer and FDI assignment checks |
| `waxupSetup.ts` | Generated crown meshes and simple geometric scan landmarks in two coordinate frames. | End-to-end 3D registration, wax-up projection, and export |

Pictures the browser tests write while they run (`test-results/evidence/`) are
made from these fixtures alone and are not kept in the repository.
