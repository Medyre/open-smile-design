/**
 * The home arch's look, the Hologram: lilac light over the crowns, refresh
 * bands and sheens that cross them slowly, lines that roll, layers that part with the pointer. The module's own
 * code: one fragment shader over the rose render, run by `signalArch.ts`. (The looks it was chosen from are kept
 * outside the repository.)
 *
 * It is alive and unpredictable but slow: several things move at once, each taking six to ten seconds or more to
 * cross the arch, at rates that never line up (incommensurate periods and smooth noise in time), and different
 * teeth do different things at the same moment. Nothing jumps in one frame, highlights roll off below white, fine
 * lines are soft waves. The drawing fades out with the arch and before the canvas' left and bottom borders, so no
 * straight edge shows anywhere. Colours are the page's paint: wine, plum, lilac, the rose of the render, the cold
 * teal only as a small accent.
 */
import type { ArchLook } from "./signalArch";

const COMMON = `
precision highp float;
uniform sampler2D uArch;
uniform vec2 uOrigin;
uniform float uSide;
uniform float uHeight;
uniform float uPx;
uniform float uTime;
uniform vec3 uPointer;

const vec3 ROSE = vec3(0.780, 0.455, 0.643);
const vec3 TEAL = vec3(0.475, 0.725, 0.761);
const vec3 PALE = vec3(0.925, 0.835, 0.890);
const vec3 WINE = vec3(0.478, 0.165, 0.302);
const vec3 PLUM = vec3(0.353, 0.204, 0.420);
const vec3 LILAC = vec3(0.722, 0.643, 0.882);

float hash(vec2 p) {
  p = fract(p * vec2(0.36787, 0.27183) + vec2(0.113, 0.371));
  p += dot(p, p.yx + 23.47);
  return fract((p.x + p.y) * p.x * 5.9173);
}
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
// Smooth noise in one variable (time): 0..1, eased between whole steps, never periodic.
float wander(float x, float seed) {
  float i = floor(x), f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(hash(vec2(i, seed)), hash(vec2(i + 1.0, seed)), f);
}
float light(vec4 c) { return dot(c.rgb, vec3(0.30, 0.55, 0.15)); }
vec4 arch(vec2 p) {
  vec2 inside = step(vec2(0.0), p) * step(p, vec2(1.0));
  return texture2D(uArch, p) * inside.x * inside.y;
}
vec2 screenPixel() { return vec2(gl_FragCoord.x, uHeight - gl_FragCoord.y); }
vec2 place(vec2 pixel) { return (pixel - uOrigin) / uSide; }
// Where along the arch a point is: about 1.3 at the incisors, round the turn, about 3.4 at the last molars.
// Continuous everywhere on the arch: the angle is carried past pi instead of wrapping to minus pi.
float along(vec2 uv) {
  vec2 v = uv - vec2(0.55, 0.80);
  float a = atan(-v.y, v.x);
  return a < -1.0 ? a + 6.28319 : a;
}
// One value per stretch of the arch about a tooth wide, each on its own noise, blended softly between stretches.
float perTooth(float t, float rate, float seed) {
  float x = t / 0.26, i = floor(x), f = smoothstep(0.25, 0.75, fract(x));
  return mix(wander(uTime * rate + i * 3.71, seed + i * 1.93), wander(uTime * rate + (i + 1.0) * 3.71, seed + (i + 1.0) * 1.93), f);
}
vec3 crown(vec4 c) { float l = light(c); return mix(c.rgb, ROSE * l * 2.1, 0.5) * 0.8 + PALE * pow(max(l - 0.4, 0.0), 2.0) * 1.6; }
// Highlights roll off smoothly toward 0.95 instead of clipping to white.
vec3 soft(vec3 c) { return mix(c, 0.7 + 0.25 * (1.0 - exp(-(c - 0.7) * 4.0)), step(0.7, c)); }
// A square that is defined for negative numbers too (pow(x, 2.0) is not, in GLSL).
float sq(float x) { return x * x; }
float bump(float x, float a, float b, float c, float d) { return smoothstep(a, b, x) * (1.0 - smoothstep(c, d, x)); }
// The arch falls away into the room toward its far end, and the drawing fades before the canvas' left and
// bottom borders (the right is the window's own edge, the top the bar's rule).
float fade(vec2 uv) {
  return (1.0 - smoothstep(0.54, 0.90, uv.y)) * smoothstep(0.0, 40.0 * uPx, gl_FragCoord.x) * smoothstep(0.0, 40.0 * uPx, gl_FragCoord.y);
}
float rim(vec2 uv, float r) {
  float d = r * uPx / uSide;
  vec2 g = vec2(arch(uv + vec2(d, 0.0)).a - arch(uv - vec2(d, 0.0)).a, arch(uv + vec2(0.0, d)).a - arch(uv - vec2(0.0, d)).a);
  return length(g);
}
// Patches of colour that breathe between rose and plum, with now and then a cold one, drifting slowly.
vec3 breathe(vec3 c, vec2 uv, float cover) {
  float p = noise(uv * 3.0 + vec2(uTime * 0.021, -uTime * 0.013));
  vec3 tinted = c * mix(vec3(1.12, 0.92, 1.04), vec3(0.86, 0.86, 1.16), smoothstep(0.3, 0.7, p));
  float cold = smoothstep(0.70, 0.90, noise(uv * 2.2 + vec2(-uTime * 0.017, uTime * 0.011) + 9.0));
  return tinted + TEAL * cold * cover * 0.08;
}
`;

/**
 * A signal losing and finding itself, slowly: three faint scans cross the
 * crowns at unrelated speeds (two down, one up, 9 to 17 s each); a tooth now
 * and then slips aside on its own and comes back; teeth brighten and dim out of
 * step; the teal and rose traces widen where something passes.
 */
const HOLOGRAM = COMMON + `
float band(float y, float at, float width) { return exp(-sq(y - at) / width); }
void main() {
  vec2 pixel = screenPixel();
  vec2 uv = place(pixel);
  float t = along(uv);
  float refresh = 0.8 * band(uv.y, mix(0.25, 0.92, fract(uTime / 7.3)), 0.0016)
    + 0.6 * band(uv.y, mix(0.25, 0.92, fract(uTime / 11.9 + 0.4)), 0.004)
    + 0.5 * band(uv.y, mix(0.92, 0.25, fract(uTime / 16.1 + 0.8)), 0.0025);
  float x = t / 0.26, i = floor(x), inTooth = fract(x);
  float clock = uTime * 0.37 + i * 4.1;
  float part = smoothstep(0.72, 0.93, wander(clock, 31.0 + i)) * bump(inTooth, 0.0, 0.25, 0.75, 1.0);
  vec2 drift = vec2(wander(uTime * 0.17, 1.0), wander(uTime * 0.13, 2.0)) - 0.5;
  vec2 par = uPointer.xy - vec2(0.42, 0.5) + 0.3 * drift;
  vec2 front = uv - par * 0.008 + vec2(refresh * 0.003 + part * 0.008, 0.0);
  vec2 back = uv + par * 0.020 + vec2(0.0022 - part * 0.012, 0.0);
  vec4 f = arch(front);
  float lf = light(f), lb = light(arch(back));
  float r = 0.0045, bloom = 0.0;
  bloom += light(arch(front + vec2(r, 0.0)));
  bloom += light(arch(front - vec2(r, 0.0)));
  bloom += light(arch(front + vec2(0.0, r)));
  bloom += light(arch(front - vec2(0.0, r)));
  bloom *= 0.25;
  vec3 color = mix(PLUM * 0.25, LILAC, smoothstep(0.03, 0.75, lf)) * smoothstep(0.0, 0.08, f.a);
  color += PALE * pow(max(lf - 0.5, 0.0), 2.0) * 1.2;
  color += LILAC * bloom * 0.35;
  color += ROSE * max(lb - lf, 0.0) * 1.2 + TEAL * max(lf - lb, 0.0) * 0.3;
  // Each tooth flickers on its own noise, eased: some wake while their neighbours go dim.
  color *= 0.62 + 0.5 * perTooth(t, 1.1, 9.0);
  color = breathe(color, uv, f.a);
  color *= 0.80 + 0.20 * smoothstep(-0.6, 0.6, sin(pixel.y / uPx * 1.2566 + uTime * 5.0));
  color *= 1.0 + 0.6 * refresh;
  float s1 = exp(-sq((uv.x * 0.8 + uv.y - mix(-0.3, 1.8, fract(uTime / 9.7))) / 0.06));
  float s2 = exp(-sq((uv.y - uv.x * 0.5 - mix(1.1, -0.2, fract(uTime / 14.3 + 0.5))) / 0.05));
  color += mix(LILAC, PALE, 0.4) * (0.45 * s1 + 0.3 * s2) * smoothstep(0.02, 0.3, f.a);
  gl_FragColor = vec4(soft(color) * fade(uv) * 0.9, 1.0);
}
`;

/**
 * Line work that stutters: thin luminous contours. One bright head draws them
 * from the incisors back at a speed that wanders (it hesitates, sometimes
 * slips back a little, and resumes), about eight seconds across; a fainter rose
 * head runs the other way at its own pace; what they drew fades tooth by tooth,
 * each at its own rate.
 */
export const HOLOGRAM_LOOK: ArchLook = { fragment: HOLOGRAM, stillTime: 3.0, fps: 30, maxScale: 1.5 };
