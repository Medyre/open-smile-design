// The haze of the site's first screen: a slow field of paint, domain-warped noise in wine, plum and lilac.
// One full-screen fragment shader, thirty frames a second; one still frame when motion is not wanted.
// Nothing is read from or written to the browser's storage.

const FRAG = `
precision highp float;
uniform vec2 uRes;
uniform float uTime;
const vec3 INK = vec3(0.086, 0.047, 0.078);
const vec3 CHERRY = vec3(0.184, 0.114, 0.169);
const vec3 WINE = vec3(0.478, 0.165, 0.302);
const vec3 PLUM = vec3(0.353, 0.204, 0.420);
const vec3 LILAC = vec3(0.722, 0.643, 0.882);
const vec3 PALE = vec3(0.94, 0.87, 0.91);
float hash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float fbm(vec2 p) {
  float v = 0.0, a = 0.5;
  mat2 r = mat2(0.8, -0.6, 0.6, 0.8);
  p = r * p;
  for (int i = 0; i < 5; i++) { v += a * noise(p); p = r * p * 2.03 + 3.1; a *= 0.5; }
  return v;
}
void main() {
  vec2 uv = gl_FragCoord.xy / uRes.y;
  float t = uTime * 0.035;
  vec2 p = uv * 1.35;
  vec2 q = vec2(fbm(p + vec2(0.0, t)), fbm(p + vec2(5.2, 1.3) - t * 0.7));
  vec2 r = vec2(fbm(p + 3.6 * q + vec2(1.7, 9.2) + t * 1.3), fbm(p + 3.6 * q + vec2(8.3, 2.8) - t));
  float f = fbm(p + 3.2 * r);
  vec3 c = mix(INK, CHERRY, smoothstep(0.15, 0.55, f));
  c = mix(c, WINE, smoothstep(0.45, 0.85, length(q)) * 0.75);
  c = mix(c, PLUM, smoothstep(0.35, 0.95, r.x) * 0.55);
  float fold = smoothstep(0.55, 0.9, f) * smoothstep(0.35, 0.85, r.y);
  c += LILAC * fold * 0.8 + PALE * pow(fold, 3.0) * 0.7;
  // still dither, about one and a half levels: a dark gradient shows no steps
  float dither = hash(gl_FragCoord.xy) + hash(gl_FragCoord.yx + 71.0) - 1.0;
  c += dither * 1.5 / 255.0;
  gl_FragColor = vec4(c, 1.0);
}`;

// About a million pixels whatever the screen: the field is soft, so it is drawn small and scaled up.
const BUDGET = 900_000;

/** Runs the haze on a canvas until the returned function is called; `null` where the browser cannot draw it.
 *  `onFrame` is told of the first frame drawn. */
export function runSilk(canvas: HTMLCanvasElement, onFrame: () => void): (() => void) | null {
  const gl = canvas.getContext("webgl", { antialias: false, depth: false, stencil: false, powerPreference: "low-power" });
  if (!gl) return null;
  const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const shader = (type: number, source: string) => { const made = gl.createShader(type)!; gl.shaderSource(made, source); gl.compileShader(made); return made; };
  const program = gl.createProgram()!;
  gl.attachShader(program, shader(gl.VERTEX_SHADER, "attribute vec2 a; void main(){ gl_Position = vec4(a, 0.0, 1.0); }"));
  gl.attachShader(program, shader(gl.FRAGMENT_SHADER, FRAG));
  gl.linkProgram(program);
  // Compiled in the background where the browser can: the screen does not wait for it.
  const parallel = gl.getExtension("KHR_parallel_shader_compile");
  let resolution: WebGLUniformLocation | null = null, time: WebGLUniformLocation | null = null, linked = false, failed = false;
  const link = () => {
    if (parallel && !gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR)) return false;
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { failed = true; return false; }
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, "a");
    gl.enableVertexAttribArray(corner); gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    resolution = gl.getUniformLocation(program, "uRes"); time = gl.getUniformLocation(program, "uTime");
    return (linked = true);
  };
  const size = () => {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    const scale = Math.min(devicePixelRatio || 1, Math.sqrt(BUDGET / Math.max(1, width * height)));
    canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale));
    drawn = false;
  };
  let visible = true, last = 0, request = 0, stopped = false, drawn = false, told = false;
  const offset = 97;
  const start = () => { if (!request && visible && !stopped && !failed) request = requestAnimationFrame(frame); };
  function frame(now: number) {
    request = 0;
    if (!visible || stopped) return;
    if (!linked && !link()) { start(); return; }
    if (!calm) start();
    if ((calm && drawn) || (now - last < 32 && last)) return;
    last = now; drawn = true;
    gl!.viewport(0, 0, canvas.width, canvas.height);
    gl!.uniform2f(resolution, canvas.width, canvas.height);
    gl!.uniform1f(time, calm ? offset : now / 1000 + offset);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
    if (!told) { told = true; onFrame(); }
  }
  size();
  const resized = new ResizeObserver(() => { size(); start(); });
  resized.observe(canvas);
  const seen = new IntersectionObserver(entries => { visible = entries.some(entry => entry.isIntersecting); start(); });
  seen.observe(canvas);
  start();
  return () => { stopped = true; cancelAnimationFrame(request); resized.disconnect(); seen.disconnect(); gl.getExtension("WEBGL_lose_context")?.loseContext(); };
}
