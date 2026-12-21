import { el } from './ui/dom';

const FEATURES: [string, string][] = [
  [
    'Frame-accurate timeline',
    'Multi-track cutting with split, trim, ripple delete, drag and snap. Every edit is stored in whole frames, so the preview and the exported file agree on where a cut lands.',
  ],
  [
    'Keyframes and curves',
    'Position, scale, rotation and opacity animate on a curve you can edit by dragging points, with linear, ease-in, ease-out, ease-in-out and hold segments.',
  ],
  [
    'Titles and text',
    'Real type on the timeline: size, weight, colour, stroke, tracking, line height, alignment and a background plate, all drawn at the project resolution.',
  ],
  [
    'Effects and transitions',
    'Ten live effects and thirteen transitions composite in the preview through the same renderer the export uses, so what you see is what gets written.',
  ],
  [
    'Captions without an upload',
    'Whisper runs in a worker in this tab through WebAssembly. The model downloads once from a public CDN and is cached; audio never leaves the machine.',
  ],
  [
    'Export in a worker',
    'WebCodecs encodes H.264, AV1 or VP9 and an MP4 muxer assembles the file off the main thread. The codec is probed first and reported, not assumed.',
  ],
];

const LIMITS: [string, string][] = [
  [
    'No hardware encoder choice',
    'A desktop editor picks the GPU encoder and can write 10-bit 4:2:2. The browser hands you whatever the platform exposes through WebCodecs, usually 8-bit 4:2:0, and you cannot choose the vendor path.',
  ],
  [
    'AAC is often missing',
    'Chrome on Linux and several other builds encode Opus but not AAC. When AAC is unavailable this editor muxes Opus into the MP4 and says so; some players, notably older Safari, will not read that track.',
  ],
  [
    'No local model files on disk',
    'Concat downloads its models once and keeps them on your drive. Here they live in the browser cache, are fetched from a CDN on first use, and are dropped if you clear site data.',
  ],
  [
    'No native FFmpeg',
    'Decoding goes through the browser video element, so exotic codecs the browser cannot play cannot be edited. Proxies, 10-bit sources and some camera formats are out.',
  ],
  [
    'Memory, not disk',
    'The whole project lives in RAM and IndexedDB. Long 4K timelines will hit the tab memory ceiling that a native editor would page to disk.',
  ],
  [
    'Export speed',
    'Frames are sampled by seeking the video element, then encoded. Expect single-digit to low-double-digit frames per second on a laptop rather than the hundreds a hardware encoder manages.',
  ],
];

export function mountLanding(root: HTMLElement): void {
  const header = el('header', {}, [
    el('a', { class: 'brand', href: '/' }, [el('span', { class: 'brand-mark' }), el('span', { text: 'cutline' })]),
    el('nav', { style: 'display:flex;gap:16px;align-items:center' }, [
      el('a', { class: 'small muted', href: 'https://github.com/Developer-Parth/cutline', style: 'text-decoration:none' }, ['Source']),
      el('a', { class: 'small muted', href: '#limits', style: 'text-decoration:none' }, ['Limits']),
      el('a', { class: 'primary', href: '/editor.html', style: 'text-decoration:none;padding:8px 14px;border-radius:6px' }, ['Open the editor']),
    ]),
  ]);

  const hero = el('section', {}, [
    el('h1', {}, ['Cut video in the tab.', el('br'), 'Nothing uploads.']),
    el('p', {
      class: 'lede',
      text: 'A browser video editor with a real multi-track timeline, keyframes, titles, live effects, local auto-captions and WebCodecs export to MP4. Modelled on Concat, a desktop editor written in Rust; this is an independent implementation in TypeScript.',
    }),
    el('div', { class: 'hero-actions' }, [
      el('a', { class: 'primary', href: '/editor.html', style: 'text-decoration:none;padding:10px 18px;border-radius:6px;font-weight:600' }, ['Open the editor']),
      el('a', { href: '#limits', style: 'text-decoration:none;padding:10px 18px;border-radius:6px;border:1px solid var(--line)' }, ['What a browser cannot do']),
    ]),
  ]);

  const shot = el('div', { class: 'shot' }, [
    el('img', {
      src: '/editor-shot.png',
      alt: 'The cutline editor: media bin, preview, inspector and timeline',
      style: 'width:100%;display:block',
    }),
  ]);

  const features = el('section', { class: 'section' }, [
    el('h2', {}, ['What works']),
    el(
      'div',
      { class: 'grid3' },
      FEATURES.map(([title, body]) => el('div', { class: 'card' }, [el('h3', { text: title }), el('p', { text: body })])),
    ),
  ]);

  const limits = el('section', { class: 'section', id: 'limits' }, [
    el('h2', {}, ['What it honestly cannot do']),
    el('table', { class: 'limits' }, [
      el('thead', {}, [el('tr', {}, [el('th', { text: 'Limit' }), el('th', { text: 'Why' })])]),
      el(
        'tbody',
        {},
        LIMITS.map(([title, body]) => el('tr', {}, [el('td', { text: title }), el('td', { text: body })])),
      ),
    ]),
  ]);

  const footer = el('section', { class: 'section' }, [
    el('div', { class: 'small muted', style: 'line-height:1.7' }, [
      'Independent code under the MIT licence. Concat is AGPL-3.0 and none of its source, strings or assets were copied; the behaviour and feature list were the reference.',
      el('br'),
      'Built by Parth Thukral.',
    ]),
  ]);

  root.append(el('div', { class: 'landing' }, [header, hero, shot, features, limits, footer]));
}
