/**
 * The WebGL2 shaders of the crowns: the vertex shader places each crown's mesh in the arch and the camera of the
 * photograph; the fragment shader colours it as layers of enamel over dentin (`restorationOptics.ts`) in the
 * photograph's light. Used by `crownRender.ts`.
 */
import { classLookGlsl } from "./classLook";
import { CROWN_CHARACTER_GLSL } from "./crownCharacter";

export const VERT_SRC = `#version 300 es
precision highp float;

layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNorm;
layout(location = 2) in vec2 aUv;
layout(location = 3) in float aThick;

uniform vec2 uZenith;
uniform vec2 uAxisV;
uniform vec2 uAxisU;
uniform vec2 uMidXZ;
uniform vec2 uRotBoundsX;
uniform vec2 uBoundsY;
uniform vec2 uFrameV;
uniform float uFrameLen;
uniform float uDepthScale;
uniform float uArchDepth;
uniform vec2 uPadScale;
uniform vec2 uIncisalCorrection;
uniform vec4 uRoi; // minX, minY, invW, invH
uniform float uYawRad;
uniform float uTorqueRad;
uniform float uHang; // +1 a crown hanging from its neck (an upper tooth), -1 one standing on it (a lower tooth)

out vec3 vNormal;
out vec2 vUv;
out vec2 vPhotoPos;
out float vThick;

void main() {
  float cy = cos(uYawRad);
  float sy = sin(uYawRad);
  float ct = cos(uTorqueRad);
  float st = sin(uTorqueRad);

  // 1. Vestibulo-oral inclination (Andrews Key 3 torque) around tooth-local X axis
  //    pivoting at the crown's facial-axis midpoint (FACC): positive torque tilts
  //    the incisal edge labially (-Z) and the cervical neck palatally (+Z);
  //    negative torque (canines/premolars) tilts the cusp gently lingually (+Z).
  float midY = 0.5 * (uBoundsY.x + uBoundsY.y);
  float dy0 = aPos.y - midY;
  float dz0 = aPos.z - uMidXZ.y;
  float tyLocal = dy0 * ct + dz0 * st;
  float tzLocal = -dy0 * st + dz0 * ct;

  // 2. Horizontal dental-arch rotation (yaw) around tooth-local Y axis.
  //    Tooth-local -Z is labial (toward camera), +X is photo-right.
  float dx = aPos.x - uMidXZ.x;
  float rx = dx * cy - tzLocal * sy;
  float rz = dx * sy + tzLocal * cy;

  float spanX = max(1e-4, uRotBoundsX.y - uRotBoundsX.x);
  float spanY = max(1e-4, uBoundsY.y - uBoundsY.x);
  float tx = (rx - uRotBoundsX.x) / spanX;
  float ty = clamp((tyLocal + midY - uBoundsY.x) / spanY, 0.0, 1.0);

  float txPad = 0.5 + (tx - 0.5) * uPadScale.x;
  float tyPad = 0.5 + (ty - 0.5) * uPadScale.y;

  float vCoord = mix(uFrameV.x, uFrameV.y, txPad);
  float edgeShift = mix(uIncisalCorrection.x, uIncisalCorrection.y, clamp((tx - 0.25) * 2.0, 0.0, 1.0));
  float uCoord = tyPad * uFrameLen + edgeShift * smoothstep(0.56, 0.88, ty);
  vec2 photoPos = uZenith + uAxisV * vCoord + uAxisU * uCoord;

  // Map photo coordinates to NDC (-1..+1, Y flipped because photo Y points down)
  float ndcX = (photoPos.x - uRoi.x) * uRoi.z * 2.0 - 1.0;
  float ndcY = 1.0 - (photoPos.y - uRoi.y) * uRoi.w * 2.0;

  // Rotated rz < 0 is labial (closer to viewer -> smaller NDC z in WebGL)
  float ndcZ = clamp(uArchDepth + rz * uDepthScale, -0.92, 0.92);
  gl_Position = vec4(ndcX, ndcY, ndcZ, 1.0);

  // Rotate local normal into photo-space view coordinates and apply matching torque then yaw
  vec2 n2 = normalize(uAxisV) * aNorm.x + normalize(uAxisU) * aNorm.y;
  // Flip Y so view-space +Y points upward (consistent with lighting vectors). The view is the crown's own, its neck
  // up: a lower crown's normals are turned half round with it (uHang), and the lights with them (the fragment
  // shader), so the form's sculpt, which is laid out along the crown, needs no second sense.
  vec3 nView = vec3(n2.x * uHang, -n2.y * uHang, -aNorm.z);
  vec3 nTorque = vec3(
    nView.x,
    nView.y * ct + nView.z * st,
    -nView.y * st + nView.z * ct
  );
  vec3 nYaw = vec3(
    nTorque.x * cy + nTorque.z * sy,
    nTorque.y,
    -nTorque.x * sy + nTorque.z * cy
  );
  vNormal = normalize(nYaw);
  vUv = aUv;
  vPhotoPos = photoPos;
  vThick = aThick;
}
`;

export const FRAG_SRC = `#version 300 es
precision highp float;

in vec3 vNormal;
in vec2 vUv;
in vec2 vPhotoPos;
in float vThick;

uniform vec3 uBaseColor;        // the middle third as drawn under the light, sRGB (for the highlight ceiling)
uniform vec3 uLightTint;
uniform vec3 uMouthDark;
uniform float uExposure;
uniform float uHighlightCeiling;
uniform float uSpecularHeadroom; // linear: the photo's highlights on its teeth, less the teeth
uniform float uBlackFloor;
uniform float uKeyX;
uniform float uLobeRelief;
uniform float uMicroTexture;
uniform float uTranslucency;
uniform float uLineAngleWidth;   // the line angles' span: 0 narrow, 0.5 the class's own, 1 wide
uniform float uGloss;
uniform float uHighlightStrength;
uniform float uIsUserMesh;
uniform float uPhotoMatched;
uniform float uExposedDentition;
uniform float uTargetLum;
uniform vec3 uGumColor;
uniform float uLineAngleTaper;     // -1 convex (oval) … 0 parallel (square) … +1 converging to the neck (triangular)
uniform float uLineAngleSharpness; // 0 delicate (a soft, rounded turn) … 1 strong (a crisp line)
uniform float uFaceTurn;           // radians the face is lit turned along the arch, its distal side from the lens
uniform float uToothSeed;
uniform float uToothMirror; // +1 mesial towards the frame's +v (Q1, Q3), -1 against it (Q2, Q4)
uniform float uHang;        // +1 an upper crown, -1 a lower one: the lights are turned half round with the crown's own view
uniform vec4 uRoi;          // minX, minY, invW, invH of the drawn region, in photo pixels
uniform vec3 uWhite;        // what a white surface facing the light is in the photo (linear RGB)
uniform float uVeneer;      // 0 = crown, opaque; 1 = veneer, a thin layer over the tooth that is there
uniform sampler2D uSubstrate; // the photo's own teeth as reflectance, square-root encoded
uniform vec3 uVeneerReference; // reflectance of a tooth of average natural colour
// The tooth as layers (restorationOptics.ts): enamel over a dentin core over enamel over what is behind.
uniform vec3 uEnamelS;
uniform vec3 uEnamelK;
uniform vec3 uDentinInf;      // reflectance of a thick dentin, solved from the shade
const float SHEEN_SHARE = 0.12; // the broad sheen's mean over a crown's face, against its body (retracted photographs)
const float EDGE_LIGHT = 0.8;  // share of the incisal enamel's backing that is light from the body beside it, not the mouth
uniform float uDentinS;
uniform vec4 uEnamelProfile;  // labial enamel, mm: 1, 3, 5 mm above the junction and 1 mm from the edge
uniform float uCrownLengthMm;
uniform float uLingualScale;  // lingual enamel against labial: the translucency control
uniform float uTranslucencyZone; // where the tooth is translucent: 0 over the labial face, 1 at the incisal edge, 2 at the edge and up the proximal sides
uniform float uCervicalChroma;   // 0..1: how much of the dentin's colour shows at the neck (0.5: the measured enamel)
uniform float uMamelonMm;
uniform vec2 uAxisU;           // the crown's long axis in the photo, towards its edge (as in the vertex shader)
uniform float uFrameLen;       // its length, photo pixels
uniform vec2 uCervical;        // the cervical third against the middle: ΔL*, Δh° (its ΔC* from uCervicalChroma)
uniform vec3 uIncisal;         // the incisal third over what its translucency gives: ΔL*, ΔC*, Δh°
uniform vec4 uOpal;            // how the dentin ends at the edge (1 lobes, 4 a band, 5 worn), the opalescence, the mamelons' tint (−1 amber … +1 white)
uniform vec4 uHalo;            // the halo, its appendices, the light rim of a worn edge
uniform vec4 uCharacter;       // white spots: strength, form (0 spot, 1 cloud, 2 bands), size; cracks (how many)
uniform float uCrackTint;      // −1 amber … +1 white
uniform sampler2D uBackdrop;  // what lies behind the teeth in the photo, linear light, square-root encoded
uniform float uHasBackdrop;
uniform vec3 uShadeColour;     // how the photo's enamel changes colour in shade (PhotoLighting.shadeColour)
uniform float uNeckLight;      // the light the person's own teeth have at the neck against their middle (1 = unknown)
uniform float uEdgeLight;
uniform float uNeckChroma;
uniform float uShadeChosen;
uniform float uNeckHue;        // the hue of the person's own incisors' neck band on the photograph, degrees (< 0 unknown)    // 1 where the tooth's shade was chosen (picked or from the ladder), 0 for the default     // how much more saturated the person's own incisors are at the neck than in the middle (C*; < -50 unknown)      // the light the person's own incisors have at their incisal band against their middle (1 = none less)
uniform vec4 uFlashProfile; // height, spread, area and offset of the flash on the front teeth
uniform float uHighlightShare; // share of the person's enamel that is highlight (-1 = unknown)

out vec4 fragColor;

// CIELAB (D65) from linear sRGB and back, for holding a hue.
vec3 linToLab(vec3 c) {
  vec3 xyz = mat3(0.4124, 0.2126, 0.0193, 0.3576, 0.7152, 0.1192, 0.1805, 0.0722, 0.9505) * c / vec3(0.95047, 1.0, 1.08883);
  vec3 f = mix(xyz * 7.787 + 16.0 / 116.0, pow(max(xyz, vec3(1e-6)), vec3(1.0 / 3.0)), step(vec3(0.008856), xyz));
  return vec3(116.0 * f.y - 16.0, 500.0 * (f.x - f.y), 200.0 * (f.y - f.z));
}
vec3 labToLin(vec3 lab) {
  float fy = (lab.x + 16.0) / 116.0;
  vec3 f = vec3(fy + lab.y / 500.0, fy, fy - lab.z / 200.0);
  vec3 xyz = mix((f - 16.0 / 116.0) / 7.787, f * f * f, step(vec3(0.206893), f)) * vec3(0.95047, 1.0, 1.08883);
  return max(mat3(3.2406, -0.9689, 0.0557, -1.5372, 1.8758, -0.2040, -0.4986, 0.0415, 1.0570) * xyz, vec3(0.0));
}

// Gaussian profile for both sides of a ridge. A negative distance is
// valid here, unlike the base of pow in GLSL.
float bell(float d) { return exp(-d * d); }

float hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

vec3 srgbToLinear(vec3 c) {
  c = max(c, vec3(0.0));
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), greaterThan(c, vec3(0.04045)));
}

vec3 linearToSrgb(vec3 c) {
  c = max(c, vec3(0.0));
  return mix(12.92 * c, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, greaterThan(c, vec3(0.0031308)));
}

// Kubelka's layer (1954) over a backing rg, per channel; exp form, so thick layers do not overflow.
vec3 kmLayer(vec3 k, vec3 s, float d, vec3 rg) {
  if (d <= 1e-4) return rg;
  vec3 a = 1.0 + k / s;
  vec3 b = sqrt(max(a * a - 1.0, vec3(1e-8)));
  vec3 e = exp(-2.0 * b * s * d);
  vec3 coth = (1.0 + e) / max(1.0 - e, vec3(1e-6));
  return (1.0 - rg * (a - b * coth)) / (a - rg + b * coth);
}

// Saunderson (1942): k1 0.0575 (air to enamel, n 1.631), k2 0.666 (diffuse, inside).
vec3 saunderson(vec3 ri) {
  return (0.9425 * 0.334) * ri / (1.0 - 0.666 * ri);
}

float enamelAt(float h) {
  // Jánosi 2024 profile, linear between its heights; the neck itself thinner still.
  float L = max(uCrownLengthMm - 1.0, 5.5);
  if (h < 1.0) return mix(uEnamelProfile.x * 0.55, uEnamelProfile.x, clamp(h, 0.0, 1.0));
  if (h < 3.0) return mix(uEnamelProfile.x, uEnamelProfile.y, (h - 1.0) / 2.0);
  if (h < 5.0) return mix(uEnamelProfile.y, uEnamelProfile.z, (h - 3.0) / 2.0);
  return mix(uEnamelProfile.z, uEnamelProfile.w, clamp((h - 5.0) / (L - 5.0), 0.0, 1.0));
}

float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
}

// Where the enamel reaches up between the dentin's lobes at the incisal edge, across the crown (x −0.5 … 0.5,
// mesial positive): 0 at a lobe's tip, 1 between two. Three lobes (the first type); a straight end (the band); or none,
// the enamel alone along the sides (the third).
float mamelonGap(float x, float type, float seed) {
  if (type < 1.5) return 0.5 - 0.5 * cos((x * 3.0 + 0.11 * sin(x * 7.0 + seed)) * 6.2831853);
  if (type < 4.5) return 1.0;
  return smoothstep(0.28, 0.46, abs(x));
}

float smoothMin(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (b - a) / k, 0.0, 1.0);
  return mix(b, a, h) - k * h * (1.0 - h);
}

// A lobe of the dentin seen from the front, as a finger: \`dx\` from its axis and \`y\` down the crown (crown widths), its
// round tip centred at \`tip\`, narrowing a little from where the enamel's tongues end (\`top\`) to it. Negative inside.
float dentinFinger(float dx, float y, float top, float tip) {
  float w = mix(0.105, 0.075, clamp((y - top) / (tip - top), 0.0, 1.0));
  return length(vec2(dx, max(y - tip, 0.0))) - w;
}

// How far below the end of the dentin, in crown widths (positive in the enamel alone, negative in the dentin), on an
// incisor of the mamelons' form (x across as in mamelonGap). Its three lobes end in round tips, like fingers, at 0.93 of
// the crown; the enamel between them rises in tongues with a round top to 0.75. Measured as a distance, not down the
// crown, so that the boundary is as soft along a tongue's flank as across its top (the lobes' ends drawn as a height
// over the width were soft only where they ran across, and the tongues came out as hard-sided triangles).
float mamelonsEnd(float x, float v, float seed) {
  const float LONG = 1.25; // a central's length over its width: the lobes' tips round on the photograph, not in uv
  float phase = x * 3.0 + 0.11 * sin(x * 7.0 + seed);
  float dx = (phase - floor(phase + 0.5)) / 3.0;
  // The incisal tips end at slightly different depths across a tooth.
  float y = v * LONG, top = (0.75 + 0.02 * sin(11.0 * x + seed)) * LONG;
  float tip = (0.93 + 0.015 * sin(8.5 * x - seed)) * LONG - 0.075;
  float lobes = smoothMin(dentinFinger(dx, y, top, tip), dentinFinger(dx - sign(dx) / 3.0, y, top, tip), 0.03);
  return smoothMin(lobes, y - top, 0.06);
}

// Where the dentin ends in a band's form: a line across the crown a fifth of it up from the edge, rising and falling a
// little and unevenly along it (two octaves of noise, the tooth's own).
float bandEnd(float x, float seed) {
  return 0.8 + 0.055 * (vnoise(vec2(x * 3.5 + seed * 1.7, seed)) - 0.5) + 0.025 * (vnoise(vec2(x * 9.0 - seed, 3.1 + seed)) - 0.5);
}

// The colour turned in CIELAB: a* b* rotated by \`dh\` degrees and \`dc\` C* added along \`dir\`, \`dl\` L* added.
vec3 shiftLab(vec3 lab, float dl, float dc, float dh, vec2 dir) {
  float c = cos(radians(dh)), s = sin(radians(dh));
  vec2 ab = vec2(c * lab.y - s * lab.z, s * lab.y + c * lab.z) + dir * dc;
  return vec3(lab.x + dl, ab);
}

${CROWN_CHARACTER_GLSL}
// What a tooth's class changes in how it is drawn, all in one place: the weights are set per class in
// classLook.ts (CLASS_LOOK, with what each means) and nothing else in main() depends on the class.
${classLookGlsl()}

// Smooth rectangular studio softbox reflection sampled by reflected direction R
float softboxLight(vec3 R, vec2 center, vec2 halfSize, float softness) {
  vec2 d = abs(R.xy - center) - halfSize;
  float dist = length(max(d, vec2(0.0))) + min(max(d.x, d.y), 0.0);
  return (1.0 - smoothstep(-softness, softness, dist)) * smoothstep(0.05, 0.35, R.z);
}

// A small, intense source leaves broken glints on a wet crown.
// Estimate the area carrying specular peaks from the photograph.
// Keep the broad lobe at portrait size, resolving its bright facets
// only when the projected face is large enough to sample them.
float wetFlash(float light, float um, float alongRidge, vec2 seedOffset,
               float fold, float toward, float flashShare, float textureStrength, ClassLook look) {
  float v = vUv.y;
  vec2 uv = vec2(um + 0.04 * sin(v * 5.0 + uToothSeed), 1.2 * alongRidge);
  float density = 95.0;
  float footprint = max(fwidth(uv.x), fwidth(uv.y)) * density;
  float visible = 1.0 - smoothstep(0.7, 1.7, footprint);
  float facet = vnoise(uv * density + seedOffset * 2.3);
  float clusterN = vnoise(uv * vec2(21.0, 15.0) - seedOffset);
  // A glint breaks into streaks along the face's fine striations.
  float streak = vnoise((uv + vec2(0.032 * fold, 0.0)) * vec2(31.0, 7.0) + seedOffset);
  float spark = 0.58 * facet + 0.20 * clusterN + 0.22 * streak;
  // The lower crowns stand upright. The flash still comes from above.
  float convexity = clamp(2.0 * (1.0 - look.lobeGrooves), 0.0, 1.0);
  float centreV = clamp(uHang > 0.0 ? uFlashProfile.x : 1.0 - uFlashProfile.x, 0.18, 0.80);
  centreV += 0.1 * convexity * uHang;
  float peakU = toward * (1.0 + 0.8 * convexity + 0.95 * look.roof);
  peakU += (0.17 * (v - centreV) + 0.027 * fold) * convexity;
  float directional = bell((um - peakU) / mix(0.28, 0.085, convexity));
  float measured = smoothstep(0.03, 0.15, abs(toward));
  light *= mix(1.0, 0.31 + 0.69 * directional, measured);
  float radius = clamp(1.7 * uFlashProfile.y, 0.17, 0.40);
  float pool = bell((v - centreV - 0.04 * sin(uToothSeed * 5.73)) / radius);
  light += directional * pool * (0.055 + 0.31 * clusterN) * measured;
  // A soft secondary return where the broadest face meets the flash.
  light += (1.0 - convexity) * directional * pool * 0.13 * measured;
  light += pool * directional * convexity * 0.23 * measured;
  float band = smoothstep(0.08, 0.4, light) * (0.20 + 0.80 * pool);
  float high = mix(0.72, 0.51, smoothstep(0.08, 0.91, light * pool));
  float shade = 0.092 + 0.079 * footprint;
  float spot = smoothstep(high - shade, high + shade, spark) * band;
  float edgeFilm = smoothstep(0.58, 0.86, v) * (1.0 - smoothstep(0.91, 0.96, v));
  float caught = smoothstep(0.61, 0.89, streak) * smoothstep(0.45, 0.80, facet);
  float wet = light * 0.31 + mix(1.02, 0.71, convexity) * spot
    + 0.235 * caught * edgeFilm * look.incisor;
  return mix(light, wet, flashShare * visible * mix(0.55, 1.0, smoothstep(0.04, 0.30, textureStrength)));
}

void main() {
  vec3 N = normalize(vNormal);
  if (N.z < 0.0) N = -N;
  ClassLook look = classLook();

  // vUv.x in [-0.5, +0.5] across mesiodistal width, vUv.y in [0, 1] zenith -> incisal
  float u = vUv.x;
  float v = vUv.y;

  float seedVar = sin(uToothSeed * 5.73);
  float lobeShift = seedVar * 0.012;

  // 1. Macro-anatomy: 3 labial developmental lobes (mesial, central, distal)
  float lobeScale = uLobeRelief * mix(1.0, 0.32, uIsUserMesh) * look.lobes;
  float lobeBandV = smoothstep(0.14, 0.34, v) * (1.0 - smoothstep(0.84, 0.98, v));
  float lobeBandU = 1.0 - smoothstep(0.32, 0.48, abs(u));
  // The two depressions diverge slightly as they run towards the edge.
  // The grooves stay on the crown when it turns or moves.
  float spread = mix(0.13, 0.17, smoothstep(0.18, 0.86, v));
  float dLeft = (u + spread + lobeShift * sin(4.1 * v + uToothSeed)) / 0.082;
  float dRight = (u - spread + lobeShift * cos(5.3 * v - uToothSeed)) / 0.082;
  float grooveDeriv =
    (-2.0 * dLeft * exp(-dLeft * dLeft) - 2.0 * dRight * exp(-dRight * dRight)) * 0.14;
  float lineAngle = sin(u * 6.2831853) * 0.045;

  // 2. Perikymata: 50–140 µm apart (Dean & Reid 2001), far below a photo's pixel; only on a thumbnail.
  float microBandV = smoothstep(0.08, 0.24, v) * (1.0 - smoothstep(0.74, 0.94, v));
  float wavePhase = v * 52.0 + sin(u * 6.5 + uToothSeed * 3.1) * 0.7;
  float rippleScale = 1.0 - uPhotoMatched;
  float perikymataDeriv = cos(wavePhase) * 0.030 * uMicroTexture * microBandV * rippleScale;
  float fineRipple = sin(v * 104.0 + u * 8.0 + uToothSeed) * 0.012 * uMicroTexture * microBandV * rippleScale;

  N = normalize(vec3(
    N.x + (grooveDeriv + lineAngle) * lobeScale * lobeBandV * lobeBandU,
    N.y + perikymataDeriv + fineRipple,
    N.z
  ));

  float incisorMask = look.incisor;
  float flashShare = uExposedDentition * smoothstep(0.003, 0.025, uFlashProfile.z);
  // Fine relief interrupts the reflected light on a wet face. The long
  // ridges arch over the neck and have a different pitch on each tooth.
  // Remove detail smaller than a pixel before perturbing the reflection.
  float alongRidge = v + 0.10 * u * u + 0.012 * sin(7.0 * u + uToothSeed);
  float rowPitch = 64.0 + 7.0 * seedVar;
  float ridgeVisible = 1.0 - smoothstep(0.44, 1.1, rowPitch * fwidth(alongRidge));
  float textureStrength = clamp(uMicroTexture, 0.0, 1.0) * look.texture;
  vec2 seedOffset = vec2(uToothSeed * 14.18, uToothSeed * 9.01);
  vec2 reliefCoord = vec2(u, alongRidge);
  float fold = vnoise(reliefCoord * vec2(4.0, 11.0) + seedOffset) - 0.5;
  float ridges = (vnoise(reliefCoord * vec2(8.0, rowPitch) + seedOffset) - 0.5) * ridgeVisible;
  float slope = vnoise(reliefCoord * vec2(7.0, 2.8) - seedOffset) - 0.5;
  vec2 wetSlope = vec2(0.07 * slope + 0.025 * fold, 0.09 * fold + 0.12 * ridges)
    * microBandV * (0.12 + 2.15 * textureStrength);

  // 3. The colour of the tooth: enamel of its thickness over a dentin core, over what is behind.
  // The thickness along the line of sight comes from the whole crown (packMesh); the labial
  // enamel from its height above the junction; where the crown is thinner than the enamel on
  // both sides there is no dentin, and the light of the mouth behind comes through.
  float hmm = v * uCrownLengthMm;
  float eLing = enamelAt(hmm) * uLingualScale;
  // The neck: the enamel thins to the junction, and the thinner it is the more of the dentin's
  // colour shows (Jánosi 2024's profile; the "Cervical chroma" control acts on the colour, below).
  float eLab = enamelAt(hmm);
  // The line of sight through the crown is its labio-lingual thickness where the surface faces
  // the camera. Where it turns away (a side wall, the incisal rim) light reaches the eye after
  // travelling inside the tooth along the surface, not across it: there the layer is taken at
  // its depth under the surface (at least 2.5 mm), and at the incisal rim without dentin.
  float grazing = 1.0 - smoothstep(0.22, 0.55, N.z);
  float thickView = max(vThick, 0.05);
  float thick = max(thickView, 2.5 * grazing);
  // How the dentin ends at the edge (uOpal.x, opalescenceTypeOf): in three lobes, the enamel rising between them in
  // tongues (1, the type a crown no hand set has); in a straight line, an even band of enamel below it (4); or, worn, at
  // the edge but for the proximal sides (5). The type is the form of the opalescent zone: without opalescence (where
  // the screen offers no type) the lobes'.
  float opalType = uOpal.y <= 0.0 || uOpal.x < 3.5 ? 1.0 : uOpal.x < 4.5 ? 4.0 : 5.0;
  float lobeU = u + lobeShift * 2.0 + 0.04 * u * uToothMirror;
  float uMes = u * uToothMirror;
  float gap = mamelonGap(opalType < 1.5 ? lobeU : lobeU * uToothMirror, opalType, uToothSeed);
  float notch = uMamelonMm * gap * smoothstep(0.55, 0.9, v) * incisorMask;
  // Where the dentin ends, seen from the front, and below it to the edge the enamel alone: the opalescent zone. The
  // three are told apart by its form, not its strength (at the default strength the five types there were before,
  // three kinds of lobes among them, differed by 0.4 ΔE on average over a central's incisal third): the tongues
  // between the lobes reach up a good quarter of the crown and the lobes' tips nearly to the edge's halo; the band is
  // a fifth of the crown from corner to corner, its top rising and falling a little; the worn type has a rim only. The
  // lobes end round, like fingers, the enamel between them rising in narrower tongues with round tops; every boundary
  // is soft (light spreads in the tooth over about a millimetre), the band's top the softest: a ruled line with a hard
  // top read as painted on.
  float belowLobes = opalType < 1.5
    ? smoothstep(-0.035, 0.065, mamelonsEnd(lobeU, v, uToothSeed))
    : opalType < 4.5 ? smoothstep(-0.085, 0.04, v - bandEnd(uMes, uToothSeed)) : smoothstep(0.93, 1.02, v);
  belowLobes *= incisorMask;
  // Light spreads sideways in the tooth over about a millimetre (the enamel's mean free path),
  // which a layer model has not: the end of the core is softened over that much thickness.
  // Where the dentin core ends short of the surface the tooth is translucent. In most teeth that is the
  // incisal edge; in some the core also stands back over the incisal half of the labial face, in
  // others along the proximal sides (the three patterns of the control). There the core keeps a quarter
  // of its thickness and the enamel takes the rest (our own choice: a core thinned by a fixed depth
  // changed the colour by under one ΔE00, because under the middle of a crown the core is millimetres
  // thick; a quarter lets about a quarter of the mouth behind show, a translucency one sees).
  float overFace = (1.0 - step(0.5, uTranslucencyZone)) * smoothstep(0.35, 0.85, v);
  float upTheSides = step(1.5, uTranslucencyZone) * smoothstep(0.30, 0.48, abs(u)) * smoothstep(0.25, 0.70, v);
  // A worn incisor's enamel is seen alone along its proximal sides (the worn type), up to its middle third; as the
  // type is a form of the opalescent zone, it comes with the opalescence (none at none, in full from the default up).
  upTheSides = max(upTheSides, step(4.5, opalType) * incisorMask * smoothstep(0.30, 0.46, abs(u)) * smoothstep(0.35, 0.75, v)
    * smoothstep(0.0, 0.3, uOpal.y));
  float sharp = mix(thick, thickView, smoothstep(0.80, 0.95, v)) - eLab - eLing - notch;
  float labial = min(eLab, thick);
  float core = min(0.5 * (sharp + sqrt(sharp * sharp + 0.04)), max(thick - labial, 0.0));
  core *= 1.0 - 0.75 * max(overFace, upTheSides);
  // Incisal translucency, the control: the core ends short of the edge over a band that widens and deepens with it.
  // Through the lingual enamel alone it changed almost nothing one could see (3 December 2026). Below the default
  // (0.42) the band all but goes; at full it reaches a quarter of the crown up from the edge.
  // A canine's or a premolar's is a narrow rim at its cusp: no incisor's band (ClassLook.edgeReach).
  float edgeReach = smoothstep(0.3, 1.0, uTranslucency) * look.edgeReach;
  float edgeBand = smoothstep(mix(0.97, 0.75, edgeReach), 1.0, v);
  core *= 1.0 - 0.85 * edgeBand * edgeReach;
  // How much of the mouth behind is seen there. With a core of a quarter of its thickness and the edge's backing
  // mostly the dentin's light (EDGE_LIGHT) the patterns and the control changed a crown by under 1 ΔE over 99 % of
  // it (the audit of 4 December 2026): in a translucent zone the backing is the mouth's more and the core's own
  // backing less. The zone of a pattern is the more translucent the higher the control.
  float zoneSeen = max(overFace, upTheSides) * clamp(0.45 + 0.8 * uTranslucency, 0.0, 1.0);
  float seeThrough = max(edgeBand * edgeReach, zoneSeen);
  float lingual = max(thick - labial - core, 0.0);
  vec3 backLin = uHasBackdrop > 0.5
    ? pow(texture(uBackdrop, (vPhotoPos - uRoi.xy) * uRoi.zw).rgb, vec3(2.0))
    : srgbToLinear(uMouthDark);
  // What is behind, as the photo shows it, taken inside the surface (the inverse of Saunderson's
  // correction), so that a vanishing layer of enamel shows exactly the photo behind it.
  vec3 seenBehind = clamp(backLin / max(uWhite, vec3(1e-3)), vec3(0.0), vec3(0.9));
  vec3 Rb = seenBehind / (0.9425 * 0.334 + 0.666 * seenBehind);
  // Behind the body of a crown is the mouth past its edge in the same column (the lower teeth, the dark), not what the
  // photo has where the old tooth stood (filled from the gum round it, light and pink): a pattern's translucent zone
  // over the face takes that. Lower teeth a little below the edge stand behind it too (the overbite): the lighter of
  // what is just past the edge and a little further.
  vec2 pastEdgeAt = vPhotoPos + normalize(uAxisU) * (1.0 - v) * uFrameLen;
  vec3 pastNear = pow(texture(uBackdrop, (pastEdgeAt + normalize(uAxisU) * 0.04 * uFrameLen - uRoi.xy) * uRoi.zw).rgb, vec3(2.0));
  vec3 pastFar = pow(texture(uBackdrop, (pastEdgeAt + normalize(uAxisU) * 0.14 * uFrameLen - uRoi.xy) * uRoi.zw).rgb, vec3(2.0));
  vec3 pastLin = dot(pastFar, vec3(0.2126, 0.7152, 0.0722)) > dot(pastNear, vec3(0.2126, 0.7152, 0.0722)) ? pastFar : pastNear;
  vec3 pastEdgeBehind = uHasBackdrop > 0.5 ? clamp(pastLin / max(uWhite, vec3(1e-3)), vec3(0.0), vec3(0.9)) : seenBehind;
  // Where the photo itself shows what is behind (the lower teeth, the mouth) that is taken; where the old upper tooth
  // stands (the backdrop's alpha 0: kept or filled from round it, it is not behind the crown) what is past the edge.
  float behindGiven = uHasBackdrop > 0.5 ? texture(uBackdrop, (vPhotoPos - uRoi.xy) * uRoi.zw).a : 1.0;
  pastEdgeBehind = mix(pastEdgeBehind, seenBehind, behindGiven);
  Rb = mix(Rb, pastEdgeBehind / (0.9425 * 0.334 + 0.666 * pastEdgeBehind), zoneSeen);
  // The enamel at the edge is not lit from behind alone: light comes into it sideways from the body
  // of the tooth and from the lower teeth and the tongue behind it. In the photographs of the panel
  // of real smiles (41, 1 December 2026) the incisal fifth of the upper centrals is as light as their
  // middle (median 1.8 L* lighter, b* 0.5 lower); with the dark of the mouth alone behind it the drawn
  // edge came out 7.6 L* darker and 6 b* bluer than its middle. Half of the backing is the dentin's.
  Rb = mix(Rb, uDentinInf, EDGE_LIGHT * (1.0 - 0.75 * seeThrough));
  vec3 kd = uDentinS * (1.0 - uDentinInf) * (1.0 - uDentinInf) / (2.0 * max(uDentinInf, vec3(1e-3)));
  // Under a thick core the mouth no longer shows: more dentin and the pulp are behind (dentinBackingShare).
  float share = (1.0 - exp(-core / 0.8)) * (1.0 - 0.7 * seeThrough);
  vec3 behindCore = mix(kmLayer(uEnamelK, uEnamelS, lingual, Rb), uDentinInf, share);
  vec3 inner = kmLayer(uEnamelK, uEnamelS, labial, kmLayer(kd, vec3(uDentinS), core, behindCore));
  vec3 refl = saunderson(clamp(inner, vec3(0.0), vec3(0.999))) * (1.0 + seedVar * 0.006);
  // The enamel without dentin behind it: at the incisal edge and between the lobes; nearly none over the body.
  float enamelAlone = exp(-core / 0.7);
  // The neck: the cervical third keeps the hue of the crown's own middle third and
  // takes a little more of its chroma — dentin showing through thinner enamel, yellow to yellow-orange as on a
  // real tooth's neck — and never a red, pink or peach shift (no such red is seen
  // near the gum in a mouth). Before, the chromaticity raised to a
  // power (up to 3.6 on a central) and the gum's colour mixed in turned the band 13–16° towards red and +4…13 C*
  // over the middle on every step of the ladder. The middle third is the enamel of the middle over the dentin
  // solved for this shade (solveDentin): its hue is the tooth's.
  vec3 midRefl = saunderson(kmLayer(uEnamelK, uEnamelS, 0.95, uDentinInf));
  vec3 midLab = linToLab(midRefl);
  float midC = length(midLab.yz);
  vec2 midDir = midC > 1e-3 ? midLab.yz / midC : vec2(0.0, 1.0);
  vec2 midHue = midDir;
  // The cervical third is a key of its own against the middle (uCervical, uCervicalChroma): how much lighter, how much
  // more chroma, how far turned towards orange, at the junction, fading over the cervical third. Its default is the
  // natural central's (1.8 L* lighter, about 0.7 of the middle's chroma more, 8° towards orange). Its chroma: 0.7 of
  // the middle's and 1.5 C*, at most 7, at "Cervical chroma" 50 % (0 % none, 100 % twice as much; with a canine's share
  // at most 10: up to 10 at 50 % a warm step's neck read peach). (Before, a third of
  // the middle's and 1.5, at most 6, turned 6°: the drawn necks stood 2.1 C* over their middle on real photographs
  // where the person's own stood 5.3, and 1.6 L* darker than theirs.)
  float neckAllow = min(10.0, min(7.0, 0.7 * midC + 1.5) * clamp(uCervicalChroma, 0.0, 1.0) / 0.5 * look.neckChroma);
  // Over the cervical third, softly: ended at 3.5 mm the neck's colour read as a band with an edge (a canine's most).
  float neckBand = 1.0 - smoothstep(0.5, 4.2, hmm);
  float neckHold = 1.0 - smoothstep(3.0, 4.8, hmm);
  vec3 hereLab = linToLab(refl);
  // Dentin through thin enamel is more orange than the middle (yellow-orange, never red): without it a darker neck at
  // the middle's hue read khaki-olive on Warm. The turn's sign: negative towards orange.
  float neckTurn = radians(-uCervical.y * look.neckTurn) * neckBand;
  midDir = mat2(cos(neckTurn), -sin(neckTurn), sin(neckTurn), cos(neckTurn)) * midDir;
  float neckL = hereLab.x + (midLab.x + uCervical.x + look.neckLightness - hereLab.x) * (1.0 - smoothstep(0.5, 3.5, hmm));
  vec3 neckLab = vec3(neckL, midDir * (midC + neckAllow * neckBand));
  refl = mix(refl, labToLin(neckLab), neckHold);

  // The incisal third: its translucency (the layers above) darkens it before the mouth; its key adds to that.
  float incisalW = smoothstep(0.55, 0.85, v);
  if (incisalW > 0.0) refl = labToLin(shiftLab(linToLab(refl), uIncisal.x * incisalW, uIncisal.y * incisalW, uIncisal.z * incisalW, midHue));

  // What shows through the body by thirds: the cervical and middle thirds let through 0.17 and 0.44 of what the
  // incisal edge does (a natural central over a white and a black backing, ΔE 3 / 7.6 / 17.3). The colour is set
  // against the dark of the mouth, so before it nothing changes; before something lighter (the lower teeth) the
  // body is lighter and warmer (light through dentin comes back amber), never by more than 1.5 L* either way: a
  // translucency that greys the middle third reads as a grey crown.
  // What is behind the body is what the photo shows behind the crown's edge in the same column (the lower teeth, the
  // dark of the mouth): over the body itself the photo has only the old tooth, and what is carried in there from
  // round it (the gum above) is no backing.
  {
    float tProf = mix(0.17, 0.44, smoothstep(0.25, 0.5, v)) * (1.0 - smoothstep(0.62, 0.82, v));
    float tScale = clamp(uTranslucency / 0.44, 0.0, 2.0);
    vec2 pastEdge = vPhotoPos + normalize(uAxisU) * ((1.0 - v) + 0.04) * uFrameLen;
    vec3 bodyBehind = clamp(pow(texture(uBackdrop, (pastEdge - uRoi.xy) * uRoi.zw).rgb, vec3(2.0)) / max(uWhite, vec3(1e-3)), vec3(0.0), vec3(0.9));
    vec3 refBehind = clamp(srgbToLinear(uMouthDark) / max(uWhite, vec3(1e-3)), vec3(0.0), vec3(0.9));
    float lift = dot(bodyBehind - refBehind, vec3(0.2126, 0.7152, 0.0722));
    float dl = clamp(8.0 * tProf * tScale * lift * uHasBackdrop, -1.5, 1.5);
    if (abs(dl) > 1e-3) refl = labToLin(shiftLab(linToLab(refl), dl, 0.9 * max(dl, 0.0), 0.0, midHue));
  }

  // Characterisations, under the enamel (less is more: none unless set): crownCharacter.ts.
  float crackSheen;
  refl = characterise(refl, uMes, v, gap, opalType, incisorMask, look.barrel + look.columns, crackSheen);

  // Opalescence: the enamel alone, blue before the dark of the mouth and amber before something light. On an incisor
  // in its incisal zone (between the lobes most), or only along its proximal sides (the worn type); on a canine or a
  // premolar only at the tip of its cusp, never as a band.
  {
    // A lateral rounds in toward the tip. Carry the opalescent sides
    // far enough in to survive the roll-off and the photograph's blur.
    float incisalZone = opalType > 4.5
      ? smoothstep(0.255, 0.42, abs(u)) * smoothstep(0.35, 0.8, v) + 0.25 * smoothstep(0.95, 0.99, v)
      : belowLobes * mix(0.65, 1.0, smoothstep(0.74, 0.97, v)); // the deeper the enamel alone, the more it shows
    float cuspTip = bell((uMes - look.ridgeU) / 0.15) * smoothstep(0.8, 0.96, v) * 0.8;
    float zone = mix(cuspTip, incisalZone, incisorMask);
    // Faint at the default (less is more), in full only towards the top of the control; at the default a faint blue
    // more than a grey (at 1.7 and −7 L* the zone's form was seen only from about 70 %, and as grey-blue triangles).
    // Within an incisor's tongues or band the zone's own form decides, not the core left under it: that followed the
    // mesh's thickness and broke the band into blotches.
    float alone = opalType > 4.5 ? enamelAlone : max(enamelAlone, incisalZone * incisorMask);
    float opal = pow(clamp(uOpal.y, 0.0, 1.0), mix(1.0, 1.4, incisorMask)) * zone * mix(mix(0.4, 0.7, incisorMask), 1.0, alone);
    if (opal > 0.0) {
      // Before what is past the edge (in the opalescent zone above it, the old tooth's place is no backing).
      float amber = smoothstep(0.2, 0.5, dot(mix(seenBehind, pastEdgeBehind, incisorMask), vec3(0.2126, 0.7152, 0.0722)));
      vec3 lab = linToLab(refl);
      refl = labToLin(lab + opal * mix(vec3(-4.5, -2.5, -16.0), vec3(0.0, 3.0, 9.0), amber));
    }
  }

  // The halo: an opaque rim along the incisal edge, the colour of the middle third's dentin a little lighter (never
  // white), 2–5 % of the crown's height, continuing down the proximal edges and fading to their middle third; on an
  // adult its appendices reach up between the opalescent zone to the mamelons. A worn edge has instead a light rim
  // (the cut end of the enamel seen from the front). Being opaque, neither thins to the edge as the enamel does (the
  // incisal darkening of the light below passes them by: under it a full halo was 1–2 px of a barely lighter line).
  // A stronger halo is also a little wider. Its appendices stand under the lobes' tips, from the halo up across the
  // opalescent zone to the dentin (spikes of 6 % of the crown's height before, inside the lobes, showed nowhere).
  float haloSeen = 0.0;
  {
    float haloAmount = clamp(uHalo.x, 0.0, 1.0);
    float rimV = smoothstep(mix(0.95, 0.915, haloAmount) + haloWobble(uMes), 0.985, v);
    vec3 meshN = normalize(vNormal);
    float rimN = (1.0 - smoothstep(0.25, 0.6, abs(meshN.z))) * smoothstep(0.5, 0.85, v);
    float rim = max(rimV, rimN * smoothstep(0.3, 0.45, abs(u)));
    float spikes = clamp(uHalo.y, 0.0, 1.0) * smoothstep(0.35, 0.8, pow(1.0 - gap, 2.0)) * belowLobes * step(opalType, 3.5) * incisorMask;
    float haloClass = mix(0.35 * look.edgeReach, 1.0, incisorMask);
    float halo = max(haloAmount * rim, mix(0.55, 1.0, haloAmount) * spikes) * haloClass;
    if (halo > 0.0) refl = mix(refl, labToLin(midLab + vec3(5.0, 0.0, 0.0)), 0.85 * halo);
    float worn = clamp(uHalo.z, 0.0, 1.0) * smoothstep(0.9, 0.975, v) * haloClass;
    if (worn > 0.0) {
      vec3 lab = linToLab(refl);
      refl = mix(refl, labToLin(vec3(max(lab.x, midLab.x) + 5.0, midLab.yz * 0.55)), 0.85 * worn);
    }
    haloSeen = clamp(max(halo, worn), 0.0, 1.0);
  }

  // 4. Anatomical Ambient Occlusion: crisp interproximal separation without dark outlines
  float sulcusAo = mix(0.84, 1.0, smoothstep(0.0, 0.14, v));
  float edgeProx = smoothstep(0.34, 0.50, abs(u));
  float interproxAo = mix(1.0, mix(0.78, 0.64, uPhotoMatched), edgeProx * edgeProx);
  float embrasureAo = mix(1.0, 0.90, edgeProx * (1.0 - smoothstep(0.04, 0.44, v)));
  float grooveDepth = exp(-dLeft * dLeft) + exp(-dRight * dRight);
  float lobeAo = 1.0 - grooveDepth * 0.038 * lobeScale * lobeBandV * lobeBandU;
  float ao = sulcusAo * interproxAo * embrasureAo * lobeAo;

  vec3 V = vec3(0.0, 0.0, 1.0);
  vec3 color;
  float specShare = 0.0; // the share of the light's mirror image in the colour (a retracted photograph)

  if (uPhotoMatched < 0.5) {
    // Studio thumbnails: key and fill over the layered colour, a softbox mirrored in the wet surface.
    vec3 Lkey = normalize(vec3(vec2(uKeyX, 0.46) * uHang, 0.82));
    vec3 Lfill = normalize(vec3(vec2(-uKeyX * 0.82 - 0.14, 0.10) * uHang, 0.86));
    float wrapKey = clamp((dot(N, Lkey) + 0.20) / 1.20, 0.0, 1.0);
    float wrapFill = clamp((dot(N, Lfill) + 0.28) / 1.28, 0.0, 1.0);
    vec3 albedo = refl * uWhite;
    float keyLight = 0.15 + 0.70 * wrapKey + 0.22 * wrapFill;
    vec3 diffuse = albedo * ao * mix(keyLight, 0.85, look.roof * 0.25);
    vec3 R = reflect(-V, normalize(N + vec3(wetSlope, 0.0)));
    float fres = 0.03 + 0.97 * pow(1.0 - max(0.0, dot(N, V)), 5.0);
    float gloss = clamp(uGloss, 0.0, 1.0);
    float soft = mix(0.25, 0.075, gloss);
    float keyBox = softboxLight(R, vec2(uKeyX * 0.72, 0.22) * uHang, vec2(0.12, 0.28), soft);
    float fillBox = softboxLight(R, vec2(-uKeyX * 0.65 - 0.18, 0.16) * uHang, vec2(0.09, 0.19), soft * 1.35);
    float specMask = smoothstep(0.06, 0.22, v) * (1.0 - edgeProx * 0.58);
    vec3 specular = vec3(1.0, 0.992, 0.975) * (keyBox * 0.43 + fillBox * 0.15) * (0.45 + 0.65 * gloss) * min(4.0, fres / 0.03) * 0.5 * specMask;
    color = (diffuse) * uLightTint * uExposure + specular * uExposure * uHighlightStrength;
  } else {
    // The face as its line angles shape it, in the crown's own frame (um across its own width, mesial positive):
    // between the two lines a face that reflects the light (flat, an arc, a roof or a barrel by its class), outside
    // them the proximal slopes turning away to the outline. The lines stand in from the outline by the class's insets,
    // scaled by the width control; they converge to the neck, run parallel or bow out by the taper control; their turn
    // is crisp at the edge and soft at the neck (the cervical ridge rounds them), crisper by the sharpness control.
    float lineShift = (clamp(uLineAngleWidth, 0.0, 1.0) - 0.5) * 0.16;
    float lineU = clamp(look.contactU + lineShift, 0.14, 0.41);
    float absU = abs(u);
    float um = u * uToothMirror;
    float widen = (clamp(uLineAngleWidth, 0.0, 1.0) - 0.5) * 2.0;
    float insetScale = 1.0 - 0.5 * widen;
    float taper = clamp(uLineAngleTaper, -1.0, 1.0);
    float along = taper >= 0.0
      ? 1.0 + taper * 1.6 * (0.5 - v)
      : 1.0 - taper * (1.4 * pow(abs(v - 0.5) * 2.0, 2.0) - 0.35);
    float insetM = look.insetM * insetScale * max(along, 0.15);
    float insetD = look.insetD * insetScale * max(along, 0.15);
    float lineM = 0.5 - insetM;
    float lineD = -0.5 + insetD;
    float sharpEff = clamp(uLineAngleSharpness, 0.0, 1.0) * look.lineSharp;
    float tw = mix(mix(0.22, 0.08, sharpEff), mix(0.10, 0.025, sharpEff), smoothstep(0.1, 0.9, v));
    // A barrel's convexity is centred on its ridge.
    float faceMid = mix(0.5 * (lineM + lineD), look.ridgeU, look.barrel);
    float faceHalf = max(0.05, 0.5 * (lineM - lineD));
    float xi = clamp((um - faceMid) / faceHalf, -1.4, 1.4);
    // Between the lines: the class's cross-section, N.x mesial positive.
    float nxFace = look.faceCurve * xi;
    // A canine's roof: a mesial slope turned 18–25° mesially and a distal one 25–40° distally, steeper to the neck,
    // rounded into each other over the ridge (not a crease: the ridge is a broad lobe, its light a soft band).
    float ridgeD = um - look.ridgeU;
    float roofS = tanh(ridgeD / max(0.02, look.ridgeSoft) * 1.6);
    nxFace += look.roof * (roofS > 0.0 ? 0.32 * roofS : mix(0.64, 0.46, v) * roofS);
    // A molar's two buccal cusps, each convex, the buccal groove between them a little mesial of the middle.
    float colD = um - 0.04;
    float colC = colD - sign(colD) * 0.23 * smoothstep(0.0, 0.05, abs(colD));
    nxFace = mix(nxFace, 0.32 * clamp(colC / 0.2, -1.0, 1.0) + 0.5 * look.faceCurve * xi, look.columns);
    // Outside the lines the proximal slopes, turned nearly side-on at the outline.
    float outM = smoothstep(-tw, tw, um - lineM);
    float outD = smoothstep(-tw, tw, lineD - um);
    float nxModel = mix(mix(nxFace, 0.97, outM), -0.97, outD);
    float nzModel = sqrt(max(1.0 - nxModel * nxModel, 0.0));
    // Seen turned along the arch as the mesh is lit (its distal side away from the lens).
    float faceCos = cos(uFaceTurn), faceSin = sin(uFaceTurn);
    vec2 modelXZ = vec2((nxModel * faceCos - nzModel * faceSin) * uToothMirror, nxModel * faceSin + nzModel * faceCos);
    float incisorLobes = grooveDeriv * look.lobeGrooves * (0.65 + 0.55 * uLobeRelief);
    float nyPlane = (1.0 - smoothstep(0.0, 0.34, v)) * look.neckTilt - smoothstep(0.66, 1.0, v) * look.edgeTilt;
    // Library crowns carry their own relief; the sculpt is kept light on them, and on a retracted photograph the face
    // takes the class's share of the model (a canine's own labial ridge, lit at the arch's whole turn, read as a fold
    // of paper down its middle: the model's roof rounds it).
    float sculptWeight = mix(0.86, 0.14, uIsUserMesh);
    float modelW = mix(0.86, mix(0.14, look.model, uExposedDentition), uIsUserMesh) * mix(max(outM, outD), 1.0, look.modelFace);
    // Taken as angles across the tooth: where the mesh faces away past 90° (a canine's distal slope lit at the arch's
    // whole turn) its normal was turned back to the lens above, and mixed as a vector it pulled the slope back into the
    // light along a bright seam.
    vec2 meshXZ = vNormal.z < 0.0 ? -N.xz : N.xz;
    float faceAngle = mix(clamp(atan(meshXZ.x, meshXZ.y), -2.6, 2.6), atan(modelXZ.x, modelXZ.y), modelW);
    vec2 faceXZ = vec2(sin(faceAngle), cos(faceAngle)) * length(N.xz);
    vec3 Nphoto = normalize(vec3(
      faceXZ.x + incisorLobes * lobeBandV * lobeBandU * sculptWeight,
      N.y + nyPlane * sculptWeight,
      // A crown's face turns away late and softly toward its proximal silhouette: on real photographs the
      // person's own centrals are 10 L* under the face's middle 0.25 mm from the proximal edge and 7.5 at 0.5 mm; with the
      // normal free to lie down to 0.28 ours were 18 and 13 there (the contact's dip 4 L* deeper and 0.4 mm
      // wider than theirs, the "pill" look). On a retracted photograph the incisors' normal keeps more of the face
      // (0.8 made the front four's contact 2.7 L* shallower than the real ones and the lateral-canine one 4 L*: 0.7).
      // A canine or a premolar stands turned along the arch: its distal half turns from the light as it does.
      max(mix(0.28, look.normalFloor, uExposedDentition), max(faceXZ.y, 0.0))
    ));
    // A side tooth keeps its turn along the arch but not the steep upward face of its junction: where its neck is
    // carried up to the gum the library crown's own normals there face the gum, and the band read as a grey collar.
    float tiltMost = mix(1.0, look.tiltMost, uExposedDentition);
    Nphoto = normalize(vec3(Nphoto.x, clamp(Nphoto.y, -tiltMost, tiltMost), Nphoto.z));

    vec3 body = refl * uWhite;

    // The cervical third takes on the gingiva over this tooth: its light comes through the gum into the root
    // and out through the thin enamel at the neck, and off the gum onto the surface (Miyata 1992 in vivo;
    // Wang 2013 in vitro: ΔE*ab 5.8 / 2.8 / 1.8 over the three bands of the cervical third, mostly in L* and
    // a*, the neck following the gum's lightness and redness). uGumColor is the marginal gum over this tooth
    // in the photo (marginalGumOf), so a pigmented or dark gum gives a darker neck by itself. Its share falls
    // off with the distance from the margin over about 1.5 mm (the literature write-up of 1 December),
    // through the cervical third (to 3.5 mm), not cut at ~1.2 mm.
    // Where the photo gives the person's own neck light (uNeckLight, below), that already holds the neck's
    // darkening and the gum gives the colour alone; otherwise its lightness too. Checked against the neck
    // minus the middle of the person's own centrals and laterals on ten real photographs (own Δa*
    // +2.6 to +5.3; with a share of 0.25 in colour and lightness the drawn neck was darker than theirs by
    // 1.5 L* and still 1.6 a* less red; 0.45 in colour alone).
    // The gum's light only, not its colour: its redness on the neck reads as a red that is not in the mouth. A dark or pigmented gum still darkens the neck where the photo does
    // not give the person's own neck light.
    vec3 gumLin = srgbToLinear(uGumColor);
    float gumProfile = exp(-hmm / 1.5) * (1.0 - smoothstep(2.5, 3.5, hmm));
    vec3 LUMA_N = vec3(0.2126, 0.7152, 0.0722);
    float neckKnown = 1.0 - step(0.999, uNeckLight);
    float lumNeck = mix(dot(body, LUMA_N), dot(gumLin, LUMA_N), 0.25 * gumProfile * (1.0 - neckKnown));
    body *= lumNeck / max(dot(body, LUMA_N), 1e-5);

    // A veneer is a thin shell of ceramic over the tooth that is there, and
    // that tooth shows through it: most at the neck, where the shell is
    // thinnest (0.3 mm), least towards the edge (0.7 mm).
    //
    // How much of the backing is seen is the Kubelka–Munk answer (Kubelka,
    // J Opt Soc Am 1948;38:448) for a weakly absorbing ceramic, to first
    // order about an ordinary tooth: with scattering 2.6 per mm, our own
    // choice, which gives half a millimetre a contrast ratio of 0.6 as
    // translucent glass-ceramics have, a change of the backing passes 0.56
    // through 0.3 mm, 0.40 through 0.5 mm and 0.28 through 0.7 mm. The
    // chosen shade is what the shell looks like half a millimetre thick over
    // a tooth of average natural colour; over a darker, yellower or greyer
    // tooth it is darker, yellower or greyer by that share.
    if (uVeneer > 0.5) {
      vec3 backing = texture(uSubstrate, (vPhotoPos - uRoi.xy) * uRoi.zw).rgb;
      backing *= backing;
      const float SEEN_AT_HALF_MM = 0.40;
      vec3 ceramic = max((body / uWhite - SEEN_AT_HALF_MM * uVeneerReference) / (1.0 - SEEN_AT_HALF_MM), vec3(0.02));
      float shellMm = mix(0.30, 0.70, smoothstep(0.04, 0.96, v));
      float seen = 0.94 * exp(-shellMm / 0.58);
      body = mix(ceramic, backing, seen) * uWhite;
    }

    // Directional key/fill on the form, normalised so that a surface facing the camera is lit
    // exactly as the white was measured: the middle third then shows the shade.
    // A retracted close-up is lit by a flash at the lens: the key comes from the camera.
    vec3 Lp = normalize(mix(vec3(vec2(uKeyX * 0.78, 0.30) * uHang, 0.92), vec3(vec2(uKeyX * 0.2, 0.08) * uHang, 1.0), uExposedDentition));
    vec3 Lf = normalize(vec3(vec2(-uKeyX * 0.52, -0.16) * uHang, 0.90));
    // Under a flash at the lens a tooth is lit almost as a matte solid: little of the light wraps round it.
    float wrap = mix(0.20, 0.12, uExposedDentition);
    float falloff = mix(1.18, 1.28, uExposedDentition);
    float wrapKey = pow(clamp((dot(Nphoto, Lp) + wrap) / (1.0 + wrap), 0.0, 1.0), falloff);
    float wrapFill = clamp((dot(Nphoto, Lf) + 0.24) / 1.24, 0.0, 1.0);
    float wrapKeyRef = pow(clamp((Lp.z + wrap) / (1.0 + wrap), 0.0, 1.0), falloff);
    float wrapFillRef = clamp((Lf.z + 0.24) / 1.24, 0.0, 1.0);

    float prox = smoothstep(lineU + 0.04, 0.50, absU);
    // Where two crowns meet, the contact itself: a narrow darker line, the light lost in the embrasure
    // between them (the drawn row read as one surface without it; a dentist's eye finds each tooth by it).
    // On real photographs a contact at mid-height is about 16 L* below the enamel a millimetre away and
    // 7 L* at 0.4 mm (ours were 23 and 15: the line and the roll-off were both too dark).
    // On a retracted photograph the contact's shade is drawn from the row's geometry, cast by the nearer crown
    // on the further (shapeJoints): here only a little of each crown's own turning away.
    // On a retracted photograph the contact's own dark is narrow: the last 1.5 % of the crown's width (about
    // 0.13 mm on a central) — with the face flatter to the edge, the contact keeps the person's depth but not
    // the width (real ones 0.78 mm at half depth; a broad dark core gave 1.20).
    float contactLine = mix(1.0, mix(0.90, 0.80, uExposedDentition), smoothstep(mix(0.465, 0.485, uExposedDentition), 0.50, absU) * smoothstep(0.02, 0.15, v));
    float contactShade = mix(1.0, mix(0.94, 0.98, uExposedDentition), prox * prox) * contactLine;
    float papillaPocket = mix(1.0, 0.92, prox * (1.0 - smoothstep(0.02, 0.22, v)));
    // The margin curves down at the papilla. Its soft falloff at the
    // shoulders is visible beyond the narrow contact shadow itself.
    float fromMargin = v - 0.23 * smoothstep(0.16, 0.50, absU);
    float sulcusShade = mix(0.84, 1.0, smoothstep(-0.03, 0.17, fromMargin));
    // A textured crown has a narrower, darker cleft between its lobes
    // even where a head-on reflection would otherwise flatten the face.
    float reliefDepth = 0.008 + 0.19 * uLobeRelief * uLobeRelief;
    float grooveShade = 1.0 - grooveDepth * reliefDepth * lobeBandV * lobeBandU * look.lobeGrooves;

    // What is turned away from the light, or tucked between two crowns, is
    // lit by the mouth itself: lips, gingiva and tongue send back their own
    // colour. Shade on a tooth in a mouth is therefore warm, never grey: it
    // loses light, not chroma. How warm is read from the photo's own enamel
    // (its shade against its lit half, PhotoLighting.shadeColour): the
    // colour at a share s of the light is the lit colour times s^(1 + β),
    // brought back to the luminance s.
    const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
    // A retracted close-up is lit by the flash almost alone: the cheeks are held away and send little
    // back, so a surface turned from the camera falls off as it does on the photo's own canines.
    float directW = mix(0.58, 0.62, uExposedDentition);
    float ambientW = mix(0.30, 0.31, uExposedDentition);
    float ambient = ambientW + mix(0.16, 0.11, uExposedDentition) * wrapFill;
    float direct = directW * wrapKey;
    float litRef = directW * wrapKeyRef + ambientW + mix(0.16, 0.11, uExposedDentition) * wrapFillRef;
    // Concave lines: two shallow troughs beside the ridge's cervical bulge, from the ends of the cusp's slopes down to
    // the proximal outline over the cervical half; the distal one deeper (its lobe is the smaller).
    float cvAt = mix(0.43, 0.27, clamp((v - 0.15) / 0.6, 0.0, 1.0));
    float cvBand = smoothstep(0.1, 0.24, v) * (1.0 - smoothstep(0.6, 0.8, v));
    float cvM = bell((um - look.ridgeU - cvAt) / 0.05);
    float cvD = bell((um - look.ridgeU + cvAt) / 0.05);
    float concaveShade = 1.0 - look.concave * cvBand * (0.07 * cvM + 0.11 * cvD);
    float hidden = contactShade * papillaPocket * sulcusShade * grooveShade * concaveShade;
    // The translucent apron between the dentin tips picks up fine
    // ridges most clearly in a sharp flash. Their drift follows the lobes
    // and shortens at the more opaque rim.
    vec2 apron = reliefCoord + vec2(0.023 * sin(5.0 * v + uToothSeed) + 0.015 * fold, 0.0);
    float rods = vnoise(apron * vec2(23.0, 6.0) + seedOffset) - 0.5;
    float strands = vnoise(apron * vec2(58.0, 17.0) - seedOffset) - 0.5;
    float incisalRelief = smoothstep(0.45, 0.84, v) * ridgeVisible * incisorMask;
    hidden *= 1.0 + (0.11 * slope + 0.055 * fold) * textureStrength * microBandV;
    float reliefSeen = incisalRelief * (0.45 + textureStrength) * (1.0 - 0.8 * haloSeen);
    float clearApron = flashShare * smoothstep(0.0, 0.48, uTranslucency);
    hidden *= 1.0 + (0.08 * rods + 0.055 * strands) * reliefSeen * (1.0 + 1.65 * clearApron);
    hidden *= 1.0 + 0.18 * haloSeen * smoothstep(0.94, 0.99, v) * flashShare;
    hidden *= 1.0 - 0.09 * smoothstep(0.29, 0.5, absU) * look.incisor;
    // Flash on the canine falls away from the rounded labial ridge,
    // diminishing toward the buccal corridor and the worn cusp.
    float ridgeLoss = 0.12 * smoothstep(0.05, 0.42, abs(um - look.ridgeU))
      + 0.09 * smoothstep(0.63, 0.94, v);
    hidden *= 1.0 - ridgeLoss * flashShare * look.roof;
    // A canine has no incisor apron, but its ridge still carries vertical
    // relief. Restrict the extra breakup to resolved, flash-lit surfaces.
    float canineFlash = look.roof * flashShare * ridgeVisible;
    hidden *= 1.0 + canineFlash * textureStrength * (0.15 * rods + 0.12 * strands) * microBandV;
    hidden *= 1.0 - 0.075 * smoothstep(0.65, 0.94, v) * look.incisor * (1.0 - haloSeen);
    float lit = (direct + ambient) / litRef;
    // Towards the neck the person's own teeth take less light (the lip and the gingiva above, the crown
    // turning in): read from their teeth under the crowns (PhotoLighting.neckLight), over the cervical third.
    // (Discounting the sulcus shade, as before, left the drawn neck at half the person's drop: 2.4 L* against 4.8.)
    float neckShare = min(1.0, 1.3 * (1.0 - smoothstep(0.05, 0.45, v)));
    // A canine and the teeth behind it take the neck light read on the person's own canines (crownRender.ts). Taken
    // twice on a retracted photograph, as was once meant for a canine (ten real photographs: −1.8 L* neck against
    // middle drawn, their own −4.7), its neck read as a grey collar once it was drawn as a canine at all.
    float neckLight = max(0.5, 1.0 - neckShare * max(0.0, 1.0 - uNeckLight));
    float shadeShare = clamp(lit * hidden * neckLight, 0.05, 1.0);
    vec3 warmth = pow(vec3(shadeShare), uShadeColour * look.slopeWarm);
    warmth /= max(dot(body * warmth, LUMA) / max(dot(body, LUMA), 1e-4), 1e-3);
    vec3 lightRgb = lit * hidden * neckLight * warmth;
    // The incisal third of an incisor before the dark of an open mouth: darker than the middle by as much as
    // the person's own incisors are there (uEdgeLight; real centrals −4.5 L*, the chosen reference −3.2;
    // ours were +1.7), along the long axis with a soft boundary waved like mamelons, so it reads as enamel
    // thinning to the edge and not as a band; nothing where the person's own edge shows none. The light
    // only: the colour stays the crown's (the dark of the mouth shown through it drew a grey-blue band).
    float mamelonWave = (0.035 * sin(u * 18.85 + uToothSeed) + 0.02 * sin(u * 37.7 + 2.0 * uToothSeed)) * incisorMask;
    // A canine's cusp thins to its edge as an incisor's does, a little less; a premolar's buccal cusp does not.
    float edgeShare = smoothstep(0.55, 0.84, v + mamelonWave) * look.edgeDark;
    lightRgb *= 1.0 - edgeShare * max(0.0, 1.0 - uEdgeLight) * (1.0 - haloSeen);
    // The photograph a shade is read from already holds its highlights in what was read, and the colour of a
    // crown is its shade; so the broad sheen a crown carries on a retracted photograph (below) is taken out of
    // its body first, and the face's mean stays the shade (a crown in a shade picked from the person's own
    // tooth no lighter than that tooth, colour.pw.ts). SHEEN_SHARE is the mean of that sheen over a central's
    // face against its body, measured: laid without it the picked crown came out 4.4 L* lighter (≈ 9 % of
    // its luminance at L* 85; with 0.09 taken out, 1.8 L* lighter still).
    // Only for a shade that was chosen (picked or from the ladder): the default on a photograph alone is set
    // against the person's own teeth as the photo shows them, sheen and all, and keeps its lightness (taken
    // out there too, the default crowns stood 5 L* darker than the accepted front colour).
    // On a portrait the sheen is laid as on a retracted photograph (below), as strong as the portrait's own teeth
    // show it, so that share comes out of the body there always: the crowns' mean stays where their shade puts it.
    // Where a flash is measured its broken core is on top of the
    // automatic shade too. Preserve some room for it in the diffuse body.
    float reserve = max(uShadeChosen, (0.4 + 0.22 * look.roof) * flashShare);
    color = body * lightRgb * (1.0 - SHEEN_SHARE * mix(uHighlightShare >= 0.0 ? clamp(uHighlightShare / 0.08, 0.15, 1.0) : 1.0, reserve, uExposedDentition));
    // The neck holds the hue the person's own necks have on this photograph: the gum's light and the neck's
    // saturation together turned it toward red where their gum is red (photo 03: neck h 57° against their 68°,
    // a* 3 over theirs — read as peach-orange). Its lightness and chroma kept, its hue turned toward theirs over
    // the cervical third.
    // (colour, 2 December 2026) No more: the person's own neck band on a photograph carries their gum's red, and
    // turned toward it the drawn neck read red. The neck keeps the crown's own hue (below and step 3).
    // The neck as lit (colour): the shade's warming in shadow and the neck's own darkening turned the cervical
    // band toward red. Over the cervical third its hue stays within 2° redder and 2.5° (a side tooth's 5°) yellower than the crown's
    // middle third under the same light turned as its cervical key turns it (uCervical.y), and its chroma at most what step 3
    // gives it over the middle's.
    {
      vec3 midSeen = midRefl * uWhite;
      vec3 lab = linToLab(color);
      vec3 ref = linToLab(midSeen * dot(color, LUMA) / max(dot(midSeen, LUMA), 1e-5));
      float c = length(lab.yz), refC = length(ref.yz);
      float h = atan(lab.z, lab.y), refH = atan(ref.z, ref.y);
      float toH = refH + radians(uCervical.y * look.neckTurn) * neckBand;
      float dh = clamp(atan(sin(h - toH), cos(h - toH)), radians(-2.0), radians(mix(2.5, 5.0, look.shadeWarm)));
      // A side tooth's neck in shade keeps the chroma its shade gives it (its hue is held all the same): capped at
      // the middle's colour darkened, the canines' necks read as a grey collar on pale shades.
      float held = mix(min(c, refC + neckAllow * neckBand + 0.5), c, look.shadeWarm);
      vec3 kept = vec3(lab.x, held * cos(toH + dh), held * sin(toH + dh));
      color = mix(color, labToLin(kept), neckHold);
    }
    // Towards a contact the proximal enamel turns from the light and takes the colour of what it faces (the
    // neighbour, the gum): warmer and more saturated over a visible width (at mid-height on real
    // photographs a* +12, b* +13 against the enamel a millimetre away; the chosen reference b* +16; ours
    // +7 and +6; at 1.1 the crowns took orange rims, a* +22, and 0.4 looked peach). Its own colour raised to a power there, its
    // lightness kept.
    // So does a face turned from the flash along the arch (a canine's distal slope, a premolar's distal half): with
    // the incisors' face held frontal only they were turned, and lit lower in their own colour the side teeth's
    // distal halves read blue-grey beside the warm shade of the person's own.
    float turnedAway = 1.0 - smoothstep(0.45, 0.9, Nphoto.z);
    float proxSat = 0.28 * max(prox * prox, 0.2 * turnedAway * look.slopeWarm) * uExposedDentition;
    vec3 chromaP = max(color / max(dot(color, LUMA), 1e-4), vec3(1e-3));
    vec3 satP = color * pow(chromaP, vec3(proxSat));
    color = satP * dot(color, LUMA) / max(dot(satP, LUMA), 1e-5);

    // The wet surface: a saliva film 0.07–0.10 mm thick (Collins & Dawes, J Dent Res 1987;66:1300)
    // mirrors the light, 2.0 % at normal incidence (n 1.333), with 1.0 % more from the enamel
    // under it (n 1.631): F0 = 0.03, rising towards grazing angles (Schlick 1994). The lobe is
    // a microfacet distribution (GGX, Walter et al. 2007) whose peak against a white diffuser
    // is F / 4α². The roughness of a saliva film is not measured; a liquid surface is close to a
    // mirror, so α is small, 0.012–0.025 by the gloss control (our own choice), and the size of
    // the highlight is mostly the size of the light. A mirror shows a small light far above what
    // a camera records, so the lobe is cut at what the photo's own teeth show over their body
    // (uSpecularHeadroom): a bright small highlight, not a sheen over the face.
    // The light whose image the film shows: near the lens on both kinds of photograph. On a portrait the key
    // (Lp, for the body's shading) stands 18° above the axis, and its mirror image fell only on faces turned
    // up towards it: none on the centrals' faces, where the portraits' own teeth show a broad sheen over 8–21 %
    // of the face (more than 4 L* over its middle), centred at 0.4–0.66 of its length and the middle of its
    // width (the man, pairs 01, 02, 06); ours showed 0–1 %.
    vec3 Ls = normalize(vec3(vec2(uKeyX * 0.2, 0.08) * uHang, 1.0));
    // The lens can blur a soft portrait reflection below the sampling
    // threshold. Retain some sheen on a crown facing the light.
    float portraitSheen = uHighlightShare >= 0.0 ? clamp(uHighlightShare / 0.08, 0.42, 1.0) : 1.0;
    // The face's curvature runs across it (its ridges and line angles); along it the face is nearly flat, so the
    // light's image is a long soft band on each ridge of a central and a broad patch on the cervical-middle of a
    // lateral or canine (the reference and real teeth): the tilt along the tooth counts for half in the mirror.
    // On a portrait too: there the light's image had the tiny lobe of a flash, which the portrait's lens blur
    // averaged away (p98 of a central's face over its median 1.2–2.5 L* drawn, 1.8–7.4 on the pairs' own teeth;
    // with the broad lobe 1.6–2.6), and the crowns read flat and soft beside the photograph's own detail.
    vec3 Nalong = normalize(vec3(Nphoto.x, 0.5 * Nphoto.y, Nphoto.z));
    // On a portrait the mirror sees mostly the face's broad form, a dome over the crown (the mesh's relief only
    // a third): its own teeth show the light as one soft patch near the middle of the face (0.42–0.66 of its
    // length), and the mesh's ripples alone drew it as blotches.
    vec3 Ndome = normalize(vec3(u * 0.7, (0.58 - v) * 0.4, 1.0));
    // On a retracted photograph the mirror sees the face as its line angles and lobes shape it, not the library mesh's
    // own small undulations: mirrored at a flash's narrow lobe those drew the light as large torn white rags over the
    // middle and incisal thirds of every central, read as stains. A natural central under a flash at the lens shows
    // vertical bands on its lobes and line angles, their edges broken finely and across by the perikymata: the face's
    // model across (modelXZ), the lobes' grooves, and a fine serration along the long axis. Along the tooth the mesh's
    // profile is kept, mostly: it is smooth there.
    vec3 Hp = normalize(Ls + V);
    float lobeSpec = look.lobeGrooves * (0.45 + 0.9 * clamp(uLobeRelief, 0.0, 1.0)) * lobeBandV * lobeBandU;
    // Its line angles turn softly for the mirror: at their crisp turn the face's light drew a thin ruled stroke along each.
    float twS = max(2.5 * tw, 0.09);
    float nxSoft = mix(mix(nxFace, 0.97, smoothstep(-twS, twS, um - lineM)), -0.97, smoothstep(-twS, twS, lineD - um));
    float nzSoft = sqrt(max(1.0 - nxSoft * nxSoft, 0.0));
    vec2 softXZ = vec2((nxSoft * faceCos - nzSoft * faceSin) * uToothMirror, nxSoft * faceSin + nzSoft * faceCos);
    vec3 Nface = normalize(vec3(
      softXZ.x + grooveDeriv * lobeSpec,
      Hp.y + 0.15 * (Nphoto.y - nyPlane * sculptWeight) + 0.4 * pow(1.0 - smoothstep(0.0, 0.34, v), 1.5) - 0.18 * smoothstep(0.8, 1.0, v),
      max(softXZ.y, 0.2)));
    // (An incisor's: a canine's ridge and a premolar's barrel keep their own model below.)
    vec3 Nspec = normalize(mix(mix(Ndome, Nalong, mix(0.3, 1.0, uExposedDentition)), Nface, uExposedDentition * look.incisor));
    // A lateral and a canine stand turned from the camera, but their labial face is convex (the canine's ridge
    // most): its middle still faces the lens and takes the light. Turned whole, the mirror passed them by, and the
    // drawn canines held half the sheen of the drawn centrals beside own canines nearly as bright as their centrals.
    // For the mirror only, on a retracted photograph: part of the turn is taken back.
    // A premolar's buccal face is a barrel: one broad ridge, its sheen a vertical band that widens to the neck (where
    // the ridge takes nearly the whole width), narrow at the cusp.
    float sideTurn = uExposedDentition * look.mirrorBack;
    float barrelWide = mix(1.0, mix(0.5, 1.0, smoothstep(0.15, 0.85, v)), look.barrel * uExposedDentition);
    Nspec = normalize(vec3(Nspec.x * (1.0 - sideTurn) * barrelWide, Nspec.y, Nspec.z));
    // Keep the broad shape of the flashed reflection, but let the face
    // disturb its edge. Its fine relief moves with the tooth.
    Nspec = normalize(Nspec + vec3(wetSlope * mix(0.6, 1.0, uExposedDentition), 0.0));
    float nh = max(dot(Nspec, Hp), 0.0);
    float gloss = clamp(uGloss, 0.0, 1.0);
    const float F0 = 0.030;
    float whiteLum = dot(uWhite, LUMA);
    float alpha = mix(0.025, 0.012, gloss);
    // The person's own teeth show the light's size: a broad soft light leaves broad sheen on them (much of the
    // enamel above its median), a small hard one small glints. The film's roughness follows, from the glint of
    // a flash (the gloss control's own value) up to about 0.06 for a sheen over a tenth of the enamel.
    if (uHighlightShare >= 0.0) alpha = max(alpha, 0.012 + 0.45 * clamp(uHighlightShare, 0.0, 0.10));
    // On a retracted photograph the person's own centrals show about a tenth of the face 4 L* over its middle
    // and 1 % over 8 (the reference: 6 % and 0.6 %), the edge of that sheen soft (20 L*/mm); ours had half the
    // sheen and none over 8: a broader lobe. (Stretched along the tooth so the sheen ran in vertical bands on
    // the ridges, it lost half its area: 3.4 % over +4.)
    // (Stretched along the tooth the sheen lost half its area at 0.05: given back by width, 0.075.)
    // On a portrait broader still: its own teeth show the light as soft patches, and a narrower lobe drew every
    // ripple of the crown's relief as a squiggle of light.
    alpha = max(alpha, mix(0.08, 0.04, uExposedDentition));
    // An incisor's face on a retracted photograph is mirrored broad and soft (its lobes and line angles take the bands,
    // below): at a flash's narrow lobe its middle showed the light as a small hard blob.
    alpha = max(alpha, 0.07 * uExposedDentition * look.incisor);
    float a2 = alpha * alpha;
    float dn = a2 / (nh * nh * (a2 - 1.0) + 1.0);
    float vh = max(dot(V, Hp), 0.0);
    float fresnel = (F0 + (1.0 - F0) * pow(1.0 - vh, 5.0));
    // A side tooth's cervical fifth keeps a part of the light's image (its look's neckSheen).
    float specMask = smoothstep(0.04, 0.20, v) * (1.0 - smoothstep(0.92, 1.0, v)) * (1.0 - prox * prox * 0.65)
      * mix(mix(1.0, look.neckSheen, uExposedDentition), 1.0, smoothstep(0.12, 0.36, v));
    // The wet surface still reflects the photograph's light, even when the enamel keeps more of a chosen pale shade.
    vec3 specLight = uLightTint / max(dot(uLightTint, LUMA), 1e-3);
    float mirrored = whiteLum * fresnel / (4.0 * a2) * dn * dn;
    // The light is a source of some size, and the film mirrors its image, no more: past about 6° from the
    // mirror direction the lobe's tail is cut away. Without the cut, a face turned to a flash at the lens
    // (its middle third within a few degrees) took a sheen over all of it, 2.5–3 L* above the colour
    // picked from the photo's own tooth (which carries its own film already).
    float nhCut = cos(radians(3.0) * max(1.0, alpha / 0.02)); // 3° for a glint, wider for a broad light
    float dnCut = a2 / (nhCut * nhCut * (a2 - 1.0) + 1.0);
    mirrored = max(0.0, mirrored - whiteLum * fresnel / (4.0 * a2) * dnCut * dnCut);
    // The image of the light has the lobe's own shape, its peak what the photo's highlights reach over their
    // teeth: the lobe normalised to its peak (1 at the mirror direction), not cut off where it passes the
    // camera's limit. Clipped, every face near the mirror direction came out as a flat white patch with a hard
    // edge, of whatever shape the mesh's normals drew ("hard white blobs that belong to no light").
    float lobe = max(0.0, dn * dn - dnCut * dnCut) / max(1e-6, 1.0 - dnCut * dnCut);
    float filmShare = clamp(fresnel / F0, 1.0, 4.0) / 4.0 + 0.75; // a little more towards grazing angles
    // The band's core reaches what the photo's own highlights reach over their teeth (his: 0.9 % of a central's
    // face over 8 L* above its middle; ours none): on a retracted photograph the lobe is let past its unit peak.
    // Vertical highlights along the line angles (an incisor's two, the far one fading as the tooth turns away), along a
    // canine's mesial slope beside its ridge, down a premolar's barrel (widening to the neck), on each molar cusp: the
    // light of the photograph's flashes on the face where it turns. Narrower on crisper lines, a little stronger on a
    // polished crown, and only as strong as the person's own teeth show their highlights.
    // (On an incisor of a retracted photograph a soft band a tenth of its width: narrower, a ruled stroke of light.)
    float gW = mix(mix(0.05, 0.022, sharpEff), mix(0.048, 0.031, sharpEff), uExposedDentition * look.incisor);
    float toward = clamp(uFlashProfile.w, -0.2, 0.2) * flashShare;
    float crest = um + 0.33 * wetSlope.x;
    float gM = bell((crest - (lineM - 0.35 * tw - 0.42 * toward)) / gW);
    float gD = bell((crest - (lineD + 0.35 * tw)) / gW) * (1.0 - smoothstep(0.12, 0.45, uFaceTurn));
    // On an incisor of a retracted photograph each band is lit in a stretch or two of its length, not ruled whole from
    // the neck to the edge.
    float segW = uExposedDentition * look.incisor;
    gM *= mix(1.0, 0.2 + 0.8 * smoothstep(0.3, 0.62, vnoise(vec2(v * 3.2, 11.0 + uToothSeed * 3.0))), segW);
    gD *= mix(1.0, 0.2 + 0.8 * smoothstep(0.3, 0.62, vnoise(vec2(v * 3.2, 23.0 + uToothSeed * 3.0))), segW);
    float rW = mix(0.04, mix(0.16, 0.045, smoothstep(0.15, 0.85, v)), look.barrel);
    // A canine's ridge takes the light as a soft band over its middle, a little off straight: a thin line from
    // neck to cusp was a ruled stroke of light no canine of the photographs has.
    rW = mix(rW, 0.061, look.roof);
    float gR = bell((crest - look.roof * 0.85 * toward - look.ridgeU - (1.0 - look.barrel) * 0.6 * look.ridgeSoft - look.roof * 0.02 * sin(v * 5.0 + uToothSeed)) / rW)
      * mix(1.0, 0.8 * smoothstep(0.14, 0.42, v) * (1.0 - smoothstep(0.6, 0.9, v)), look.roof);
    float gC = look.columns * (bell((um - 0.27) / 0.06) + 0.6 * bell((um + 0.2) / 0.06));
    float glintBand = smoothstep(0.08, 0.28, v) * (1.0 - smoothstep(0.66, 0.9, v));
    float sheenSeen = uHighlightShare >= 0.0 ? clamp(uHighlightShare / 0.06, mix(0.25, 0.5, uExposedDentition * look.incisor), 1.0) : 0.6;
    // An incisor's middle lobe: a band down its crest, a little mesial, wavering (on a retracted photograph).
    float gL = bell((crest - 0.03 - 0.02 * sin(v * 6.0 + uToothSeed)) / mix(0.045, 0.07, smoothstep(0.3, 0.8, v)))
      * look.incisor * look.lobeGrooves * uExposedDentition * 0.5
      * (0.2 + 0.8 * smoothstep(0.3, 0.62, vnoise(vec2(v * 3.2, 37.0 + uToothSeed * 3.0))));
    float glint = (look.glintLines * (gM + gD) * mix(1.0, 0.9, uExposedDentition * look.incisor) + look.glintRidge * gR + gC + gL) * glintBand
      * 0.76 * sheenSeen * mix(0.7, 1.2, gloss) * mix(0.66, 1.0, uExposedDentition);
    // Texture shows most in the light's image: perikymata across the middle (30–75 % of the length from the neck) and
    // the vertical lobes break a young crown's highlight; an older crown's is smooth and whole.
    float periBand = smoothstep(0.26, 0.36, v) * (1.0 - smoothstep(0.7, 0.8, v));
    // Short uneven streaks across the face, here and there: forty even bands, each broken in blocks, ruled every
    // highlight with a raster no photograph of a tooth shows at this size. A side tooth takes less (its look's texture).
    // Broken across, in short dashes long across the face and a pixel or two high (blocks a fifth of the face wide drew
    // torn patches): finer than a pixel they are only a little less light, evenly.
    // Rows a pixel or two high at the size a central is seen: where they are finer than a pixel, an even mean.
    float rowsSeen = 1.0 - smoothstep(0.012, 0.03, fwidth(v));
    float dash = smoothstep(0.42, 0.72, 0.65 * vnoise(vec2(um * 2.4 + uToothSeed, v * 46.0)) + 0.35 * vnoise(vec2(um * 6.0 - uToothSeed, v * 92.0 + 3.7)));
    float periWave = mix(0.35, dash, rowsSeen);
    // A canine's or a premolar's one band keeps the old, finer grain (in these dashes its band read as a ladder).
    float periWaveSide = smoothstep(0.42, 0.75, 0.6 * vnoise(vec2(um * 5.0 + uToothSeed, v * 76.0)) + 0.4 * vnoise(vec2(um * 11.0 - uToothSeed, v * 140.0 + 3.7)));
    float periBand2 = smoothstep(0.2, 0.32, v) * (1.0 - smoothstep(0.8, 0.92, v));
    float lobeBreak = grooveDepth * look.lobes * lobeBandV;
    float relief = 1.0 - clamp(mix(uMicroTexture * 0.7 * look.texture * periBand * periWaveSide, (0.1 + 0.6 * textureStrength) * periBand2 * periWave, uExposedDentition * look.incisor)
      + 0.55 * uLobeRelief * lobeBreak * (1.0 - 0.6 * uExposedDentition * look.incisor), 0.0, 0.85);
    float mirrorImage = clamp(lobe * filmShare * mix(portraitSheen, 1.1, uExposedDentition), 0.0, 1.1) * step(1e-9, mirrored);
    relief *= 1.0 + crackSheen; // a crack breaks the light's image: dark over it, a light fringe beside it
    // The light's edge is serrated across, row by row (the perikymata), its core whole: each row's edge stands a little
    // further in or out.
    // Where the face turns fast across the lens (the bottom of a lobe's groove, the edge of the flat face) its image of
    // the light is a few pixels wide: there it drew a ruled hairline, which no tooth of a photograph shows.
    float bandPx = 0.08 / max(fwidth(Nface.x), 1e-4);
    mirrorImage *= mix(1.0, smoothstep(3.0, 9.0, bandPx), uExposedDentition * look.incisor);
    // Keep a centre and a narrower shoulder in the reflected light. A
    // measured, nearly matte surface takes a smaller flash in close-up.
    float flash = uHighlightShare >= 0.0 ? mix(0.64, 1.0, smoothstep(0.0, 0.04, uHighlightShare)) : 1.0;
    // Where the light has a visible shape its bright core is narrower
    // than the soft sheen around it. In reflection space both lights are
    // fixed in the room, while the ridge, tilt and fine relief move with
    // the crown. The second, dimmer source lights the opposite slope.
    vec3 localNormal = normalize(vec3(Nphoto.x, 0.6 * Nphoto.y, Nphoto.z) + vec3(wetSlope, 0.0));
    vec3 reflected = reflect(-V, normalize(mix(Nspec, localNormal, 0.38)));
    float softness = mix(0.125, 0.05, gloss);
    vec2 key = vec2(0.54 * uKeyX - 0.19, 0.11) * uHang;
    vec2 fill = vec2(0.54 * uKeyX + 0.25, 0.08) * uHang;
    float mainImage = softboxLight(reflected, key, vec2(0.049, 0.113), softness);
    float fillImage = softboxLight(reflected, fill, vec2(0.042, 0.086), softness);
    float centre = (mainImage * 0.58 + fillImage * 0.36) * flash * glintBand * gloss;
    float light = mirrorImage * mix(1.0, flash, uExposedDentition) + glint + centre;
    if (flashShare > 0.0) light = wetFlash(light, um, alongRidge, seedOffset, fold, toward, flashShare, textureStrength, look);
    // Reduce the gold cast of the wide reflected strip without changing
    // the measured cervical class step or an explicitly chosen shade.
    float diffuseCanine = look.roof * flashShare * (1.0 - uShadeChosen) * smoothstep(0.24, 0.5, v);
    color = mix(color, vec3(dot(color, vec3(0.2126, 0.7152, 0.0722))), 0.045 * diffuseCanine);
    float rowN = vnoise(vec2(um * 9.0 + uToothSeed * 1.7, v * 44.0));
    float edgeOf = clamp(fwidth(light) * 6.0, 0.0, 1.0) * (1.0 - smoothstep(0.5, 1.0, light));
    float serrate = mix(1.0, 0.55 + 0.9 * rowN, (0.15 + 0.85 * textureStrength) * rowsSeen * edgeOf * uExposedDentition * look.incisor);
    vec3 specRgb = specLight * uSpecularHeadroom * uHighlightStrength * light * serrate * relief * specMask * hidden;
    color += specRgb;
    specShare = dot(specRgb, LUMA) / max(dot(color, LUMA), 1e-4);
  }

  // Hue-preserving soft shoulder roll-off into the portrait's real camera highlight ceiling:
  // scaling all RGB channels uniformly by peak avoids clipping R before G (which shifts warm shades khaki).
  float ceilSrgb = clamp(uHighlightCeiling + clamp((dot(uBaseColor, vec3(0.2126, 0.7152, 0.0722)) - 0.86) * 0.85, -0.055, 0.095), 0.66, 0.96);
  float ceilLin = srgbToLinear(vec3(ceilSrgb)).r;
  float knee = ceilLin * 0.84;
  if (uPhotoMatched > 0.5) {
    // The light's mirror image lies on top of the body's own brightness. On
    // the photo's teeth it added uSpecularHeadroom; on a lighter crown it adds the
    // same, up to what the camera can record.
    vec3 lit = srgbToLinear(uBaseColor);
    float bodyPeak = max(lit.r, max(lit.g, lit.b));
    float flashCeil = srgbToLinear(vec3(min(0.99, max(uHighlightCeiling * 1.05, max(0.28, uTargetLum * 1.14))))).r;
    knee = mix(bodyPeak, max(bodyPeak, flashCeil * 0.84), uExposedDentition);
    // On a retracted photograph too the light's image reaches what the photo's own highlights reach over their
    // teeth (body + uSpecularHeadroom), not only the flash's ceiling read over the enamel: under that ceiling,
    // rolled off on the way, the drawn peaks stood 5–11 L* above the body against the photo's own 11–21.
    ceilLin = mix(min(0.955, bodyPeak + uSpecularHeadroom), max(flashCeil, min(0.97, bodyPeak + uSpecularHeadroom)), uExposedDentition);
  }
  float peakC = max(color.r, max(color.g, color.b));
  if (peakC > knee) {
    float rolled = knee + (1.0 - exp(-(peakC - knee) / max(0.001, ceilLin - knee))) * (ceilLin - knee);
    color *= rolled / max(peakC, 1e-5);
    // Where the light's own image takes the colour over the camera's knee it goes white, as a highlight on the
    // photo's own teeth does: held to the body's hue there, it came out a peach band no lighter than the face.
    float over = clamp((peakC - knee) / max(1e-3, ceilLin - knee), 0.0, 1.0);
    // (An incisor's, and half a canine's: a premolar's, in the corridor's shade, went white as a pasted blob.)
    color = mix(color, vec3(rolled), over * smoothstep(0.02, 0.2, specShare) * uExposedDentition * clamp(look.incisor + 0.5 * look.roof, 0.0, 1.0));
  }

  // Lift deepest shadows softly to match the photo's real camera black floor
  vec3 floorLin = srgbToLinear(uMouthDark * 0.55 + vec3(uBlackFloor * 0.45));
  color = max(color, floorLin * 0.55);

  float dither = (hash21(vPhotoPos * 1.37) - 0.5) * 0.006;
  vec3 srgb = clamp(linearToSrgb(color) + vec3(dither), 0.0, 1.0);
  fragColor = vec4(srgb, 1.0);
}
`;
