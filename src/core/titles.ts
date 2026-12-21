import type { Clip, Project, TitleStyle } from './types';

export interface TitleLayout {
  lines: string[];
  lineHeight: number;
  fontSize: number;
  width: number;
  height: number;
  boxWidth: number;
  boxHeight: number;
}

export function titleStyleOf(clip: Clip): TitleStyle {
  if (!clip.title) throw new Error('clip has no title style');
  return clip.title;
}

export function layoutTitle(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  style: TitleStyle,
  project: Project,
): TitleLayout {
  const scale = project.height / 1080;
  const fontSize = Math.max(8, style.fontSize * scale);
  const letterSpacing = style.letterSpacing * scale;
  ctx.save();
  ctx.font = `${style.weight} ${fontSize}px ${style.fontFamily}`;
  ctx.letterSpacing = `${letterSpacing}px`;
  const maxWidth = project.width * 0.86;
  const raw = style.uppercase ? style.text.toUpperCase() : style.text;
  const paragraphs = raw.split('\n');
  const lines: string[] = [];
  for (const paragraph of paragraphs) {
    if (paragraph.length === 0) {
      lines.push('');
      continue;
    }
    const words = paragraph.split(/\s+/);
    let current = '';
    for (const word of words) {
      const candidate = current.length === 0 ? word : `${current} ${word}`;
      const width = ctx.measureText(candidate).width;
      if (width > maxWidth && current.length > 0) {
        lines.push(current);
        current = word;
      } else {
        current = candidate;
      }
    }
    if (current.length > 0) lines.push(current);
  }
  let widest = 0;
  for (const line of lines) widest = Math.max(widest, ctx.measureText(line).width);
  const lineHeight = fontSize * style.lineHeight;
  const padding = style.padding * scale;
  ctx.restore();
  return {
    lines,
    lineHeight,
    fontSize,
    width: widest,
    height: lineHeight * lines.length,
    boxWidth: widest + padding * 2,
    boxHeight: lineHeight * lines.length + padding * 2,
  };
}

export function drawTitle(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  project: Project,
  clip: Clip,
  transform: { x: number; y: number; scale: number; rotation: number },
): void {
  const style = clip.title;
  if (!style || style.text.trim().length === 0) return;
  const layout = layoutTitle(ctx, style, project);
  const scale = project.height / 1080;
  const centerX = project.width / 2 + transform.x * project.width;
  const centerY = project.height / 2 + transform.y * project.height;
  ctx.save();
  ctx.translate(centerX, centerY);
  ctx.rotate((transform.rotation * Math.PI) / 180);
  ctx.scale(transform.scale, transform.scale);
  ctx.font = `${style.weight} ${layout.fontSize}px ${style.fontFamily}`;
  ctx.letterSpacing = `${style.letterSpacing * scale}px`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = style.align === 'left' ? 'left' : style.align === 'right' ? 'right' : 'center';
  const anchorX = style.align === 'left' ? -layout.boxWidth / 2 + style.padding * scale : style.align === 'right' ? layout.boxWidth / 2 - style.padding * scale : 0;
  if (style.background) {
    ctx.fillStyle = style.background;
    const boxX = style.align === 'left' ? -layout.boxWidth / 2 : style.align === 'right' ? -layout.boxWidth / 2 : -layout.boxWidth / 2;
    ctx.fillRect(boxX, -layout.boxHeight / 2, layout.boxWidth, layout.boxHeight);
  }
  const startY = -layout.height / 2 + layout.lineHeight / 2;
  for (let i = 0; i < layout.lines.length; i += 1) {
    const line = layout.lines[i];
    if (line.length === 0) continue;
    const y = startY + i * layout.lineHeight;
    if (style.strokeWidth > 0) {
      ctx.lineWidth = style.strokeWidth * scale * 2;
      ctx.strokeStyle = style.strokeColor;
      ctx.lineJoin = 'round';
      ctx.miterLimit = 2;
      ctx.strokeText(line, anchorX, y);
    }
    ctx.fillStyle = style.color;
    ctx.fillText(line, anchorX, y);
  }
  ctx.restore();
}
