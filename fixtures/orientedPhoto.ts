/** Four colored quadrants encoded as a 320×240 JPEG with EXIF rotation 6. */
export function orientedPhoto(): string {
  const canvas = document.createElement("canvas");
  canvas.width = 320;
  canvas.height = 240;
  const ctx = canvas.getContext("2d")!;
  ["#f00000", "#00f000", "#0000f0", "#f0f000"].forEach((color, index) => {
    ctx.fillStyle = color;
    ctx.fillRect((index % 2) * 160, Math.floor(index / 2) * 120, 160, 120);
  });
  const jpeg = atob(canvas.toDataURL("image/jpeg").split(",")[1]!);
  // APP1, Exif identifier, little-endian TIFF, one IFD0 SHORT orientation tag.
  const app1 = String.fromCharCode(
    0xff, 0xe1, 0, 34, 0x45, 0x78, 0x69, 0x66, 0, 0,
    0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 0x01,
    3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0,
  );
  return btoa(jpeg.slice(0, 2) + app1 + jpeg.slice(2));
}
