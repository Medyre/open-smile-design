import { backProjectPhotoToSource, invertMatrix4, type Matrix4, type PhotoCamera, type Point3 } from "../src/core/frames";
import { exportSourceStl, placeMeshInSource, type SourceTriangleMesh } from "../src/scan";
import { createCrownForm } from "../src/teeth";

const scanOrigin = { x: 128, y: -82, z: 902 };
const offset = { x: 47, y: -28, z: 17 };

function onScan(x: number, y: number): Point3 {
  return { x: scanOrigin.x + x, y: scanOrigin.y + y, z: scanOrigin.z };
}

function inWaxup(point: Point3): Point3 {
  return { x: point.x - offset.x, y: point.y - offset.y, z: point.z - offset.z };
}

const landmarkXY = [[-26, -14], [0, -17], [24, -15], [24, 16], [0, 16], [-25, 14]] as const;

export function makeWaxupSetup(photoWidth: number, photoHeight: number) {
  const position = [0, 33, 235];
  const pitch = 0.33;
  const yaw = 0.29;
  const c = Math.cos;
  const s = Math.sin;
  const rotation = [
    [c(yaw), 0, s(yaw)],
    [s(pitch) * s(yaw), c(pitch), -s(pitch) * c(yaw)],
    [-c(pitch) * s(yaw), s(pitch), c(pitch) * c(yaw)],
  ] as const;
  const rows = rotation.map((row, i) => [
    ...row, position[i]! - row[0] * scanOrigin.x - row[1] * scanOrigin.y - row[2] * scanOrigin.z,
  ]);
  const transform = [...rows[0]!, ...rows[1]!, ...rows[2]!, 0, 0, 0, 1] as Matrix4;
  const camera: PhotoCamera = {
    intrinsics: [1070, 0, photoWidth / 2, 0, 1070, photoHeight / 2, 0, 0, 1],
    extrinsics: { "camera<-source": transform },
    residual: { px: 0, mm: 0 },
  };

  const corners = [onScan(-32, -21), onScan(32, -21), onScan(32, 21), onScan(-32, 21)];
  const obj = corners.map(({ x, y, z }) => `v ${x} ${y} ${z}`).join("\n") + "\nf 1 2 3 4\n";
  const scanners = landmarkXY.map(([x, y]) => onScan(x, y));

  // Small landmarks sit outside the mouth and can be selected in the 3D views.
  const waxupSurfaces: SourceTriangleMesh[] = landmarkXY.map(([x, y]) => {
    const square = [onScan(x - 1.7, y - 1.7), onScan(x + 1.7, y - 1.7), onScan(x + 1.7, y + 1.7), onScan(x - 1.7, y + 1.7)]
      .map(inWaxup);
    return { frame: "source", positions: new Float64Array(square.flatMap((p) => [p.x, p.y, p.z])), indices: Uint32Array.of(0, 1, 2, 0, 2, 3) };
  });
  const cameraToSource = invertMatrix4(transform);
  const forms = [13, 12, 11, 21, 22, 23] as const;
  const xPositions = [-76, -47, -17, 18, 48, 76];
  for (const [index, fdi] of forms.entries()) {
    const p = backProjectPhotoToSource(camera, {
      x: photoWidth * 0.509 + xPositions[index]!,
      y: photoHeight * 0.628 - Math.abs(xPositions[index]!) / 38,
    }, 229);
    const moved = inWaxup(p);
    const placement: Matrix4 = [
      cameraToSource[0], cameraToSource[1], cameraToSource[2], moved.x,
      cameraToSource[4], cameraToSource[5], cameraToSource[6], moved.y,
      cameraToSource[8], cameraToSource[9], cameraToSource[10], moved.z,
      0, 0, 0, 1,
    ];
    waxupSurfaces.push(placeMeshInSource(createCrownForm(fdi, { family: "ovoid", parameters: { lengthMm: 7.6 } }), placement));
  }
  return { camera, obj, waxup: exportSourceStl(waxupSurfaces), pairs: scanners.map((source) => ({ source, waxup: inWaxup(source) })), offset };
}

export function makeSharedFrameSetup() {
  const columns = 13;
  const rows = 11;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < columns; x++) {
      positions.push(115 + 3 * x, -70 + 3 * y, 894 + 3.5 * Math.sin(x / 2) * Math.cos(y / 3));
      if (x > 0 && y > 0) {
        const i = y * columns + x;
        indices.push(i - columns - 1, i - columns, i - 1, i - columns, i, i - 1);
      }
    }
  }
  const baseline: SourceTriangleMesh = { frame: "source", positions: Float64Array.from(positions), indices: Uint32Array.from(indices) };
  const modified = Float64Array.from(positions);
  for (let y = 7; y < rows; y++) {
    for (let x = 3; x < 10; x++) modified[(y * columns + x) * 3 + 2]! += 2;
  }
  return { scan: exportSourceStl([baseline]), waxup: exportSourceStl([{ ...baseline, positions: modified }]) };
}
