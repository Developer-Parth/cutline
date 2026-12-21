# cutline

A video editor that runs in the browser. Modelled on the desktop editor [Concat](https://github.com/jub0t/Concat); an independent implementation in TypeScript, not a port and not a copy of its code.

Open the editor: `/editor.html` · a demo project loads at `/editor.html?demo=1`

## What works

- Media import for video, audio and stills, kept in the browser (IndexedDB for persistence, object URLs for playback). Nothing is uploaded.
- Preview player with frame-accurate scrubbing: every timeline position is a whole frame, source time is derived from it, and the same compositor draws the preview and the export.
- Multi-track timeline: split, trim on either edge, ripple delete, drag to move, snap to clip edges and the playhead, zoom with the mouse.
- Keyframes on position, scale, rotation and opacity, with linear, ease-in, ease-out, ease-in-out and hold segments, edited on a draggable curve.
- Titles with size, weight, colour, stroke, tracking, line height, alignment and a background plate.
- Ten live effects and thirteen transitions, composited through the same renderer as the export.
- Auto-captions through Whisper in a worker (transformers.js over WebAssembly, model fetched from a public CDN once and cached, audio never leaves the tab).
- Export to MP4: WebCodecs video encode plus AAC or Opus audio, muxed in a worker with `mp4-muxer`. Codec support is probed and reported in the interface before it starts.

## What a browser cannot do

Stated on the landing page as well:

- No hardware encoder choice, no 10-bit 4:2:2. WebCodecs gives whatever the platform exposes, usually 8-bit 4:2:0.
- AAC encoding is missing in several Chrome builds; the export falls back to Opus inside the MP4 and says so.
- Models live in the browser cache, not on disk.
- No FFmpeg: a codec the browser cannot decode cannot be edited, and there are no proxies.
- Projects live in RAM and IndexedDB, so very long 4K timelines hit the tab memory ceiling.
- Export speed is bound by seeking a video element per frame, typically single-digit to low-double-digit frames per second.

## Commands

```
npm install
npm run dev          # development server
npm run build        # typecheck and bundle
npm test             # unit tests: timeline maths, keyframe interpolation
npm run test:e2e     # headless Chrome: renders and exports a real MP4, prints duration and size
```

`tests/e2e/fixtures.sh` regenerates the two test clips with ffmpeg.

## Layout

- `src/core` — the model and the pure parts: frame maths, timeline operations, keyframe curves, the canvas compositor, audio mixdown, the export pipeline and its worker, the caption worker.
- `src/ui` — the editor shell: layout, timeline canvas with hit testing, inspector with the curve editor, keyboard shortcuts, export dialog.

## Licence

MIT. Concat is AGPL-3.0; none of its source, strings or assets were used.
