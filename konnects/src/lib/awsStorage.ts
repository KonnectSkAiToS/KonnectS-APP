import { auth } from './firebase';

/**
 * Files on AWS (S3 + CloudFront), alongside Firebase.
 *
 * Firebase still does sign-in and the database. AWS holds the files: photos and videos are public
 * through CloudFront, documents stay private. The app never holds AWS keys: it asks the storage
 * signer (aws/storage/lambda, an AWS Lambda) for a one-file upload link, sending its Firebase
 * sign-in token, then uploads straight to S3.
 *
 * Turned on by VITE_AWS_STORAGE_URL (the stack's StorageApiUrl output). Without it the app keeps
 * using Firebase Storage, so nothing changes until AWS is set up.
 */
export type AwsFileKind = 'photo' | 'video' | 'document';

export interface AwsUploadResult {
  /** Where the file lives in the bucket. Save this: it is needed to delete or re-read the file. */
  key: string;
  /** Public CloudFront address for photos and videos. Documents have none: use getAwsFileUrl(key). */
  url?: string;
}

const endpoint = (import.meta.env.VITE_AWS_STORAGE_URL as string | undefined)?.replace(/\/+$/, '') || '';

export const awsStorageEnabled = endpoint.length > 0;

async function callSigner<T>(path: string, body: unknown): Promise<T> {
  if (!awsStorageEnabled) throw new Error('AWS storage is not set up (VITE_AWS_STORAGE_URL is empty).');
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in first.');
  const res = await fetch(`${endpoint}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${await user.getIdToken()}` },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Storage request failed (${res.status})`);
  return data as T;
}

/**
 * Upload one file. onProgress gets 0..1. Limits (checked by the signer and S3):
 * photo 10 MB (JPG, PNG, WebP, GIF, HEIC), video 100 MB (MP4, WebM, MOV), document 20 MB (PDF or image).
 */
export async function uploadToAws(
  file: Blob,
  kind: AwsFileKind,
  opts: { contentType?: string; onProgress?: (fraction: number) => void; signal?: AbortSignal } = {},
): Promise<AwsUploadResult> {
  const contentType = (opts.contentType || file.type || '').toLowerCase();
  const plan = await callSigner<{ key: string; uploadUrl: string; headers: Record<string, string>; url?: string }>(
    '/upload',
    { kind, contentType, size: file.size },
  );

  // XMLHttpRequest rather than fetch, because fetch cannot report upload progress.
  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', plan.uploadUrl);
    for (const [name, value] of Object.entries(plan.headers)) xhr.setRequestHeader(name, value);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) opts.onProgress?.(e.loaded / e.total);
    };
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload failed (${xhr.status})`)));
    xhr.onerror = () => reject(new Error('Upload failed. Check your connection and try again.'));
    xhr.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'));
    opts.signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.send(file);
  });

  opts.onProgress?.(1);
  return { key: plan.key, url: plan.url };
}

/** A link to open a file. For private documents it works for 5 minutes, and only for the owner or an admin. */
export async function getAwsFileUrl(key: string): Promise<string> {
  return (await callSigner<{ url: string }>('/download', { key })).url;
}

/** Delete a file. Only its owner or an admin can. */
export async function deleteFromAws(key: string): Promise<void> {
  await callSigner('/delete', { key });
}
