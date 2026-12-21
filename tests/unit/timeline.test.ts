import { describe, expect, it } from 'vitest';
import { makeMediaClip, newProject, splitClip, trimClip, rippleDelete, moveClip, snapFrame, setTransition, removeTransition, clipEnd, projectDuration, sourceTime, clipsAt, transitionWindow, sourceLimitFrames } from '../../src/core/timeline';
import type { Asset, Project } from '../../src/core/types';

function asset(id: string, durationSec: number, kind: Asset['kind'] = 'video'): Asset {
  return { id, name: id, kind, width: 1920, height: 1080, durationSec, mime: 'video/mp4', hasAudio: true };
}

function base(): Project {
  const project = newProject('t', 1920, 1080, 30);
  project.assets.push(asset('a1', 10), asset('a2', 10));
  return project;
}

const track = (p: Project) => p.tracks.find((t) => t.name === 'Video 1')!.id;

describe('split', () => {
  it('splits on the exact frame and advances the source in-point', () => {
    const p = base();
    const clip = makeMediaClip(p.assets[0], track(p), 0, 30);
    clip.duration = 90;
    p.clips.push(clip);
    const rightId = splitClip(p, clip.id, 30, 30)!;
    const right = p.clips.find((c) => c.id === rightId)!;
    expect(clip.duration).toBe(30);
    expect(right.start).toBe(30);
    expect(right.duration).toBe(60);
    expect(right.inSec).toBeCloseTo(1, 6);
    expect(sourceTime(right, 30, 30)).toBeCloseTo(1, 6);
  });

  it('refuses to split on a boundary', () => {
    const p = base();
    const clip = makeMediaClip(p.assets[0], track(p), 0, 30);
    p.clips.push(clip);
    expect(splitClip(p, clip.id, 0, 30)).toBeNull();
    expect(splitClip(p, clip.id, clip.duration, 30)).toBeNull();
    expect(p.clips).toHaveLength(1);
  });

  it('splits keyframes across the cut without moving their content time', () => {
    const p = base();
    const clip = makeMediaClip(p.assets[0], track(p), 10, 30);
    clip.duration = 100;
    clip.keyframes.opacity = [
      { frame: 10, value: 0.2, ease: 'linear' },
      { frame: 60, value: 1, ease: 'linear' },
    ];
    p.clips.push(clip);
    const rightId = splitClip(p, clip.id, 40, 30)!;
    const right = p.clips.find((c) => c.id === rightId)!;
    expect(clip.keyframes.opacity).toEqual([{ frame: 10, value: 0.2, ease: 'linear' }]);
    expect(right.keyframes.opacity).toEqual([{ frame: 30, value: 1, ease: 'linear' }]);
  });
});

describe('trim', () => {
  it('trims the head and keeps the same source frames in place', () => {
    const p = base();
    const clip = makeMediaClip(p.assets[0], track(p), 60, 30);
    clip.duration = 90;
    p.clips.push(clip);
    trimClip(p, clip.id, 'start', 90);
    expect(clip.start).toBe(90);
    expect(clip.duration).toBe(60);
    expect(sourceTime(clip, 90, 30)).toBeCloseTo(1, 6);
  });

  it('cannot trim the head past the first source frame', () => {
    const p = base();
    const clip = makeMediaClip(p.assets[0], track(p), 60, 30);
    p.clips.push(clip);
    trimClip(p, clip.id, 'start', 0);
    expect(clip.start).toBe(60);
    expect(clip.inSec).toBe(0);
  });

  it('cannot trim the tail past the source length', () => {
    const p = base();
    const clip = makeMediaClip(p.assets[0], track(p), 0, 30);
    p.clips.push(clip);
    expect(clip.duration).toBe(300);
    trimClip(p, clip.id, 'end', 1000);
    expect(clip.duration).toBe(300);
  });

  it('cannot trim the tail over the next clip', () => {
    const p = base();
    const first = makeMediaClip(p.assets[0], track(p), 0, 30);
    first.duration = 60;
    const second = makeMediaClip(p.assets[1], track(p), 60, 30);
    second.duration = 60;
    p.clips.push(first, second);
    trimClip(p, first.id, 'end', 200);
    expect(first.duration).toBe(60);
  });
});

describe('ripple delete', () => {
  it('closes the gap on the same track and leaves other tracks alone', () => {
    const p = base();
    const a = makeMediaClip(p.assets[0], track(p), 0, 30);
    a.duration = 30;
    const b = makeMediaClip(p.assets[0], track(p), 30, 30);
    b.duration = 30;
    const c = makeMediaClip(p.assets[0], track(p), 60, 30);
    c.duration = 30;
    const other = makeMediaClip(p.assets[1], p.tracks[0].id, 60, 30);
    other.duration = 30;
    p.clips.push(a, b, c, other);
    rippleDelete(p, b.id);
    expect(p.clips.map((x) => x.id)).not.toContain(b.id);
    expect(c.start).toBe(30);
    expect(other.start).toBe(60);
    expect(projectDuration(p)).toBe(90);
  });
});

describe('move', () => {
  it('moves a clip into a gap', () => {
    const p = base();
    const a = makeMediaClip(p.assets[0], track(p), 0, 30);
    a.duration = 30;
    const b = makeMediaClip(p.assets[0], track(p), 60, 30);
    b.duration = 30;
    p.clips.push(a, b);
    moveClip(p, b.id, 30, track(p));
    expect(b.start).toBe(30);
  });

  it('clamps a move that would overlap', () => {
    const p = base();
    const a = makeMediaClip(p.assets[0], track(p), 0, 30);
    a.duration = 30;
    const b = makeMediaClip(p.assets[0], track(p), 60, 30);
    b.duration = 30;
    p.clips.push(a, b);
    moveClip(p, b.id, 10, track(p));
    expect(b.start).toBe(30);
  });

  it('refuses to move picture onto an audio track', () => {
    const p = base();
    const clip = makeMediaClip(p.assets[0], track(p), 0, 30);
    p.clips.push(clip);
    const audioTrack = p.tracks.find((t) => t.kind === 'audio')!.id;
    moveClip(p, clip.id, 0, audioTrack);
    expect(clip.trackId).toBe(track(p));
  });
});

describe('snap', () => {
  it('snaps to the nearest edge inside the threshold', () => {
    const p = base();
    const a = makeMediaClip(p.assets[0], track(p), 0, 30);
    a.duration = 45;
    p.clips.push(a);
    expect(snapFrame(p, 43, { threshold: 4, ignoreClipId: 'other' })).toBe(45);
    expect(snapFrame(p, 40, { threshold: 2, ignoreClipId: 'other' })).toBe(40);
  });

  it('ignores the clip being dragged', () => {
    const p = base();
    const a = makeMediaClip(p.assets[0], track(p), 0, 30);
    a.duration = 45;
    p.clips.push(a);
    expect(snapFrame(p, 44, { threshold: 4, ignoreClipId: a.id })).toBe(44);
  });

  it('snaps to the playhead', () => {
    const p = base();
    expect(snapFrame(p, 71, { threshold: 3, playhead: 70 })).toBe(70);
  });
});

describe('transitions', () => {
  it('creates an overlap of the requested length by pulling the clip left', () => {
    const p = base();
    const a = makeMediaClip(p.assets[0], track(p), 0, 30);
    a.duration = 60;
    const b = makeMediaClip(p.assets[1], track(p), 60, 30);
    b.duration = 60;
    p.clips.push(a, b);
    setTransition(p, b.id, 'crossfade', 12);
    expect(b.start).toBe(48);
    expect(b.transitionIn).toEqual({ type: 'crossfade', duration: 12 });
    const window = transitionWindow(p, b)!;
    expect(window.start).toBe(48);
    expect(window.end).toBe(60);
    expect(clipsAt(p, track(p), 50).map((c) => c.id)).toEqual([a.id, b.id]);
  });

  it('restores the butt cut when the transition is removed', () => {
    const p = base();
    const a = makeMediaClip(p.assets[0], track(p), 0, 30);
    a.duration = 60;
    const b = makeMediaClip(p.assets[1], track(p), 60, 30);
    b.duration = 60;
    p.clips.push(a, b);
    setTransition(p, b.id, 'wipeLeft', 15);
    removeTransition(p, b.id);
    expect(b.start).toBe(60);
    expect(b.transitionIn).toBeNull();
  });

  it('clamps a transition longer than either clip', () => {
    const p = base();
    const a = makeMediaClip(p.assets[0], track(p), 0, 30);
    a.duration = 20;
    const b = makeMediaClip(p.assets[1], track(p), 20, 30);
    b.duration = 10;
    p.clips.push(a, b);
    setTransition(p, b.id, 'crossfade', 400);
    expect(b.transitionIn!.duration).toBe(10);
    expect(b.start).toBe(10);
  });
});

describe('source limits', () => {
  it('reports how far a clip can be extended at its current speed', () => {
    const p = base();
    const clip = makeMediaClip(p.assets[0], track(p), 0, 30);
    clip.duration = 150;
    clip.speed = 2;
    p.clips.push(clip);
    expect(sourceLimitFrames(p, clip)).toBe(150);
    expect(clipEnd(clip)).toBe(150);
  });
});
