/**
 * Photo preparation for portfolio uploads. Every photo is decoded, resized and
 * re-encoded as JPEG in the browser before upload. Re-encoding through a canvas
 * writes a fresh file with no metadata, so EXIF data (GPS position, device,
 * time) never leaves the phone. `assertNoExif` double-checks the output.
 */

export const MAX_SOURCE_BYTES = 20 * 1024 * 1024;
/** Must stay in step with storage.rules (portfolio/...). */
export const MAX_UPLOAD_BYTES = 2 * 1024 * 1024;
export const MAX_EDGE_PX = 1600;
const MIN_EDGE_PX = 640;

const SOURCE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const SOURCE_EXTENSIONS: Record<string, string> = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };

const TYPE_ALIASES: Record<string, string> = {
  'image/jpg': 'image/jpeg',
  'image/pjpeg': 'image/jpeg',
  'image/x-png': 'image/png',
};

export function sourceType(file: { type: string; name?: string }): string | null {
  const type = (file.type ?? '').toLowerCase().split(';')[0].trim();
  if (SOURCE_TYPES.includes(type)) return type;
  if (TYPE_ALIASES[type]) return TYPE_ALIASES[type];
  // Some Android pickers/file managers mislabel photos (empty type,
  // application/octet-stream, or a generic image/* type) even though the
  // file is a plain JPG/PNG/WebP. Trust the extension then; preparePhoto
  // still decodes the bytes, so a misnamed non-image fails there.
  const ext = file.name?.split('.').pop()?.toLowerCase();
  if (ext && SOURCE_EXTENSIONS[ext] && (!type || type === 'application/octet-stream' || type.startsWith('image/'))) {
    return SOURCE_EXTENSIONS[ext];
  }
  return null;
}

/** A message for the user, or null if the file can be used. */
export function validateSourcePhoto(file: { type: string; size: number; name?: string }): string | null {
  if (/heic|heif/i.test(file.type) || /\.(heic|heif)$/i.test(file.name ?? '')) {
    return 'HEIC photos are not supported yet. On iPhone, choose "Most Compatible" in Settings > Camera > Formats, or pick a JPG.';
  }
  if (!sourceType(file)) return 'Please choose a JPG, PNG or WebP photo.';
  if (file.size <= 0) return 'That photo is empty.';
  if (file.size > MAX_SOURCE_BYTES) return 'That photo is too large. The maximum is 20 MB.';
  return null;
}

/** Scales (width, height) down so the longest edge is at most `maxEdge`. Never scales up. */
export function fitWithin(width: number, height: number, maxEdge: number): { width: number; height: number } {
  if (width <= 0 || height <= 0) throw new Error('Image has no size');
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/**
 * True if the bytes are a JPEG that carries an APP1 "Exif" segment. Walks the
 * JPEG segment headers up to the start of the image data.
 */
export function hasExifSegment(bytes: Uint8Array): boolean {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return false;
  let i = 2;
  while (i + 4 <= bytes.length) {
    if (bytes[i] !== 0xff) return false;
    const marker = bytes[i + 1];
    if (marker === 0xda || marker === 0xd9) return false; // start of scan / end of image
    const length = (bytes[i + 2] << 8) | bytes[i + 3];
    if (length < 2) return false;
    if (marker === 0xe1 && i + 10 <= bytes.length &&
        bytes[i + 4] === 0x45 && bytes[i + 5] === 0x78 && bytes[i + 6] === 0x69 && bytes[i + 7] === 0x66) {
      return true; // "Exif"
    }
    i += 2 + length;
  }
  return false;
}

async function decode(file: Blob): Promise<{ source: CanvasImageSource; width: number; height: number; close: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { source: bitmap, width: bitmap.width, height: bitmap.height, close: () => bitmap.close() };
    } catch {
      // fall through to <img>, which some older Safari versions handle better
    }
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return { source: img, width: img.naturalWidth, height: img.naturalHeight, close: () => URL.revokeObjectURL(url) };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

function encode(source: CanvasImageSource, width: number, height: number, quality: number): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return Promise.reject(new Error('Canvas is not available'));
  ctx.fillStyle = '#ffffff'; // PNGs with transparency get a white background instead of black
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(source, 0, 0, width, height);
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Could not encode photo'))), 'image/jpeg', quality);
  });
}

async function assertNoExif(blob: Blob): Promise<void> {
  const head = new Uint8Array(await blob.slice(0, 128 * 1024).arrayBuffer());
  if (hasExifSegment(head)) throw new Error('Photo still has metadata after processing');
}

/** Resizes and re-encodes a photo for upload. Throws with a user-facing message if it cannot. */
export async function preparePhoto(file: File): Promise<Blob> {
  const problem = validateSourcePhoto(file);
  if (problem) throw new Error(problem);

  let decoded;
  try {
    decoded = await decode(file);
  } catch {
    throw new Error("We couldn't read that photo. Try a different one.");
  }
  try {
    let edge = MAX_EDGE_PX;
    for (const quality of [0.82, 0.72, 0.62]) {
      const size = fitWithin(decoded.width, decoded.height, edge);
      const blob = await encode(decoded.source, size.width, size.height, quality);
      if (blob.size <= MAX_UPLOAD_BYTES) {
        await assertNoExif(blob);
        return blob;
      }
      edge = Math.max(MIN_EDGE_PX, Math.round(edge * 0.8));
    }
    throw new Error('That photo is too detailed to upload. Try a different one.');
  } finally {
    decoded.close();
  }
}
