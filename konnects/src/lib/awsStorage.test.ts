import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./firebase', () => ({
  auth: { currentUser: { getIdToken: vi.fn(async () => 'id-token') } },
}));

class FakeXhr {
  static last: FakeXhr;
  status = 200;
  headers: Record<string, string> = {};
  method = '';
  url = '';
  body: unknown;
  upload: { onprogress?: (e: { lengthComputable: boolean; loaded: number; total: number }) => void } = {};
  onload?: () => void;
  onerror?: () => void;
  onabort?: () => void;
  constructor() { FakeXhr.last = this; }
  open(method: string, url: string) { this.method = method; this.url = url; }
  setRequestHeader(n: string, v: string) { this.headers[n] = v; }
  send(body: unknown) {
    this.body = body;
    this.upload.onprogress?.({ lengthComputable: true, loaded: 5, total: 10 });
    queueMicrotask(() => this.onload?.());
  }
  abort() { this.onabort?.(); }
}

describe('awsStorage', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('is off when VITE_AWS_STORAGE_URL is empty', async () => {
    vi.stubEnv('VITE_AWS_STORAGE_URL', '');
    const mod = await import('./awsStorage');
    expect(mod.awsStorageEnabled).toBe(false);
    await expect(mod.uploadToAws(new Blob(['x'], { type: 'image/png' }), 'photo')).rejects.toThrow(/not set up/);
  });

  it('asks the signer with the sign-in token, then PUTs the file to S3', async () => {
    vi.stubEnv('VITE_AWS_STORAGE_URL', 'https://signer.example/');
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({
      key: 'public/u1/photos/a.png', uploadUrl: 'https://s3.example/put', headers: { 'Content-Type': 'image/png' }, url: 'https://cdn.example/public/u1/photos/a.png',
    })));
    vi.stubGlobal('fetch', fetchMock);
    const { uploadToAws } = await import('./awsStorage');
    const progress: number[] = [];
    const file = new Blob(['0123456789'], { type: 'image/png' });

    const result = await uploadToAws(file, 'photo', { onProgress: (p) => progress.push(p) });

    expect(result).toEqual({ key: 'public/u1/photos/a.png', url: 'https://cdn.example/public/u1/photos/a.png' });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://signer.example/upload');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer id-token');
    expect(JSON.parse(init.body as string)).toEqual({ kind: 'photo', contentType: 'image/png', size: 10 });
    expect(FakeXhr.last.method).toBe('PUT');
    expect(FakeXhr.last.url).toBe('https://s3.example/put');
    expect(FakeXhr.last.headers['Content-Type']).toBe('image/png');
    expect(progress).toEqual([0.5, 1]);
  });

  it('shows the signer\'s error message', async () => {
    vi.stubEnv('VITE_AWS_STORAGE_URL', 'https://signer.example');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'A photo can be at most 10 MB' }), { status: 413 })));
    const { uploadToAws } = await import('./awsStorage');
    await expect(uploadToAws(new Blob(['x'], { type: 'image/png' }), 'photo')).rejects.toThrow('A photo can be at most 10 MB');
  });
});
