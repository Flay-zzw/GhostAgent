import { createCanvas, Path2D } from '@napi-rs/canvas';
import type { SKRSContext2D } from '@napi-rs/canvas';
import type { Layout } from './editorial.ts';

const palettes = {
  mint: ['#102f2a', '#1c5246', '#a1e9c0'],
  blue: ['#182744', '#294977', '#a9caff'],
  amber: ['#34251d', '#65412d', '#ffd299']
};
export type Theme = keyof typeof palettes;
export const themes = Object.keys(palettes) as Theme[];
export const coverColors = ['accent', 'light', 'white'] as const;
type CoverLayer = { path: string; color: typeof coverColors[number]; fill: boolean; opacity: number; width: number };
export type CoverGraphic = { layers: CoverLayer[] };
const fonts = '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", sans-serif';
const lineBreaks = new Intl.Segmenter('zh-CN', { granularity: 'word' });

function wrap(context: SKRSContext2D, text: string, width: number) {
  const lines = [];
  let line = '';
  for (const { segment } of lineBreaks.segment(text)) {
    if (line && context.measureText(line + segment).width > width) {
      lines.push(line.trimEnd());
      line = '';
    }
    for (const character of segment) {
      if (line && context.measureText(line + character).width > width) {
        lines.push(line.trimEnd());
        line = '';
      }
      line += character;
    }
    line = line.trimStart();
  }
  if (line) lines.push(line.trimEnd());
  return lines;
}

export function validatedCoverGraphic(graphic: CoverGraphic): CoverGraphic {
  if (!Array.isArray(graphic?.layers) || graphic.layers.length < 2 || graphic.layers.length > 12) {
    throw new Error('Codex 返回的封面需要 2–12 个绘图图层。');
  }
  const layers = graphic.layers.map(layer => {
    if (!layer || typeof layer.path !== 'string' || layer.path.length > 1600 || !/^\s*[Mm][MmLlHhVvCcSsQqTtAaZz\d.,+\s-]+$/.test(layer.path) ||
        !coverColors.includes(layer.color) || typeof layer.fill !== 'boolean' || !Number.isFinite(layer.opacity) ||
        layer.opacity < 0.1 || layer.opacity > 1 || !Number.isFinite(layer.width) || layer.width < 1 || layer.width > 20) {
      throw new Error('Codex 返回的封面图层参数无效。');
    }
    const path = new Path2D(layer.path);
    const [left, top, right, bottom] = path.getBounds();
    if (![left, top, right, bottom].every(value => Number.isFinite(value) && value >= -40 && value <= 560) || right <= left && bottom <= top) {
      throw new Error('Codex 返回的封面路径超出画布范围或没有可绘制的内容。');
    }
    return { path: layer.path, color: layer.color, fill: layer.fill, opacity: layer.opacity, width: layer.width };
  });
  return { layers };
}

export function renderCover({ title, day, layout }: { title: string; day: string; layout: Layout }) {
  const canvas = createCanvas(1200, 630);
  const context = canvas.getContext('2d');
  const [dark, light, accent] = palettes[layout.theme];
  const background = context.createLinearGradient(0, 630, 1200, 0);
  background.addColorStop(0, dark);
  background.addColorStop(1, light);
  context.fillStyle = background;
  context.fillRect(0, 0, canvas.width, canvas.height);

  if (layout.coverGraphic) {
    const colors = { accent, light, white: '#ffffff' };
    context.save();
    context.translate(656, 30);
    context.beginPath();
    context.rect(0, 0, 520, 520);
    context.clip();
    context.lineJoin = 'round';
    context.lineCap = 'round';
    for (const layer of layout.coverGraphic.layers) {
      const path = new Path2D(layer.path);
      context.globalAlpha = layer.opacity;
      context.fillStyle = colors[layer.color];
      context.strokeStyle = colors[layer.color];
      context.lineWidth = layer.width;
      if (layer.fill) context.fill(path);
      else context.stroke(path);
    }
    context.restore();
  } else {
    context.strokeStyle = `${accent}33`;
    context.lineWidth = 2;
    for (const radius of [158, 198, 238, 278]) {
      context.beginPath();
      context.arc(1140, 112, radius, 0, Math.PI * 2);
      context.stroke();
    }
  }
  context.fillStyle = accent;
  context.fillRect(84, 90, 36, 5);
  context.font = `600 24px ${fonts}`;
  context.fillText(layout.category, 139, 102);
  context.fillText(day, 84, 554);
  context.textAlign = 'right';
  context.fillText('GhostAgent', 1116, 554);
  context.textAlign = 'left';

  const width = layout.coverGraphic && title.length < 68 ? 720 : 1010;
  let size = 82;
  let lines;
  do {
    context.font = `700 ${size}px ${fonts}`;
    lines = wrap(context, title.replace(/\s+/g, ' '), width);
    if (lines.length <= 4) break;
    size -= 4;
  } while (size >= 38);
  if (lines.length > 4) {
    lines = lines.slice(0, 4);
    lines[3] = `${lines[3].slice(0, -2)}…`;
  }
  const step = size * 1.2;
  const baseline = 320 + size * 0.35 - (lines.length - 1) * step / 2;
  context.fillStyle = '#ffffff';
  if (layout.coverGraphic) {
    context.shadowColor = dark;
    context.shadowBlur = 12;
  }
  lines.forEach((line, index) => context.fillText(line, 84, baseline + index * step, width));
  return canvas.toBuffer('image/png');
}
