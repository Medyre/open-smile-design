import type { Matrix4 } from "../core/frames";
import type { ScanMesh, SectionPlane } from "../scan";
import type { CrownDrawRange } from "./designCrowns";
import type { Size } from "./camera";
import type { scanView } from "./scanCamera";

export type ScanSurfaceKind = "scan" | "opposing" | "crowns" | "waxup";

const VERTEX_SHADER = `#version 300 es
layout(location = 0) in vec3 renderPosition;
layout(location = 1) in vec3 surfaceNormal;
uniform mat3 cameraBasis;
uniform vec3 cameraEye;
uniform vec4 perspective;
uniform vec3 boundsCenter;
uniform float boundsRadius;
out vec3 viewPosition;
out vec3 viewNormal;
out vec3 sourcePosition;

void main() {
  sourcePosition = renderPosition * boundsRadius + boundsCenter;
  viewPosition = cameraBasis * (renderPosition - cameraEye);
  viewNormal = cameraBasis * surfaceNormal;
  gl_Position = vec4(viewPosition.xy * perspective.xy,
    viewPosition.z * perspective.z + perspective.w, -viewPosition.z);
}
`;

const FRAGMENT_SHADER = `#version 300 es
precision highp float;
in vec3 viewPosition;
in vec3 viewNormal;
in vec3 sourcePosition;
uniform vec3 surfaceTint;
uniform bool picking;
uniform int clipAxis;
uniform float clipOffset;
uniform float clipSign;
out vec4 color;

void main() {
  float rim = 0.0;
  if (clipAxis >= 0) {
    float coord = clipAxis == 0 ? sourcePosition.x : (clipAxis == 1 ? sourcePosition.y : sourcePosition.z);
    float signedDist = clipSign * (coord - clipOffset);
    if (signedDist > 0.0) discard;
    rim = 1.0 - smoothstep(0.0, 0.35, -signedDist);
  }
  if (picking) { color = vec4(surfaceTint, 1.0); return; }
  // Original scans use derivatives rather than allocating a normal buffer.
  // The smaller indexed crown layer supplies smooth interpolated normals.
  vec3 geometric = cross(dFdx(viewPosition), dFdy(viewPosition));
  vec3 surface = dot(viewNormal, viewNormal) > 0.000001 ? viewNormal : geometric;
  float largest = max(abs(surface.x), max(abs(surface.y), abs(surface.z)));
  vec3 normal = largest > 0.0 ? normalize(surface / largest) : vec3(0.0, 0.0, 1.0);
  vec3 eye = normalize(-viewPosition);
  normal = dot(normal, eye) >= 0.0 ? normal : -normal;
  float key = max(0.0, dot(normal, vec3(-0.46, 0.52, 0.72)));
  float fill = max(0.0, dot(normal, vec3(0.59, -0.27, 0.76)));
  float edge = pow(1.0 - clamp(dot(normal, eye), 0.0, 1.0), 2.0);
  vec3 light = vec3(0.35, 0.31, 0.33)
    + key * vec3(0.58, 0.55, 0.49)
    + fill * vec3(0.13, 0.13, 0.17)
    + edge * vec3(0.05, 0.04, 0.05);
  vec3 shaded = min(light * surfaceTint, vec3(0.99));
  vec3 cutHighlight = mix(shaded, vec3(1.0, 0.74, 0.58), rim * 0.65);
  color = vec4(cutHighlight, 1.0);
}
`;

const MAX_BUFFER_EDGE = 2048;
const MAX_BUFFER_PIXELS = 2_300_000;
const UPLOAD_COMPONENTS = 3 * 65_536;

export function scanBufferSize(cssSize: Size, devicePixelRatio: number): Size {
  const { w, h } = cssSize;
  if (w <= 0 || h <= 0) return { w: 1, h: 1 };
  const scale = Math.min(
    devicePixelRatio,
    1.75,
    MAX_BUFFER_EDGE / Math.max(w, h),
    Math.sqrt(MAX_BUFFER_PIXELS / (w * h)),
  );
  return { w: Math.max(1, Math.floor(w * scale)), h: Math.max(1, Math.floor(h * scale)) };
}

function compile(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type);
  if (!shader) throw new Error("Could not allocate scan shader");
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (gl.getShaderParameter(shader, gl.COMPILE_STATUS)) return shader;
  gl.deleteShader(shader);
  throw new Error("Could not compile scan shader");
}

function createProgram(gl: WebGL2RenderingContext): WebGLProgram {
  const program = gl.createProgram();
  if (!program) throw new Error("Could not allocate scan program");
  try {
    const vertex = compile(gl, gl.VERTEX_SHADER, VERTEX_SHADER);
    gl.attachShader(program, vertex);
    gl.deleteShader(vertex);
    const fragment = compile(gl, gl.FRAGMENT_SHADER, FRAGMENT_SHADER);
    gl.attachShader(program, fragment);
    gl.deleteShader(fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error("Could not link scan program");
    return program;
  } catch (error) {
    gl.deleteProgram(program);
    throw error;
  }
}

type RenderMesh = Pick<ScanMesh, "positions" | "indices" | "bounds">;

function uploadPositions(gl: WebGL2RenderingContext, mesh: RenderMesh, sourceFromMesh?: Matrix4) {
  const { positions, bounds: { center, radiusMm } } = mesh;
  const chunk = new Float32Array(Math.min(positions.length, UPLOAD_COMPONENTS));
  gl.bufferData(gl.ARRAY_BUFFER, positions.length * Float32Array.BYTES_PER_ELEMENT, gl.STATIC_DRAW);
  for (let start = 0; start < positions.length; start += chunk.length) {
    const count = Math.min(chunk.length, positions.length - start);
    for (let i = 0; i < count; i += 3) {
      const x = positions[start + i]!;
      const y = positions[start + i + 1]!;
      const z = positions[start + i + 2]!;
      const m = sourceFromMesh;
      const sx = m ? m[0] * x + m[1] * y + m[2] * z + m[3] : x;
      const sy = m ? m[4] * x + m[5] * y + m[6] * z + m[7] : y;
      const sz = m ? m[8] * x + m[9] * y + m[10] * z + m[11] : z;
      chunk[i] = (sx - center.x) / radiusMm;
      chunk[i + 1] = (sy - center.y) / radiusMm;
      chunk[i + 2] = (sz - center.z) / radiusMm;
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, start * Float32Array.BYTES_PER_ELEMENT, chunk, 0, count);
  }
}

function crownNormals({ positions, indices }: RenderMesh): Float32Array {
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i]! * 3;
    const b = indices[i + 1]! * 3;
    const c = indices[i + 2]! * 3;
    const ux = positions[b]! - positions[a]!;
    const uy = positions[b + 1]! - positions[a + 1]!;
    const uz = positions[b + 2]! - positions[a + 2]!;
    const vx = positions[c]! - positions[a]!;
    const vy = positions[c + 1]! - positions[a + 1]!;
    const vz = positions[c + 2]! - positions[a + 2]!;
    const x = uy * vz - uz * vy;
    const y = uz * vx - ux * vz;
    const z = ux * vy - uy * vx;
    for (const index of [a, b, c]) {
      normals[index] = normals[index]! + x;
      normals[index + 1] = normals[index + 1]! + y;
      normals[index + 2] = normals[index + 2]! + z;
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const size = Math.hypot(normals[i]!, normals[i + 1]!, normals[i + 2]!);
    if (size > 0) {
      normals[i] = normals[i]! / size;
      normals[i + 1] = normals[i + 1]! / size;
      normals[i + 2] = normals[i + 2]! / size;
    }
  }
  return normals;
}

const SURFACE_TINTS: Record<ScanSurfaceKind, readonly [number, number, number]> = {
  scan: [1.0, 0.99, 0.96],
  opposing: [0.83, 0.85, 0.94],
  crowns: [0.68, 0.95, 1.35],
  waxup: [0.77, 1.08, 0.91],
};

// A second colour component rejects antialiased samples on crown boundaries.
export const crownPickCheck = (fdi: number) => (fdi * 79) % 251;

export function createScanRenderer(gl: WebGL2RenderingContext, mesh: RenderMesh, smooth = false, sourceFromMesh?: Matrix4) {
  const program = createProgram(gl);
  const vertices = gl.createBuffer();
  const triangles = gl.createBuffer();
  const normalBuffer = smooth ? gl.createBuffer() : null;
  const vao = gl.createVertexArray();
  const dispose = () => {
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    gl.useProgram(null);
    gl.deleteVertexArray(vao);
    gl.deleteBuffer(vertices);
    gl.deleteBuffer(triangles);
    gl.deleteBuffer(normalBuffer);
    gl.deleteProgram(program);
  };
  try {
    if (!vertices || !triangles || !vao || (smooth && !normalBuffer)) throw new Error("Could not allocate the scan mesh");
    gl.bindVertexArray(vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, vertices);
    uploadPositions(gl, mesh, sourceFromMesh);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    if (normalBuffer) {
      gl.bindBuffer(gl.ARRAY_BUFFER, normalBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, crownNormals(mesh), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(1);
      gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 0, 0);
    }
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, triangles);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, null);
    if (gl.getError() !== gl.NO_ERROR) throw new Error("Could not upload the scan mesh");
    const basisUniform = gl.getUniformLocation(program, "cameraBasis");
    const eyeUniform = gl.getUniformLocation(program, "cameraEye");
    const projectionUniform = gl.getUniformLocation(program, "perspective");
    const pickingUniform = gl.getUniformLocation(program, "picking");
    const tintUniform = gl.getUniformLocation(program, "surfaceTint");
    const boundsCenterUniform = gl.getUniformLocation(program, "boundsCenter");
    const boundsRadiusUniform = gl.getUniformLocation(program, "boundsRadius");
    const clipAxisUniform = gl.getUniformLocation(program, "clipAxis");
    const clipOffsetUniform = gl.getUniformLocation(program, "clipOffset");
    const clipSignUniform = gl.getUniformLocation(program, "clipSign");
    const { center, radiusMm } = mesh.bounds;
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.CULL_FACE);
    gl.clearColor(0, 0, 0, 0);
    return {
      dispose,
      draw(
        view: ReturnType<typeof scanView>,
        kind: ScanSurfaceKind = "scan",
        options?: {
          readonly section?: SectionPlane | null;
          readonly clear?: boolean;
          readonly picking?: boolean;
          readonly ranges?: readonly CrownDrawRange[];
          readonly selected?: number | null;
          readonly affected?: readonly number[];
        },
      ) {
        const { right, up, back, eye, near, far, tanX, tanY } = view;
        gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
        if (options?.clear) gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
        gl.useProgram(program);
        gl.bindVertexArray(vao);
        gl.uniformMatrix3fv(basisUniform, false, [
          right.x, up.x, back.x,
          right.y, up.y, back.y,
          right.z, up.z, back.z,
        ]);
        gl.uniform3f(eyeUniform, eye.x, eye.y, eye.z);
        gl.uniform4f(projectionUniform, 1 / tanX, 1 / tanY, -(far + near) / (far - near), -(2 * far * near) / (far - near));
        gl.uniform3f(boundsCenterUniform, center.x, center.y, center.z);
        gl.uniform1f(boundsRadiusUniform, radiusMm);
        const section = options?.section;
        if (section) {
          const axisIndex = section.axis === "x" ? 0 : section.axis === "y" ? 1 : 2;
          gl.uniform1i(clipAxisUniform, axisIndex);
          gl.uniform1f(clipOffsetUniform, section.offsetMm);
          gl.uniform1f(clipSignUniform, section.flip ? -1 : 1);
        } else {
          gl.uniform1i(clipAxisUniform, -1);
          gl.uniform1f(clipOffsetUniform, 0);
          gl.uniform1f(clipSignUniform, 1);
        }
        gl.uniform1i(pickingUniform, options?.picking ? 1 : 0);
        const ranges = options?.ranges;
        if (ranges?.length) {
          for (const { fdi, start, count } of ranges) {
            if (options?.picking) {
              gl.uniform3f(tintUniform, fdi / 255, crownPickCheck(fdi) / 255, 1);
            } else {
              const tint = fdi === options?.selected ? [1.46, 0.79, 0.82] :
                options?.affected?.includes(fdi) ? [1.3, 1.06, 0.86] : SURFACE_TINTS[kind];
              gl.uniform3f(tintUniform, tint[0]!, tint[1]!, tint[2]!);
            }
            gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_INT, start * Uint32Array.BYTES_PER_ELEMENT);
          }
        } else {
          const tint = SURFACE_TINTS[kind];
          if (options?.picking) gl.uniform3f(tintUniform, 0, 0, 0);
          else gl.uniform3f(tintUniform, tint[0], tint[1], tint[2]);
          gl.drawElements(gl.TRIANGLES, mesh.indices.length, gl.UNSIGNED_INT, 0);
        }
      },
    };
  } catch (error) {
    dispose();
    throw error;
  }
}
