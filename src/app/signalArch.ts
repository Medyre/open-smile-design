/**
 * Runs the home screen's artwork: the module's own render of the upper crowns (`public/studio-glass/rose-*.webp`)
 * drawn by one fragment shader, the look (`archLooks.ts`), over one texture, with the pointer near it as an input.
 * Nothing but the crowns is drawn: no marks, no figures, no text.
 *
 * Cost: one pass over the part of the arch that is inside the stage, a few texture reads per pixel, thirty times a
 * second: 3 to 4 ms a frame on a 2283 x 2062 canvas (Apple M4, Chromium and Firefox). It stops while the page is
 * hidden or the artwork is off screen, and with reduced motion it draws one finished frame and never again until
 * the window changes.
 */

export type ArchSource = { readonly width: number; readonly url: string };

/**
 * How the arch is drawn: its fragment shader (the uniforms below), the moment
 * shown when motion is not wanted, how often it draws and how many canvas
 * pixels a CSS pixel gets at most. The look drawn is the Hologram, `archLooks.ts`.
 */
export type ArchLook = { readonly fragment: string; readonly stillTime: number; readonly fps: number; readonly maxScale: number };

const VERTEX = `
attribute vec2 aCorner;
void main() { gl_Position = vec4(aCorner, 0.0, 1.0); }
`;


function compile(gl: WebGLRenderingContext, type: number, source: string) {
  const shader = gl.createShader(type);
  if (!shader) return null;
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  if (import.meta.env.DEV) console.warn(gl.getShaderInfoLog(shader));
  gl.deleteShader(shader);
  return null;
}

function loadImage(url: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("The arch picture could not be read."));
    image.src = url;
  });
}

/** Time turns over here, so its figures stay exact in the shader; the turn is one more slip. */
const LOOP = 900;

/**
 * Draws the arch into `canvas`, which is laid over the part of `host` that is
 * inside `stage`. Calls `onLive` once a frame is on the canvas and again with
 * `false` if drawing becomes impossible. Returns what stops it and frees it.
 */
export function runSignalArch(
  stage: HTMLElement, host: HTMLElement, canvas: HTMLCanvasElement,
  sources: readonly ArchSource[], onLive: (live: boolean) => void,
  look: ArchLook,
): () => void {
  const gl = canvas.getContext("webgl", { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: "low-power" });
  if (!gl) return () => {};
  const calm = matchMedia("(prefers-reduced-motion: reduce)");
  const FRAME_MS = 1000 / look.fps;
  let stopped = false, ready = false, lost = false, onScreen = true;
  let frame = 0, lastDraw = 0, started = performance.now();
  // Every visit begins somewhere else in the loop.
  const offset = Math.random() * LOOP;
  let program: WebGLProgram | null = null, texture: WebGLTexture | null = null, buffer: WebGLBuffer | null = null;
  let uniforms: Record<string, WebGLUniformLocation | null> = {};
  let loadedWidth = 0, loading = 0;
  // The square of the arch and the canvas, in CSS pixels of the page.
  const square = { left: 0, top: 0, side: 1 };
  const box = { left: 0, top: 0 };
  let scale = 1;
  const pointer = { x: 0.5, y: 0.5, toX: 0.5, toY: 0.5, energy: 0, seen: false };

  function build() {
    const vertex = compile(gl!, gl!.VERTEX_SHADER, VERTEX);
    const fragment = compile(gl!, gl!.FRAGMENT_SHADER, look.fragment);
    program = gl!.createProgram();
    if (!vertex || !fragment || !program) return false;
    gl!.attachShader(program, vertex);
    gl!.attachShader(program, fragment);
    gl!.linkProgram(program);
    if (!gl!.getProgramParameter(program, gl!.LINK_STATUS)) return false;
    gl!.useProgram(program);
    buffer = gl!.createBuffer();
    gl!.bindBuffer(gl!.ARRAY_BUFFER, buffer);
    gl!.bufferData(gl!.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl!.STATIC_DRAW);
    const corner = gl!.getAttribLocation(program, "aCorner");
    gl!.enableVertexAttribArray(corner);
    gl!.vertexAttribPointer(corner, 2, gl!.FLOAT, false, 0, 0);
    uniforms = {};
    for (const name of ["uArch", "uOrigin", "uSide", "uHeight", "uPx", "uTime", "uPointer", "uUnrest"])
      uniforms[name] = gl!.getUniformLocation(program, name);
    gl!.uniform1i(uniforms.uArch!, 0);
    return true;
  }

  async function load(width: number) {
    const source = sources.find(item => item.width >= width) ?? sources[sources.length - 1];
    if (!source || source.width <= loadedWidth || source.width === loading) return;
    loading = source.width;
    try {
      const image = await loadImage(source.url);
      if (stopped || lost) return;
      const next = gl!.createTexture();
      gl!.activeTexture(gl!.TEXTURE0);
      gl!.bindTexture(gl!.TEXTURE_2D, next);
      gl!.pixelStorei(gl!.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      gl!.texImage2D(gl!.TEXTURE_2D, 0, gl!.RGBA, gl!.RGBA, gl!.UNSIGNED_BYTE, image);
      gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MIN_FILTER, gl!.LINEAR);
      gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_MAG_FILTER, gl!.LINEAR);
      gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_S, gl!.CLAMP_TO_EDGE);
      gl!.texParameteri(gl!.TEXTURE_2D, gl!.TEXTURE_WRAP_T, gl!.CLAMP_TO_EDGE);
      if (texture) gl!.deleteTexture(texture);
      texture = next;
      loadedWidth = source.width;
      const first = !ready;
      ready = true;
      draw(performance.now());
      if (first) onLive(true);
      wake();
    } catch { /* the plain picture stays */ }
    finally { if (loading === source.width) loading = 0; }
  }

  /** Puts the canvas over the part of the arch that the stage shows, on whole pixels of the screen. */
  function layout() {
    if (stopped) return;
    const hostBox = host.getBoundingClientRect();
    const stageBox = stage.getBoundingClientRect();
    scale = Math.min(window.devicePixelRatio || 1, look.maxScale);
    const snap = (value: number) => Math.round(value * scale) / scale;
    // The picture covers its box as `object-fit: cover` at 50% 43% would: a square box holds it whole.
    square.side = Math.max(hostBox.width, hostBox.height);
    square.left = hostBox.left + (hostBox.width - square.side) * 0.5;
    square.top = hostBox.top + (hostBox.height - square.side) * 0.43;
    const left = snap(Math.max(hostBox.left, stageBox.left)), top = snap(Math.max(hostBox.top, stageBox.top));
    const right = snap(Math.min(hostBox.right, stageBox.right)), bottom = snap(Math.min(hostBox.bottom, stageBox.bottom));
    const width = Math.max(1, Math.round((right - left) * scale)), height = Math.max(1, Math.round((bottom - top) * scale));
    box.left = left; box.top = top;
    canvas.style.left = left - hostBox.left + "px";
    canvas.style.top = top - hostBox.top + "px";
    canvas.style.width = width / scale + "px";
    canvas.style.height = height / scale + "px";
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    void load(square.side * scale * 0.8);
    if (ready) draw(performance.now());
  }

  /** How far out of sync the whole picture is: mostly at rest, with a short loss every so often. */
  function unrest(seconds: number) {
    const span = 7.3, at = seconds / span, turn = Math.floor(at);
    const begins = 0.2 + 0.6 * (Math.sin(turn * 12.9898) * 0.5 + 0.5);
    const since = (at - turn - begins) * span;
    return since < 0 || since > 1.4 ? 0 : Math.sin(Math.PI * since / 1.4) ** 2;
  }

  function draw(now: number) {
    if (!ready || lost || stopped || !program) return;
    const still = calm.matches;
    const seconds = still ? look.stillTime : ((now - started) / 1000 + offset) % LOOP;
    gl!.viewport(0, 0, canvas.width, canvas.height);
    gl!.uniform2f(uniforms.uOrigin!, (square.left - box.left) * scale, (square.top - box.top) * scale);
    gl!.uniform1f(uniforms.uSide!, square.side * scale);
    gl!.uniform1f(uniforms.uHeight!, canvas.height);
    gl!.uniform1f(uniforms.uPx!, scale);
    gl!.uniform1f(uniforms.uTime!, seconds);
    gl!.uniform3f(uniforms.uPointer!, pointer.x, pointer.y, still ? 0 : pointer.energy);
    gl!.uniform1f(uniforms.uUnrest!, still ? 0.35 : unrest(seconds));
    gl!.drawArrays(gl!.TRIANGLES, 0, 3);
  }

  function tick(now: number) {
    frame = 0;
    if (stopped || lost || !ready || document.hidden || !onScreen || calm.matches) return;
    frame = requestAnimationFrame(tick);
    const passed = now - lastDraw;
    if (passed < FRAME_MS - 2) return;
    lastDraw = now;
    const ease = 1 - Math.exp(-Math.min(passed, 100) / 140);
    pointer.x += (pointer.toX - pointer.x) * ease;
    pointer.y += (pointer.toY - pointer.y) * ease;
    pointer.energy *= Math.exp(-Math.min(passed, 100) / 900);
    draw(now);
  }
  function wake() {
    if (!frame && !stopped && !lost && ready && !document.hidden && onScreen && !calm.matches) {
      // Time does not run while nothing is drawn: the picture goes on from where it stopped.
      if (lastDraw) started += performance.now() - lastDraw;
      lastDraw = performance.now();
      frame = requestAnimationFrame(tick);
    }
  }

  function moved(event: PointerEvent) {
    const x = (event.clientX - square.left) / square.side, y = (event.clientY - square.top) / square.side;
    if (pointer.seen) pointer.energy = Math.min(1, pointer.energy + Math.hypot(x - pointer.toX, y - pointer.toY) * 5);
    else { pointer.x = x; pointer.y = y; pointer.seen = true; }
    pointer.toX = x; pointer.toY = y;
  }
  function contextLost(event: Event) {
    event.preventDefault();
    lost = true; ready = false; loadedWidth = 0; texture = null;
    cancelAnimationFrame(frame); frame = 0;
    onLive(false);
  }
  function contextRestored() {
    lost = false;
    if (build()) layout();
  }
  function calmChanged() { if (calm.matches) draw(performance.now()); else wake(); }

  if (!build()) return () => {};
  const resized = new ResizeObserver(layout);
  resized.observe(stage);
  resized.observe(host);
  const seen = new IntersectionObserver(entries => {
    onScreen = entries.some(entry => entry.isIntersecting);
    wake();
  });
  seen.observe(canvas);
  window.addEventListener("resize", layout);
  window.addEventListener("pointermove", moved, { passive: true });
  document.addEventListener("visibilitychange", wake);
  calm.addEventListener("change", calmChanged);
  canvas.addEventListener("webglcontextlost", contextLost);
  canvas.addEventListener("webglcontextrestored", contextRestored);
  layout();

  return () => {
    stopped = true;
    cancelAnimationFrame(frame);
    resized.disconnect();
    seen.disconnect();
    window.removeEventListener("resize", layout);
    window.removeEventListener("pointermove", moved);
    document.removeEventListener("visibilitychange", wake);
    calm.removeEventListener("change", calmChanged);
    canvas.removeEventListener("webglcontextlost", contextLost);
    canvas.removeEventListener("webglcontextrestored", contextRestored);
    if (texture) gl.deleteTexture(texture);
    if (buffer) gl.deleteBuffer(buffer);
    if (program) gl.deleteProgram(program);
  };
}
