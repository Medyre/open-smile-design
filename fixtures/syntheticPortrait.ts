/** Drawn from geometric primitives, with no source image or personal data. */
export function syntheticPortrait(): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 640;
  const ctx = canvas.getContext("2d")!;
  const ellipse = (x: number, y: number, rx: number, ry: number, color: string) => {
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  };

  ctx.fillStyle = "#6f687b";
  ctx.fillRect(0, 0, 640, 640);
  ellipse(320, 683, 225, 120, "#423d50");
  ellipse(320, 537, 55, 99, "#a76e60");
  ellipse(320, 326, 159, 247, "#c98e77");
  ellipse(320, 166, 158, 98, "#4b3040");
  for (const x of [246, 394]) {
    ellipse(x, 300, 33, 13, "#e8c3b0");
    ellipse(x, 300, 12, 12, "#493647");
    ellipse(x + 3, 297, 3, 3, "#f5dac8");
  }
  ellipse(320, 382, 27, 18, "#b47a6b");
  ellipse(320, 471, 88, 34, "#965359");
  ellipse(320, 474, 79, 23, "#482c3b");
  for (let i = -2; i <= 2; i++) {
    ellipse(320 + 23 * i, 474 + (i % 2) * 2, 10, 8, "#e2cbb9");
  }
  return canvas.toDataURL("image/png").split(",")[1]!;
}
