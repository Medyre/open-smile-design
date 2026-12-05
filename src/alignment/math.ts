import type { Matrix3 } from "../core/frames";

export type Vector3 = readonly [number, number, number];

export function add(a: Vector3, b: Vector3): Vector3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function scale(a: Vector3, factor: number): Vector3 {
  return [a[0] * factor, a[1] * factor, a[2] * factor];
}

export function dot(a: Vector3, b: Vector3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross(a: Vector3, b: Vector3): Vector3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function apply(matrix: Matrix3, point: Vector3): Vector3 {
  return [
    dot([matrix[0], matrix[1], matrix[2]], point),
    dot([matrix[3], matrix[4], matrix[5]], point),
    dot([matrix[6], matrix[7], matrix[8]], point),
  ];
}

export function fromColumns(a: Vector3, b: Vector3, c: Vector3): Matrix3 {
  return [a[0], b[0], c[0], a[1], b[1], c[1], a[2], b[2], c[2]];
}

export function transpose(m: Matrix3): Matrix3 {
  return [m[0], m[3], m[6], m[1], m[4], m[7], m[2], m[5], m[8]];
}

/** Orthonormalize two axes and complete the right-handed basis. */
export function orthogonalize(a: Vector3, b: Vector3): Matrix3 | undefined {
  const aLength = Math.hypot(...a);
  if (!(aLength > 1e-12) || !Number.isFinite(aLength)) return;
  const x = scale(a, 1 / aLength);
  const perpendicular = add(b, scale(x, -dot(x, b)));
  const bLength = Math.hypot(...perpendicular);
  if (!(bLength > 1e-12) || !Number.isFinite(bLength)) return;
  const y = scale(perpendicular, 1 / bLength);
  return fromColumns(x, y, cross(x, y));
}

export function gram(rows: readonly (readonly number[])[], size: number): number[][] {
  const result = Array.from({ length: size }, () => Array<number>(size).fill(0));
  for (const row of rows) {
    for (let i = 0; i < size; i++) {
      for (let j = i; j < size; j++) result[i]![j]! += row[i]! * row[j]!;
    }
  }
  for (let i = 0; i < size; i++) {
    for (let j = 0; j < i; j++) result[i]![j] = result[j]![i]!;
  }
  return result;
}

/** Symmetric Jacobi diagonalization for the small, normalized covariance and DLT matrices. */
export function eigenpairs(input: readonly (readonly number[])[]) {
  const size = input.length;
  const matrix = input.map((row) => [...row]);
  const vectors = Array.from({ length: size }, (_, i) =>
    Array.from({ length: size }, (_, j) => Number(i === j)),
  );
  const tolerance = 1e-14 * Math.max(...matrix.map((row, i) => Math.abs(row[i]!)));
  for (let sweep = 0; sweep < 50; sweep++) {
    let updated = false;
    for (let p = 0; p < size - 1; p++) {
      for (let q = p + 1; q < size; q++) {
        const offDiagonal = matrix[p]![q]!;
        if (Math.abs(offDiagonal) <= tolerance) continue;
        const tau = (matrix[q]![q]! - matrix[p]![p]!) / (2 * offDiagonal);
        const tangent = (tau < 0 ? -1 : 1) / (Math.abs(tau) + Math.hypot(1, tau));
        const cosine = 1 / Math.hypot(1, tangent);
        const sine = tangent * cosine;
        matrix[p]![p]! -= tangent * offDiagonal;
        matrix[q]![q]! += tangent * offDiagonal;
        matrix[p]![q] = matrix[q]![p] = 0;
        for (let k = 0; k < size; k++) {
          if (k !== p && k !== q) {
            const beforeP = matrix[k]![p]!;
            const beforeQ = matrix[k]![q]!;
            matrix[k]![p] = matrix[p]![k] = cosine * beforeP - sine * beforeQ;
            matrix[k]![q] = matrix[q]![k] = sine * beforeP + cosine * beforeQ;
          }
          const vectorP = vectors[k]![p]!;
          const vectorQ = vectors[k]![q]!;
          vectors[k]![p] = cosine * vectorP - sine * vectorQ;
          vectors[k]![q] = sine * vectorP + cosine * vectorQ;
        }
        updated = true;
      }
    }
    if (!updated) break;
  }
  return matrix.map((row, i) => ({
    value: row[i]!,
    vector: vectors.map((row) => row[i]!),
  })).sort((a, b) => a.value - b.value);
}

export function solveLinear(matrix: readonly (readonly number[])[], rhs: readonly number[]) {
  const size = rhs.length;
  const rows = matrix.map((row, i) => [...row, rhs[i]!]);
  const tolerance = 1e-13 * Math.max(...matrix.map((row, i) => Math.abs(row[i]!)));
  for (let column = 0; column < size; column++) {
    let pivot = column;
    for (let row = column + 1; row < size; row++) {
      if (Math.abs(rows[row]![column]!) > Math.abs(rows[pivot]![column]!)) pivot = row;
    }
    [rows[column], rows[pivot]] = [rows[pivot]!, rows[column]!];
    const pivotRow = rows[column]!;
    const divisor = pivotRow[column]!;
    if (!(Math.abs(divisor) > tolerance)) return;
    for (let j = column; j <= size; j++) pivotRow[j]! /= divisor;
    for (let i = 0; i < size; i++) {
      if (i === column) continue;
      const row = rows[i]!;
      const factor = row[column]!;
      for (let j = column; j <= size; j++) row[j]! -= factor * pivotRow[j]!;
    }
  }
  const result = rows.map((row) => row[size]!);
  return result.every(Number.isFinite) ? result : undefined;
}
