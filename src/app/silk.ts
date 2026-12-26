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

/** The haze being drawn on one canvas: told its size and whether it is seen, and stopped. */
export type SilkPainter = {
  /** The canvas's size on the page (CSS pixels) and the screen's pixels per CSS pixel. */
  size(width: number, height: number, pixelRatio: number): void;
  show(visible: boolean): void;
  /** Draw again even where one still frame is all that is drawn. */
  redraw(): void;
  /** Held still as it stands (one frame, drawn again only for a new size), or let move again. */
  rest(still: boolean): void;
  stop(): void;
};

/**
 * Draws the haze on a canvas, on the page or off it (an `OffscreenCanvas` in a worker); `null` where WebGL is not
 * to be had. Nothing is drawn until `size` is told. `onFrame` is told of the first frame drawn, `onFail` if the
 * shader cannot be made. `calm`: one still frame, motion is not wanted.
 */
export function paintSilk(canvas: HTMLCanvasElement | OffscreenCanvas, calm: boolean, onFrame: () => void, onFail: () => void): SilkPainter | null {
  const gl = canvas.getContext("webgl", { antialias: false, depth: false, stencil: false, powerPreference: "low-power" }) as WebGLRenderingContext | null;
  if (!gl) return null;
  // A worker of an older browser has no frame clock of its own: thirty a second by the timer.
  const framed = typeof requestAnimationFrame === "function";
  const ask = (run: (now: number) => void): number => framed ? requestAnimationFrame(run) : setTimeout(() => run(performance.now()), 33) as unknown as number;
  const drop = (id: number) => { if (framed) cancelAnimationFrame(id); else clearTimeout(id); };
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
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) { failed = true; onFail(); return false; }
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const corner = gl.getAttribLocation(program, "a");
    gl.enableVertexAttribArray(corner); gl.vertexAttribPointer(corner, 2, gl.FLOAT, false, 0, 0);
    resolution = gl.getUniformLocation(program, "uRes"); time = gl.getUniformLocation(program, "uTime");
    return (linked = true);
  };
  let visible = true, sized = false, last = 0, request = 0, stopped = false, drawn = false, told = false;
  const offset = 97;
  // Held still the haze keeps the moment it stopped at.
  let resting = calm, clock = offset;
  const start = () => { if (!request && visible && sized && !stopped && !failed) request = ask(frame); };
  function frame(now: number) {
    request = 0;
    if (!visible || stopped) return;
    if (!linked && !link()) { start(); return; }
    if (!resting) start();
    if ((resting && drawn) || (now - last < 32 && last && !resting)) return;
    last = now; drawn = true;
    if (!resting) clock = now / 1000 + offset;
    gl!.viewport(0, 0, canvas.width, canvas.height);
    gl!.uniform2f(resolution, canvas.width, canvas.height);
    gl!.uniform1f(time, clock);
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
    if (!told) { told = true; onFrame(); }
  }
  return {
    size(width, height, pixelRatio) {
      if (!(width > 0 && height > 0)) return;
      const scale = Math.min(pixelRatio || 1, Math.sqrt(BUDGET / (width * height)));
      const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
      if (sized && canvas.width === w && canvas.height === h) return;
      canvas.width = w; canvas.height = h;
      sized = true; drawn = false;
      start();
    },
    show(now) { visible = now; start(); },
    redraw() { drawn = false; start(); },
    rest(still) { resting = calm || still; start(); },
    stop() { stopped = true; drop(request); gl.getExtension("WEBGL_lose_context")?.loseContext(); },
  };
}

/** What a page holds of a haze it started: drawn again on demand, and stopped. */
export type Silk = { redraw(): void; rest(still: boolean): void; stop(): void };

/**
 * Runs the haze on a canvas of the page until stopped; `null` where it cannot be started at all. `offMain`: drawn
 * by a worker on the canvas handed over to it, so that no work of the page — a photograph read, a design opened —
 * holds the haze still; the canvas then cannot be drawn from the page again, and a worker without WebGL tells
 * `onFail` (the caller starts once more on a fresh canvas with `offMain` off). `onFrame` is told of the first frame.
 */
export function runSilk(canvas: HTMLCanvasElement, offMain: boolean, onFrame: () => void, onFail: () => void): Silk | null {
  const calm = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  let painter: SilkPainter | null = null, worker: Worker | null = null;
  // For one still frame, keep drawing and presentation on the same clock. An offscreen canvas
  // can acknowledge its first frame before the compositor has received it on a reduced-motion page.
  if (offMain && !calm) {
    if (typeof Worker === "undefined" || typeof canvas.transferControlToOffscreen !== "function") return null;
    try {
      worker = new Worker(new URL("./silk.worker.ts", import.meta.url), { type: "module" });
      const surface = canvas.transferControlToOffscreen();
      const to = worker;
      to.onmessage = ({ data }: MessageEvent<"frame" | "failed">) => { if (data === "frame") onFrame(); else onFail(); };
      to.onerror = () => onFail();
      to.postMessage({ canvas: surface, calm }, [surface]);
      painter = {
        size: (width, height, pixelRatio) => to.postMessage({ size: [width, height, pixelRatio] }),
        show: (visible) => to.postMessage({ visible }),
        redraw: () => to.postMessage({ redraw: true }),
        rest: (still) => to.postMessage({ rest: still }),
        stop: () => to.terminate(),
      };
    } catch {
      worker?.terminate();
      return null;
    }
  } else painter = paintSilk(canvas, calm, onFrame, onFail);
  if (!painter) return null;
  const drawing = painter;
  const size = () => drawing.size(canvas.clientWidth, canvas.clientHeight, devicePixelRatio || 1);
  const resized = new ResizeObserver(size);
  resized.observe(canvas);
  const seen = new IntersectionObserver(entries => drawing.show(entries.some(entry => entry.isIntersecting)));
  seen.observe(canvas);
  size();
  return {
    redraw: () => { size(); drawing.redraw(); },
    rest: (still) => drawing.rest(still),
    stop: () => { resized.disconnect(); seen.disconnect(); drawing.stop(); },
  };
}
