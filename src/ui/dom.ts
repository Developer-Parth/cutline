type Attrs = Record<string, string | number | boolean | ((event: Event) => void) | undefined>;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  children: (Node | string | null | undefined)[] = [],
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === false) continue;
    if (key.startsWith('on') && typeof value === 'function') {
      node.addEventListener(key.slice(2).toLowerCase(), value as EventListener);
      continue;
    }
    if (key === 'class') {
      node.className = String(value);
      continue;
    }
    if (key === 'text') {
      node.textContent = String(value);
      continue;
    }
    if (value === true) {
      node.setAttribute(key, '');
      continue;
    }
    node.setAttribute(key, String(value));
  }
  for (const child of children) {
    if (child === null || child === undefined) continue;
    node.append(typeof child === 'string' ? document.createTextNode(child) : child);
  }
  return node;
}

export function clear(node: HTMLElement): void {
  while (node.firstChild) node.removeChild(node.firstChild);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export function icon(path: string): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('aria-hidden', 'true');
  const shape = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  shape.setAttribute('d', path);
  shape.setAttribute('fill', 'currentColor');
  svg.append(shape);
  return svg;
}

export const ICONS = {
  play: 'M8 5v14l11-7z',
  pause: 'M7 5h4v14H7zm6 0h4v14h-4z',
  stepBack: 'M6 5h2v14H6zm3 7l9 7V5z',
  stepForward: 'M16 5h2v14h-2zM6 5l9 7-9 7z',
  start: 'M6 5h2v14H6zm3 0l10 7-10 7z',
  end: 'M16 5h2v14h-2zM6 12l10-7v14z',
  split: 'M12 3v8m0 4v6M4 7l16 10M20 7L4 17',
  trash: 'M9 3h6l1 2h4v2H4V5h4zm-3 6h12l-1 12H7z',
  plus: 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z',
  undo: 'M12 5V2L6 7l6 5V9a6 6 0 11-6 6H4a8 8 0 108-10z',
  redo: 'M12 5V2l6 5-6 5V9a6 6 0 106 6h2a8 8 0 11-8-10z',
  export: 'M12 3l5 5h-3v7h-4V8H7zM5 18h14v3H5z',
  captions: 'M3 5h18v14H3zm3 5h4v2H6zm0 4h7v2H6zm8-4h4v2h-4zm0 4h4v2h-4z',
  close: 'M6 6l12 12M18 6L6 18',
};
