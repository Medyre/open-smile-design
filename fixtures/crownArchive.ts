import { crc32 } from "node:zlib";

export const ONE_CROWN = [
  "o synthetic-crown",
  "v 0 0 0",
  "v 8 0 0",
  "v 3 10 0",
  "v 1 2 7",
  "f 1 3 2",
  "f 1 2 4",
  "f 2 3 4",
  "f 3 1 4",
].join("\n");

export function fixtureEoff(): Buffer {
  const header = Buffer.from("OFF BINARY\n");
  const points = [0, 0, 0, 8, 0, 0, 3, 0, -10, 1, 7, -2];
  const faces = [[0, 2, 1], [0, 1, 3], [1, 2, 3], [2, 0, 3]];
  const result = Buffer.alloc(header.length + 12 + points.length * 4 + faces.length * 14);
  header.copy(result);
  result.writeUInt32LE(points.length / 3, 11);
  result.writeUInt32LE(faces.length, 15);
  result.writeUInt32LE(6, 19);
  points.forEach((point, i) => result.writeFloatLE(point, 23 + i * 4));
  faces.forEach((face, i) => {
    const offset = 23 + points.length * 4 + 14 * i;
    result.writeUInt16LE(3, offset);
    face.forEach((vertex, j) => result.writeUInt32LE(vertex, offset + 2 + j * 4));
  });
  return result;
}

/** Stored single entry, sufficient to exercise archive path and CRC handling in Chromium. */
export function crownArchive(path: string, mesh: Buffer): Buffer {
  const name = Buffer.from(path);
  const crc = crc32(mesh);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(0x0800, 6);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(mesh.length, 18);
  local.writeUInt32LE(mesh.length, 22);
  local.writeUInt16LE(name.length, 26);

  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(0x0800, 8);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(mesh.length, 20);
  central.writeUInt32LE(mesh.length, 24);
  central.writeUInt16LE(name.length, 28);

  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + name.length, 12);
  end.writeUInt32LE(local.length + name.length + mesh.length, 16);
  return Buffer.concat([local, name, mesh, central, name, end]);
}
