export type Id = string;

export type AssetKind = 'video' | 'audio' | 'image';

export interface Asset {
  id: Id;
  name: string;
  kind: AssetKind;
  width: number;
  height: number;
  durationSec: number;
  mime: string;
  hasAudio: boolean;
}

export type EaseKind = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' | 'hold';

export interface Keyframe {
  frame: number;
  value: number;
  ease: EaseKind;
}

export type Animatable = 'x' | 'y' | 'scale' | 'rotation' | 'opacity';

export interface Transform {
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
}

export type EffectType =
  | 'brightness'
  | 'contrast'
  | 'saturation'
  | 'hue'
  | 'blur'
  | 'grayscale'
  | 'sepia'
  | 'invert'
  | 'vignette'
  | 'pixelate';

export interface EffectInstance {
  id: Id;
  type: EffectType;
  amount: number;
}

export type TransitionType =
  | 'crossfade'
  | 'dipBlack'
  | 'dipWhite'
  | 'wipeLeft'
  | 'wipeRight'
  | 'wipeUp'
  | 'wipeDown'
  | 'slideLeft'
  | 'slideRight'
  | 'zoomIn'
  | 'zoomOut'
  | 'circle'
  | 'blurDissolve';

export interface Transition {
  type: TransitionType;
  duration: number;
}

export type Align = 'left' | 'center' | 'right';

export interface TitleStyle {
  text: string;
  fontFamily: string;
  fontSize: number;
  weight: number;
  color: string;
  strokeColor: string;
  strokeWidth: number;
  align: Align;
  background: string;
  padding: number;
  letterSpacing: number;
  lineHeight: number;
  uppercase: boolean;
}

export interface Clip {
  id: Id;
  trackId: Id;
  assetId: Id | null;
  kind: 'media' | 'title';
  start: number;
  duration: number;
  inSec: number;
  speed: number;
  volume: number;
  transform: Transform;
  keyframes: Partial<Record<Animatable, Keyframe[]>>;
  effects: EffectInstance[];
  transitionIn: Transition | null;
  title: TitleStyle | null;
}

export interface Track {
  id: Id;
  kind: 'video' | 'audio';
  name: string;
  muted: boolean;
  hidden: boolean;
  locked: boolean;
}

export interface Project {
  version: 1;
  id: Id;
  name: string;
  fps: number;
  width: number;
  height: number;
  background: string;
  tracks: Track[];
  clips: Clip[];
  assets: Asset[];
}

export interface EffectSpec {
  label: string;
  min: number;
  max: number;
  step: number;
  initial: number;
  unit: string;
}

export const EFFECTS: Record<EffectType, EffectSpec> = {
  brightness: { label: 'Brightness', min: 0, max: 2, step: 0.01, initial: 1.15, unit: '' },
  contrast: { label: 'Contrast', min: 0, max: 2, step: 0.01, initial: 1.2, unit: '' },
  saturation: { label: 'Saturation', min: 0, max: 2, step: 0.01, initial: 1.4, unit: '' },
  hue: { label: 'Hue shift', min: -180, max: 180, step: 1, initial: 20, unit: 'deg' },
  blur: { label: 'Blur', min: 0, max: 40, step: 0.5, initial: 6, unit: 'px' },
  grayscale: { label: 'Grayscale', min: 0, max: 1, step: 0.01, initial: 1, unit: '' },
  sepia: { label: 'Sepia', min: 0, max: 1, step: 0.01, initial: 0.8, unit: '' },
  invert: { label: 'Invert', min: 0, max: 1, step: 0.01, initial: 1, unit: '' },
  vignette: { label: 'Vignette', min: 0, max: 1, step: 0.01, initial: 0.65, unit: '' },
  pixelate: { label: 'Pixelate', min: 2, max: 48, step: 1, initial: 16, unit: 'px' },
};

export const TRANSITIONS: { type: TransitionType; label: string }[] = [
  { type: 'crossfade', label: 'Crossfade' },
  { type: 'dipBlack', label: 'Dip to black' },
  { type: 'dipWhite', label: 'Dip to white' },
  { type: 'wipeLeft', label: 'Wipe left' },
  { type: 'wipeRight', label: 'Wipe right' },
  { type: 'wipeUp', label: 'Wipe up' },
  { type: 'wipeDown', label: 'Wipe down' },
  { type: 'slideLeft', label: 'Slide left' },
  { type: 'slideRight', label: 'Slide right' },
  { type: 'zoomIn', label: 'Zoom in' },
  { type: 'zoomOut', label: 'Zoom out' },
  { type: 'circle', label: 'Circle reveal' },
  { type: 'blurDissolve', label: 'Blur dissolve' },
];

export const FPS_CHOICES = [23.976, 24, 25, 29.97, 30, 50, 59.94, 60];

export const RESOLUTION_CHOICES = [
  { label: '1080p landscape', width: 1920, height: 1080 },
  { label: '720p landscape', width: 1280, height: 720 },
  { label: '4K landscape', width: 3840, height: 2160 },
  { label: '1080x1920 vertical', width: 1080, height: 1920 },
  { label: '1080x1080 square', width: 1080, height: 1080 },
];
