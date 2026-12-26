import { createCanvas } from '@napi-rs/canvas';
import type { SKRSContext2D } from '@napi-rs/canvas';
import type { Layout } from './editorial.ts';

const palettes = {
  mint: ['#102f2a', '#1c5246', '#a1e9c0'],
  blue: ['#182744', '#294977', '#a9caff'],
  amber: ['#34251d', '#65412d', '#ffd299']
};
export type Theme = keyof typeof palettes;
export const themes = Object.keys(palettes) as Theme[];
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

export function renderCover({ title, day, layout }: { title: string; day: string; layout: Layout }) {
  const canvas = createCanvas(1200, 630);
  const context = canvas.getContext('2d');
  const [dark, light, accent] = palettes[layout.theme];
  const background = context.createLinearGradient(0, 630, 1200, 0);
  background.addColorStop(0, dark);
  background.addColorStop(1, light);
  context.fillStyle = background;
  context.fillRect(0, 0, canvas.width, canvas.height);

  context.strokeStyle = `${accent}33`;
  context.lineWidth = 2;
  for (const radius of [158, 198, 238, 278]) {
    context.beginPath();
    context.arc(1140, 112, radius, 0, Math.PI * 2);
    context.stroke();
  }
  context.fillStyle = accent;
  context.fillRect(84, 90, 36, 5);
  context.font = `600 24px ${fonts}`;
  context.fillText(layout.category, 139, 102);
  context.fillText(day, 84, 554);
  context.textAlign = 'right';
  context.fillText('GhostAgent', 1116, 554);
  context.textAlign = 'left';

  const width = 1010;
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
  lines.forEach((line, index) => context.fillText(line, 84, baseline + index * step, width));
  return canvas.toBuffer('image/png');
}
