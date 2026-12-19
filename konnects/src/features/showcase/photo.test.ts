import { describe, expect, it } from 'vitest';
import { fitWithin, hasExifSegment, validateSourcePhoto } from './photo';

describe('validateSourcePhoto', () => {
  it('accepts JPG, PNG and WebP', () => {
    expect(validateSourcePhoto({ type: 'image/jpeg', size: 1000 })).toBeNull();
    expect(validateSourcePhoto({ type: 'image/png', size: 1000 })).toBeNull();
    expect(validateSourcePhoto({ type: '', size: 1000, name: 'a.webp' })).toBeNull();
  });
  it('accepts photos mislabelled by some Android pickers', () => {
    expect(validateSourcePhoto({ type: 'image/jpg', size: 1000, name: 'IMG_1.jpg' })).toBeNull();
    expect(validateSourcePhoto({ type: 'application/octet-stream', size: 1000, name: 'IMG_1.JPG' })).toBeNull();
    expect(validateSourcePhoto({ type: 'image/*', size: 1000, name: 'photo.png' })).toBeNull();
    expect(validateSourcePhoto({ type: 'application/octet-stream', size: 1000, name: 'notes.txt' })).toMatch(/JPG/);
  });
  it('explains HEIC, wrong types, empty and oversized files', () => {
    expect(validateSourcePhoto({ type: 'image/heic', size: 1000 })).toMatch(/HEIC/);
    expect(validateSourcePhoto({ type: '', size: 1000, name: 'IMG_1.HEIC' })).toMatch(/HEIC/);
    expect(validateSourcePhoto({ type: 'video/mp4', size: 1000 })).toMatch(/JPG/);
    expect(validateSourcePhoto({ type: 'image/jpeg', size: 0 })).toMatch(/empty/);
    expect(validateSourcePhoto({ type: 'image/jpeg', size: 21 * 1024 * 1024 })).toMatch(/too large/);
  });
});

describe('fitWithin', () => {
  it('scales the longest edge down and keeps the aspect ratio', () => {
    expect(fitWithin(4000, 3000, 1600)).toEqual({ width: 1600, height: 1200 });
    expect(fitWithin(3000, 4000, 1600)).toEqual({ width: 1200, height: 1600 });
  });
  it('never scales up', () => {
    expect(fitWithin(800, 600, 1600)).toEqual({ width: 800, height: 600 });
  });
  it('rejects empty images', () => {
    expect(() => fitWithin(0, 10, 1600)).toThrow();
  });
});

const segment = (marker: number, payload: number[]) => [0xff, marker, ((payload.length + 2) >> 8) & 0xff, (payload.length + 2) & 0xff, ...payload];
const EXIF = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, 1, 2, 3, 4];
const JFIF = [0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0];

describe('hasExifSegment', () => {
  it('finds an Exif APP1 segment', () => {
    const bytes = new Uint8Array([0xff, 0xd8, ...segment(0xe0, JFIF), ...segment(0xe1, EXIF), 0xff, 0xda, 0, 2]);
    expect(hasExifSegment(bytes)).toBe(true);
  });
  it('is false for a clean JPEG like the ones a canvas produces', () => {
    const bytes = new Uint8Array([0xff, 0xd8, ...segment(0xe0, JFIF), ...segment(0xdb, [0, 1, 2]), 0xff, 0xda, 0, 2]);
    expect(hasExifSegment(bytes)).toBe(false);
  });
  it('ignores Exif-looking bytes inside the image data', () => {
    const bytes = new Uint8Array([0xff, 0xd8, 0xff, 0xda, 0, 2, ...segment(0xe1, EXIF)]);
    expect(hasExifSegment(bytes)).toBe(false);
  });
  it('is false for non-JPEG bytes', () => {
    expect(hasExifSegment(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(false);
  });
});
