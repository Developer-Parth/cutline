import { describe, expect, it } from 'vitest';
import { easeValue, sampleTrack, setKey, removeKey, valueAt, transformAt, shiftKeys } from '../../src/core/keyframes';
import { makeTitleClip, newProject } from '../../src/core/timeline';
import type { Clip } from '../../src/core/types';

function clipWithKeys(): Clip {
  const project = newProject('k', 1920, 1080, 30);
  const clip = makeTitleClip(project.tracks[0].id, 100, 30);
  clip.transform.scale = 1;
  clip.keyframes.scale = [
    { frame: 0, value: 1, ease: 'linear' },
    { frame: 60, value: 2, ease: 'linear' },
  ];
  return clip;
}

describe('easing', () => {
  it('pins both ends', () => {
    for (const kind of ['linear', 'easeIn', 'easeOut', 'easeInOut'] as const) {
      expect(easeValue(kind, 0)).toBeCloseTo(0, 5);
      expect(easeValue(kind, 1)).toBeCloseTo(1, 5);
    }
  });

  it('is monotonic for every curve', () => {
    for (const kind of ['linear', 'easeIn', 'easeOut', 'easeInOut'] as const) {
      let previous = -1;
      for (let i = 0; i <= 40; i += 1) {
        const value = easeValue(kind, i / 40);
        expect(value).toBeGreaterThanOrEqual(previous - 1e-9);
        previous = value;
      }
    }
  });

  it('eases in slower than linear at the midpoint', () => {
    expect(easeValue('easeIn', 0.5)).toBeLessThan(0.5);
    expect(easeValue('easeOut', 0.5)).toBeGreaterThan(0.5);
    expect(easeValue('easeInOut', 0.5)).toBeCloseTo(0.5, 2);
  });

  it('holds the previous value until the next key', () => {
    expect(easeValue('hold', 0.99)).toBe(0);
  });
});

describe('sampling', () => {
  it('interpolates linearly between two keys', () => {
    const keys = [
      { frame: 0, value: 0, ease: 'linear' as const },
      { frame: 30, value: 3, ease: 'linear' as const },
    ];
    expect(sampleTrack(keys, 15, 99)).toBeCloseTo(1.5, 6);
    expect(sampleTrack(keys, -5, 99)).toBe(0);
    expect(sampleTrack(keys, 90, 99)).toBe(3);
  });

  it('falls back to the base value with no keys', () => {
    expect(sampleTrack([], 12, 0.7)).toBe(0.7);
  });

  it('reads keys in clip-local frames so a move keeps the animation', () => {
    const clip = clipWithKeys();
    expect(valueAt(clip, 'scale', 100)).toBeCloseTo(1, 6);
    expect(valueAt(clip, 'scale', 130)).toBeCloseTo(1.5, 6);
    clip.start = 400;
    expect(valueAt(clip, 'scale', 430)).toBeCloseTo(1.5, 6);
  });

  it('resolves every animated property through transformAt', () => {
    const clip = clipWithKeys();
    clip.keyframes.opacity = [
      { frame: 0, value: 0, ease: 'linear' },
      { frame: 30, value: 1, ease: 'linear' },
    ];
    const transform = transformAt(clip, 115);
    expect(transform.opacity).toBeCloseTo(0.5, 6);
    expect(transform.scale).toBeCloseTo(1.25, 6);
  });
});

describe('editing keys', () => {
  it('replaces a key at the same frame instead of stacking', () => {
    let keys = setKey([], 10, 1);
    keys = setKey(keys, 10, 4);
    expect(keys).toHaveLength(1);
    expect(keys[0].value).toBe(4);
  });

  it('keeps keys sorted', () => {
    let keys = setKey([], 30, 1);
    keys = setKey(keys, 10, 2);
    keys = setKey(keys, 20, 3);
    expect(keys.map((k) => k.frame)).toEqual([10, 20, 30]);
  });

  it('removes by frame', () => {
    const keys = removeKey([{ frame: 5, value: 1, ease: 'linear' }], 5);
    expect(keys).toHaveLength(0);
  });

  it('shifts keys when a clip head is trimmed and drops negatives', () => {
    const clip = clipWithKeys();
    shiftKeys(clip, -10);
    expect(clip.keyframes.scale!.map((k) => k.frame)).toEqual([50]);
    shiftKeys(clip, 5);
    expect(clip.keyframes.scale!.map((k) => k.frame)).toEqual([55]);
  });
});
