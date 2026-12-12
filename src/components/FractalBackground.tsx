import { useEffect, useRef } from "react";
import type { ThemeName } from "../types";

const PALETTES: Record<string, [[number, number, number], [number, number, number]]> = {
  fractal: [
    [86, 255, 194],
    [48, 146, 255],
  ],
  terminal: [
    [96, 255, 130],
    [24, 120, 64],
  ],
  neon: [
    [255, 96, 214],
    [116, 96, 255],
  ],
};

function mix(a: [number, number, number], b: [number, number, number], t: number): string {
  const r = Math.round(a[0] + (b[0] - a[0]) * t);
  const g = Math.round(a[1] + (b[1] - a[1]) * t);
  const bl = Math.round(a[2] + (b[2] - a[2]) * t);
  return `${r}, ${g}, ${bl}`;
}

export function FractalBackground({ theme }: { theme: ThemeName }) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (theme === "paper") return;
    const canvas = ref.current;
    if (!canvas) return;
    const width = 420;
    const height = 260;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const palette = PALETTES[theme] || PALETTES.fractal;
    const image = ctx.createImageData(width, height);
    const cRe = -0.7269;
    const cIm = 0.1889;

    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        let zx = (x / width - 0.5) * 3.1;
        let zy = (y / height - 0.5) * 2.0;
        let iteration = 0;
        for (; iteration < 64; iteration += 1) {
          const nextX = zx * zx - zy * zy + cRe;
          const nextY = 2 * zx * zy + cIm;
          zx = nextX;
          zy = nextY;
          if (zx * zx + zy * zy > 4) break;
        }
        const index = (y * width + x) * 4;
        if (iteration >= 64) {
          image.data[index + 3] = 0;
          continue;
        }
        const t = iteration / 64;
        image.data[index] = Math.round(
          palette[0][0] + (palette[1][0] - palette[0][0]) * t,
        );
        image.data[index + 1] = Math.round(
          palette[0][1] + (palette[1][1] - palette[0][1]) * t,
        );
        image.data[index + 2] = Math.round(
          palette[0][2] + (palette[1][2] - palette[0][2]) * t,
        );
        image.data[index + 3] = Math.round(18 + (1 - t) * 95);
      }
    }
    ctx.putImageData(image, 0, 0);
  }, [theme]);

  if (theme === "paper") return null;
  return <canvas ref={ref} className="fractal-bg" aria-hidden="true" />;
}

export function fractalGlow(theme: ThemeName): string {
  const palette = PALETTES[theme] || PALETTES.fractal;
  return `rgba(${mix(palette[0], palette[1], 0.35)}, 0.55)`;
}
