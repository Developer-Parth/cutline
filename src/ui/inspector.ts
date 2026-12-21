import { hasKeys, valueAt } from '../core/keyframes';
import { FPS_CHOICES, RESOLUTION_CHOICES, EFFECTS, TRANSITIONS } from '../core/types';
import type { Animatable, Clip, EffectType, Project, TransitionType } from '../core/types';
import { clamp, clear, el, icon, ICONS } from './dom';
import { formatTimecode } from '../core/timecode';
import { clipEnd, sourceLimitFrames } from '../core/timeline';

export interface InspectorCallbacks {
  project: () => Project;
  selection: () => Clip | null;
  playhead: () => number;
  edit: (mutator: (project: Project, clip: Clip | null) => void) => void;
  setKeyframe: (prop: Animatable) => void;
  toggleKeyframe: (prop: Animatable) => void;
  addEffect: (type: EffectType) => void;
  removeEffect: (id: string) => void;
  setTransition: (type: TransitionType | null, duration: number) => void;
  split: () => void;
  rippleDelete: () => void;
  duplicate: () => void;
}

type Tab = 'clip' | 'effects' | 'text' | 'project';

const PROPS: { key: Animatable; label: string; min: number; max: number; step: number; suffix: string }[] = [
  { key: 'x', label: 'Position X', min: -1, max: 1, step: 0.005, suffix: '' },
  { key: 'y', label: 'Position Y', min: -1, max: 1, step: 0.005, suffix: '' },
  { key: 'scale', label: 'Scale', min: 0.05, max: 4, step: 0.01, suffix: '×' },
  { key: 'rotation', label: 'Rotation', min: -180, max: 180, step: 1, suffix: '°' },
  { key: 'opacity', label: 'Opacity', min: 0, max: 1, step: 0.01, suffix: '' },
];

export class Inspector {
  private root: HTMLElement;
  private body: HTMLElement;
  private tabs: HTMLElement;
  private callbacks: InspectorCallbacks;
  private tab: Tab = 'clip';
  private activeProp: Animatable = 'scale';
  private curve: HTMLCanvasElement | null = null;
  private dragKey = -1;

  constructor(root: HTMLElement, callbacks: InspectorCallbacks) {
    this.root = root;
    this.callbacks = callbacks;
    this.tabs = el('div', { class: 'tabs' });
    this.body = el('div', { class: 'inspector' });
    this.root.append(this.tabs, this.body);
    this.buildTabs();
  }

  private buildTabs(): void {
    clear(this.tabs);
    const entries: [Tab, string][] = [
      ['clip', 'Clip'],
      ['effects', 'Effects'],
      ['text', 'Text'],
      ['project', 'Project'],
    ];
    for (const [key, label] of entries) {
      this.tabs.append(
        el(
          'button',
          {
            class: `tab${this.tab === key ? ' active' : ''}`,
            onclick: () => {
              this.tab = key;
              this.buildTabs();
              this.render();
            },
          },
          [label],
        ),
      );
    }
  }

  render(): void {
    clear(this.body);
    const clip = this.callbacks.selection();
    if (this.tab === 'clip') this.renderClip(clip);
    else if (this.tab === 'effects') this.renderEffects(clip);
    else if (this.tab === 'text') this.renderText(clip);
    else this.renderProject();
  }

  private numberField(
    label: string,
    value: number,
    options: { min: number; max: number; step: number; suffix?: string; onChange: (value: number) => void },
  ): HTMLElement {
    const input = el('input', {
      type: 'number',
      min: options.min,
      max: options.max,
      step: options.step,
      value: String(Number(value.toFixed(4))),
      onchange: (event) => {
        const next = Number((event.target as HTMLInputElement).value);
        if (Number.isFinite(next)) options.onChange(clamp(next, options.min, options.max));
      },
    });
    return el('div', { class: 'field' }, [
      el('label', { text: label }),
      el('div', { class: 'field-row' }, [input, options.suffix ? el('span', { class: 'small muted', text: options.suffix }) : null]),
    ]);
  }

  private renderClip(clip: Clip | null): void {
    if (!clip) {
      this.body.append(el('div', { class: 'empty-hint', text: 'Select a clip on the timeline to edit it.' }));
      return;
    }
    const project = this.callbacks.project();
    const playhead = this.callbacks.playhead();
    const asset = project.assets.find((a) => a.id === clip.assetId);
    this.body.append(
      el('div', { class: 'section-title', text: clip.kind === 'title' ? 'Title clip' : asset?.name ?? 'Clip' }),
      el('div', { class: 'small muted mono' }, [
        `${formatTimecode(clip.start, project.fps)} → ${formatTimecode(clipEnd(clip), project.fps)}  ·  ${clip.duration}f`,
      ]),
    );

    const transform = el('div', { class: 'section-title', text: 'Transform' });
    this.body.append(transform);

    for (const prop of PROPS) {
      const keyed = hasKeys(clip, prop.key);
      const atFrame = clip.keyframes[prop.key]?.some((k) => k.frame === playhead - clip.start) ?? false;
      const keyButton = el(
        'button',
        {
          class: `key-btn${keyed ? ' on' : ''}${atFrame ? ' at' : ''}`,
          title: atFrame ? 'Remove keyframe at playhead' : 'Add keyframe at playhead',
          onclick: () => {
            this.callbacks.toggleKeyframe(prop.key);
            this.render();
          },
        },
        [el('span', { class: 'diamond' })],
      );
      const value = valueAt(clip, prop.key, playhead);
      const slider = el('input', {
        type: 'range',
        min: prop.min,
        max: prop.max,
        step: prop.step,
        value: String(value),
        oninput: (event) => {
          const next = Number((event.target as HTMLInputElement).value);
          this.callbacks.edit((_project, target) => {
            if (!target) return;
            if (hasKeys(target, prop.key)) {
              const local = playhead - target.start;
              const keys = target.keyframes[prop.key] ?? [];
              const existing = keys.findIndex((k) => k.frame === local);
              if (existing >= 0) keys[existing].value = next;
              else keys.push({ frame: local, value: next, ease: 'easeInOut' });
              target.keyframes[prop.key] = keys.sort((a, b) => a.frame - b.frame);
            } else {
              target.transform[prop.key] = next;
            }
          });
        },
      });
      this.body.append(
        el('div', { class: 'field' }, [
          el('label', { text: prop.label }),
          el('div', { class: 'field-row' }, [
            slider,
            el('span', { class: 'num', style: 'width:52px', text: `${value.toFixed(prop.step < 0.01 ? 3 : 2)}${prop.suffix}` }),
            keyButton,
          ]),
        ]),
      );
    }

    this.body.append(
      el('div', { class: 'section-title', text: 'Curve' }),
      el(
        'div',
        { class: 'field-row', style: 'gap:4px;flex-wrap:wrap' },
        PROPS.map((prop) =>
          el(
            'button',
            {
              class: `ghost${this.activeProp === prop.key ? ' active' : ''}`,
              style: this.activeProp === prop.key ? 'border-color:var(--accent);color:var(--text)' : '',
              onclick: () => {
                this.activeProp = prop.key;
                this.render();
              },
            },
            [prop.label.replace('Position ', '')],
          ),
        ),
      ),
    );
    const curve = el('canvas', { class: 'curve', width: '520', height: '192' }) as HTMLCanvasElement;
    this.curve = curve;
    this.body.append(curve);
    this.drawCurve(clip, this.activeProp);

    this.body.append(el('div', { class: 'section-title', text: 'Timing' }));
    this.body.append(
      this.numberField('Speed', clip.speed, {
        min: 0.1,
        max: 4,
        step: 0.05,
        suffix: '×',
        onChange: (value) =>
          this.callbacks.edit((_project, target) => {
            if (target) target.speed = value;
          }),
      }),
      this.numberField('Volume', clip.volume, {
        min: 0,
        max: 2,
        step: 0.01,
        onChange: (value) =>
          this.callbacks.edit((_project, target) => {
            if (target) target.volume = value;
          }),
      }),
    );

    const maxFrames = sourceLimitFrames(project, clip);
    this.body.append(
      el('div', { class: 'small muted' }, [
        clip.kind === 'title'
          ? 'Title length is free.'
          : `Source allows ${maxFrames} frames at ${clip.speed}× from this in-point.`,
      ]),
    );

    this.body.append(el('div', { class: 'section-title', text: 'Transition in' }));
    const transition = clip.transitionIn;
    const select = el(
      'select',
      {
        onchange: (event) => {
          const value = (event.target as HTMLSelectElement).value as TransitionType | '';
          this.callbacks.setTransition(value === '' ? null : value, transition?.duration ?? Math.round(project.fps / 2));
          this.render();
        },
      },
      [
        el('option', { value: '', selected: !transition }, ['None']),
        ...TRANSITIONS.map((entry) => el('option', { value: entry.type, selected: transition?.type === entry.type }, [entry.label])),
      ],
    );
    this.body.append(el('div', { class: 'field' }, [el('label', { text: 'Type' }), select]));
    if (transition) {
      this.body.append(
        this.numberField('Frames', transition.duration, {
          min: 1,
          max: Math.max(1, Math.round(project.fps * 2)),
          step: 1,
          onChange: (value) => this.callbacks.setTransition(transition.type, Math.round(value)),
        }),
      );
    }

    this.body.append(
      el('div', { class: 'field-row', style: 'margin-top:6px' }, [
        el('button', { onclick: () => this.callbacks.split() }, [icon(ICONS.split), 'Split']),
        el('button', { onclick: () => this.callbacks.duplicate() }, ['Duplicate']),
        el('button', { onclick: () => this.callbacks.rippleDelete() }, [icon(ICONS.trash), 'Ripple delete']),
      ]),
    );
  }

  private drawCurve(clip: Clip, prop: Animatable): void {
    const canvas = this.curve;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const width = canvas.width;
    const height = canvas.height;
    const dpr = 2;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width / dpr, height / dpr);
    const w = width / dpr;
    const h = height / dpr;
    const spec = PROPS.find((p) => p.key === prop) ?? PROPS[0];
    const keys = clip.keyframes[prop] ?? [];
    const span = Math.max(1, clip.duration);
    const toX = (frame: number): number => (frame / span) * (w - 24) + 12;
    const toY = (value: number): number => h - 14 - ((value - spec.min) / (spec.max - spec.min)) * (h - 28);

    ctx.strokeStyle = '#1d222a';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i += 1) {
      const y = 14 + (i / 4) * (h - 28);
      ctx.beginPath();
      ctx.moveTo(12, y);
      ctx.lineTo(w - 12, y);
      ctx.stroke();
    }
    ctx.strokeStyle = '#3b4a66';
    ctx.beginPath();
    for (let frame = 0; frame <= span; frame += Math.max(1, Math.round(span / 120))) {
      const value = valueAt(clip, prop, clip.start + frame);
      const x = toX(frame);
      const y = toY(value);
      if (frame === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.fillStyle = '#8ea6ff';
    for (const key of keys) {
      ctx.beginPath();
      ctx.arc(toX(key.frame), toY(key.value), 3.4, 0, Math.PI * 2);
      ctx.fill();
    }
    if (keys.length === 0) {
      ctx.fillStyle = '#5b6270';
      ctx.font = '10px ui-monospace, Menlo, monospace';
      ctx.fillText('no keys · value is constant', 14, 18);
    }

    const frameFromEvent = (event: PointerEvent): { frame: number; value: number } => {
      const rect = canvas.getBoundingClientRect();
      const x = ((event.clientX - rect.left) / rect.width) * w;
      const y = ((event.clientY - rect.top) / rect.height) * h;
      const frame = clamp(Math.round(((x - 12) / (w - 24)) * span), 0, span);
      const value = clamp(spec.min + ((h - 14 - y) / (h - 28)) * (spec.max - spec.min), spec.min, spec.max);
      return { frame, value };
    };

    canvas.onpointerdown = (event) => {
      const point = frameFromEvent(event);
      if (event.altKey || event.button === 2) {
        this.callbacks.edit((_project, target) => {
          if (!target) return;
          const list = target.keyframes[prop];
          if (!list) return;
          target.keyframes[prop] = list.filter((k) => Math.abs(k.frame - point.frame) > 2);
        });
        this.render();
        return;
      }
      const index = keys.findIndex((k) => Math.abs(toX(k.frame) - ((point.frame / span) * (w - 24) + 12)) < 6);
      this.dragKey = index;
      if (index < 0) {
        this.callbacks.edit((_project, target) => {
          if (!target) return;
          const list = target.keyframes[prop] ?? [];
          list.push({ frame: point.frame, value: point.value, ease: 'easeInOut' });
          target.keyframes[prop] = list.sort((a, b) => a.frame - b.frame);
        });
        this.render();
        return;
      }
      canvas.setPointerCapture(event.pointerId);
    };
    canvas.onpointermove = (event) => {
      if (this.dragKey < 0) return;
      const point = frameFromEvent(event);
      this.callbacks.edit((_project, target) => {
        if (!target) return;
        const list = target.keyframes[prop];
        if (!list) return;
        list[this.dragKey] = { ...list[this.dragKey], value: point.value };
        target.keyframes[prop] = list.sort((a, b) => a.frame - b.frame);
      });
    };
    canvas.onpointerup = () => {
      this.dragKey = -1;
    };
  }

  private renderEffects(clip: Clip | null): void {
    if (!clip) {
      this.body.append(el('div', { class: 'empty-hint', text: 'Select a clip to add effects.' }));
      return;
    }
    const select = el(
      'select',
      {
        onchange: (event) => {
          const value = (event.target as HTMLSelectElement).value as EffectType | '';
          if (value) this.callbacks.addEffect(value);
          (event.target as HTMLSelectElement).value = '';
        },
      },
      [
        el('option', { value: '' }, ['Add an effect…']),
        ...(Object.keys(EFFECTS) as EffectType[]).map((type) => el('option', { value: type }, [EFFECTS[type].label])),
      ],
    );
    this.body.append(select);
    if (clip.effects.length === 0) {
      this.body.append(el('div', { class: 'small muted' }, ['No effects. Effects render live in the preview and in the export.']));
    }
    for (const effect of clip.effects) {
      const spec = EFFECTS[effect.type];
      this.body.append(
        el('div', { class: 'effect-row' }, [
          el('div', {}, [
            el('div', { class: 'small', text: spec.label }),
            el('input', {
              type: 'range',
              min: spec.min,
              max: spec.max,
              step: spec.step,
              value: String(effect.amount),
              oninput: (event) => {
                const next = Number((event.target as HTMLInputElement).value);
                this.callbacks.edit((_project, target) => {
                  const found = target?.effects.find((e) => e.id === effect.id);
                  if (found) found.amount = next;
                });
              },
            }),
          ]),
          el('span', { class: 'num mono', text: `${effect.amount.toFixed(spec.step >= 1 ? 0 : 2)}${spec.unit}` }),
          el(
            'button',
            { class: 'ghost', title: 'Remove effect', onclick: () => this.callbacks.removeEffect(effect.id) },
            [icon(ICONS.close)],
          ),
        ]),
      );
    }
  }

  private renderText(clip: Clip | null): void {
    if (!clip || clip.kind !== 'title' || !clip.title) {
      this.body.append(el('div', { class: 'empty-hint', text: 'Add a title to edit text.' }));
      return;
    }
    const style = clip.title;
    const update = (mutator: (target: NonNullable<Clip['title']>) => void): void => {
      this.callbacks.edit((_project, target) => {
        if (target?.title) mutator(target.title);
      });
    };
    this.body.append(
      el('textarea', {
        rows: 3,
        value: style.text,
        oninput: (event) => update((title) => {
          title.text = (event.target as HTMLTextAreaElement).value;
        }),
      }),
      this.numberField('Size', style.fontSize, { min: 12, max: 400, step: 1, onChange: (v) => update((t) => { t.fontSize = v; }) }),
      this.numberField('Weight', style.weight, { min: 100, max: 900, step: 100, onChange: (v) => update((t) => { t.weight = v; }) }),
      this.numberField('Letter', style.letterSpacing, { min: -10, max: 40, step: 0.5, onChange: (v) => update((t) => { t.letterSpacing = v; }) }),
      this.numberField('Line', style.lineHeight, { min: 0.7, max: 2.4, step: 0.05, onChange: (v) => update((t) => { t.lineHeight = v; }) }),
      this.numberField('Stroke', style.strokeWidth, { min: 0, max: 24, step: 0.5, onChange: (v) => update((t) => { t.strokeWidth = v; }) }),
    );
    this.body.append(
      el('div', { class: 'field' }, [
        el('label', { text: 'Colour' }),
        el('input', {
          type: 'color',
          value: style.color,
          oninput: (event) => update((t) => {
            t.color = (event.target as HTMLInputElement).value;
          }),
        }),
      ]),
      el('div', { class: 'field' }, [
        el('label', { text: 'Stroke col.' }),
        el('input', {
          type: 'color',
          value: style.strokeColor,
          oninput: (event) => update((t) => {
            t.strokeColor = (event.target as HTMLInputElement).value;
          }),
        }),
      ]),
      el('div', { class: 'field' }, [
        el('label', { text: 'Align' }),
        el(
          'select',
          {
            onchange: (event) => update((t) => {
              t.align = (event.target as HTMLSelectElement).value as 'left' | 'center' | 'right';
            }),
          },
          ['left', 'center', 'right'].map((value) => el('option', { value, selected: style.align === value }, [value])),
        ),
      ]),
      el('div', { class: 'field' }, [
        el('label', { text: 'Plate' }),
        el('input', {
          type: 'text',
          value: style.background,
          placeholder: 'rgba(0,0,0,0.5)',
          oninput: (event) => update((t) => {
            t.background = (event.target as HTMLInputElement).value;
          }),
        }),
      ]),
      el('label', { class: 'small muted', style: 'display:flex;gap:6px;align-items:center' }, [
        el('input', {
          type: 'checkbox',
          checked: style.uppercase,
          onchange: (event) => update((t) => {
            t.uppercase = (event.target as HTMLInputElement).checked;
          }),
        }),
        'Uppercase',
      ]),
    );
  }

  private renderProject(): void {
    const project = this.callbacks.project();
    this.body.append(
      el('div', { class: 'section-title', text: 'Sequence' }),
      el('div', { class: 'field' }, [
        el('label', { text: 'Name' }),
        el('input', {
          type: 'text',
          value: project.name,
          onchange: (event) => this.callbacks.edit((target) => {
            target.name = (event.target as HTMLInputElement).value;
          }),
        }),
      ]),
      el('div', { class: 'field' }, [
        el('label', { text: 'Frame rate' }),
        el(
          'select',
          {
            onchange: (event) => this.callbacks.edit((target) => {
              target.fps = Number((event.target as HTMLSelectElement).value);
            }),
          },
          FPS_CHOICES.map((fps) => el('option', { value: String(fps), selected: project.fps === fps }, [`${fps} fps`])),
        ),
      ]),
      el('div', { class: 'field' }, [
        el('label', { text: 'Resolution' }),
        el(
          'select',
          {
            onchange: (event) => {
              const entry = RESOLUTION_CHOICES[Number((event.target as HTMLSelectElement).value)];
              this.callbacks.edit((target) => {
                target.width = entry.width;
                target.height = entry.height;
              });
            },
          },
          RESOLUTION_CHOICES.map((entry, index) =>
            el('option', { value: String(index), selected: project.width === entry.width && project.height === entry.height }, [
              `${entry.label} · ${entry.width}×${entry.height}`,
            ]),
          ),
        ),
      ]),
      el('div', { class: 'field' }, [
        el('label', { text: 'Background' }),
        el('input', {
          type: 'color',
          value: project.background,
          oninput: (event) => this.callbacks.edit((target) => {
            target.background = (event.target as HTMLInputElement).value;
          }),
        }),
      ]),
      el('div', { class: 'section-title', text: 'Tracks' }),
      el(
        'div',
        { class: 'small muted' },
        [`${project.tracks.length} tracks · ${project.clips.length} clips · ${project.assets.length} media`],
      ),
      el('div', { class: 'small muted' }, ['Everything here runs in this tab. No uploads, no account.']),
    );
  }
}
