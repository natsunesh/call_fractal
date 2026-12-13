import { useEffect, useRef } from "react";
import type { ThemeName } from "../types";

type RGB = [number, number, number];

const PALETTES: Record<ThemeName, [RGB, RGB]> = {
  fractal: [
    [86, 255, 194],
    [48, 146, 255],
  ],
  terminal: [
    [96, 255, 130],
    [24, 200, 106],
  ],
  paper: [
    [180, 83, 42],
    [47, 111, 107],
  ],
  neon: [
    [255, 96, 214],
    [116, 96, 255],
  ],
};

const SIZE = 720;

function hashText(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function makeRandom(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rgba([r, g, b]: RGB, alpha: number): string {
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function pentagon(
  cx: number,
  cy: number,
  radius: number,
  rotation: number,
): [number, number][] {
  return Array.from({ length: 5 }, (_, index) => {
    const angle = rotation - Math.PI / 2 + (index * Math.PI * 2) / 5;
    return [cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius];
  });
}

function drawPentagon(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  radius: number,
  rotation: number,
  depth: number,
  palette: [RGB, RGB],
  random: () => number,
  alpha: number,
  root = false,
): void {
  if (depth < 0 || radius < 6) return;

  const points = pentagon(cx, cy, radius, rotation);

  ctx.beginPath();
  points.forEach(([x, y], index) => {
    if (index === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
  ctx.strokeStyle = rgba(palette[depth % 2], alpha);
  ctx.lineWidth = Math.max(0.65, 0.7 + depth * 0.42);
  ctx.stroke();

  // лучи от пламени к вершинам: пентагон «растёт» из огня
  if (root) {
    ctx.beginPath();
    for (const [x, y] of points) {
      const dx = x - cx;
      const dy = y - cy;
      ctx.moveTo(cx + dx * 0.42, cy + dy * 0.42);
      ctx.lineTo(x, y);
    }
    ctx.strokeStyle = rgba(palette[0], alpha * 0.62);
    ctx.lineWidth = 1.4;
    ctx.stroke();
  }

  if (depth <= 1) {
    ctx.beginPath();
    for (const [x, y] of points) {
      ctx.moveTo(cx, cy);
      ctx.lineTo(x, y);
    }
    ctx.strokeStyle = rgba(palette[1], alpha * 0.65);
    ctx.lineWidth = 0.8;
    ctx.stroke();
  }

  for (const [x, y] of points) {
    if (random() < 0.12) continue;
    drawPentagon(
      ctx,
      x,
      y,
      radius * 0.42,
      rotation + Math.PI / 5,
      depth - 1,
      palette,
      random,
      alpha * 0.6,
    );
  }
}

function flamePath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  width: number,
  height: number,
  lean: number,
): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy + height / 2);
  ctx.bezierCurveTo(
    cx - width * 0.7,
    cy + height * 0.22,
    cx - width * 0.55,
    cy - height * 0.22,
    cx + lean,
    cy - height / 2,
  );
  ctx.bezierCurveTo(
    cx + width * 0.55,
    cy - height * 0.22,
    cx + width * 0.7,
    cy + height * 0.22,
    cx,
    cy + height / 2,
  );
  ctx.closePath();
}

export function FractalBackground({
  theme,
  name = "фрактал",
}: {
  theme: ThemeName;
  name?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;

    canvas.width = SIZE;
    canvas.height = SIZE;

    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const palette = PALETTES[theme] || PALETTES.fractal;
    const seed = hashText(`${name.trim().toLowerCase() || "фрактал"}:${theme}`);
    const random = makeRandom(seed);
    const isPaper = theme === "paper";

    const cx = SIZE / 2;
    const cy = SIZE / 2 + 8;
    const rotation = ((seed % 72) / 72) * Math.PI * 2;
    const flameWidth = 96 + ((seed >>> 5) % 28);
    const flameHeight = 208 + ((seed >>> 9) % 46);
    const lean = (((seed >>> 13) % 100) - 50) * 0.34;
    const pentagonRadius = 194 + ((seed >>> 17) % 12);
    const tongues = 2 + ((seed >>> 21) % 3);

    ctx.clearRect(0, 0, SIZE, SIZE);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, pentagonRadius * 1.2);
    glow.addColorStop(0, rgba(palette[0], isPaper ? 0.16 : 0.28));
    glow.addColorStop(0.55, rgba(palette[1], isPaper ? 0.07 : 0.12));
    glow.addColorStop(1, rgba(palette[1], 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, SIZE, SIZE);

    drawPentagon(
      ctx,
      cx,
      cy,
      pentagonRadius,
      rotation,
      4,
      palette,
      random,
      isPaper ? 0.22 : 0.46,
      true,
    );

    ctx.save();
    if (!isPaper) {
      ctx.shadowBlur = 44;
      ctx.shadowColor = rgba(palette[0], 0.55);
    }
    const outer = ctx.createLinearGradient(
      cx,
      cy - flameHeight / 2,
      cx,
      cy + flameHeight / 2,
    );
    outer.addColorStop(0, rgba(palette[0], isPaper ? 0.52 : 0.95));
    outer.addColorStop(0.5, rgba(palette[1], isPaper ? 0.4 : 0.85));
    outer.addColorStop(1, rgba(palette[1], isPaper ? 0.06 : 0.16));
    flamePath(ctx, cx, cy, flameWidth, flameHeight, lean);
    ctx.fillStyle = outer;
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.globalCompositeOperation = isPaper ? "source-over" : "lighter";
    for (let i = 0; i < tongues; i += 1) {
      const t = (i + 1) / (tongues + 1);
      const tongueLean = lean * (0.4 + t * 0.6) + (random() - 0.5) * 26;
      const tongueWidth = flameWidth * (0.36 + random() * 0.2);
      const tongueHeight = flameHeight * (0.38 + random() * 0.3);
      const tongueY = cy + flameHeight * (0.18 - t * 0.16);
      flamePath(
        ctx,
        cx + (random() - 0.5) * 14,
        tongueY,
        tongueWidth,
        tongueHeight,
        tongueLean,
      );
      ctx.fillStyle = rgba(palette[i % 2], isPaper ? 0.16 : 0.28);
      ctx.fill();
    }
    ctx.restore();

    const core = ctx.createRadialGradient(
      cx,
      cy + flameHeight * 0.18,
      0,
      cx,
      cy + flameHeight * 0.18,
      flameWidth * 0.8,
    );
    core.addColorStop(0, rgba([255, 255, 255], isPaper ? 0.24 : 0.48));
    core.addColorStop(0.4, rgba(palette[0], isPaper ? 0.2 : 0.35));
    core.addColorStop(1, rgba(palette[1], 0));
    ctx.fillStyle = core;
    ctx.beginPath();
    ctx.arc(cx, cy + flameHeight * 0.18, flameWidth * 0.8, 0, Math.PI * 2);
    ctx.fill();
  }, [theme, name]);

  return <canvas ref={ref} className="fractal-bg" aria-hidden="true" />;
}

export function fractalGlow(theme: ThemeName): string {
  const palette = PALETTES[theme] || PALETTES.fractal;
  const [a, b] = palette;
  const mix: RGB = [
    Math.round(a[0] + (b[0] - a[0]) * 0.35),
    Math.round(a[1] + (b[1] - a[1]) * 0.35),
    Math.round(a[2] + (b[2] - a[2]) * 0.35),
  ];
  return `rgba(${mix[0]}, ${mix[1]}, ${mix[2]}, 0.55)`;
}
