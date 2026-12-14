import { afterEach, describe, expect, it, vi } from 'vitest';
import { getQuickReplies } from './geminiService';

afterEach(() => vi.unstubAllGlobals());

function mockFetch(body: unknown, ok = true) {
  const fetchMock = vi.fn(async () => ({
    ok,
    json: async () => body,
  }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('getQuickReplies (AI smart replies in chat)', () => {
  it('returns up to 3 trimmed string replies', async () => {
    mockFetch({ replies: [' Sounds good ', 'Sure', 'On my way', 'extra'] });
    await expect(getQuickReplies('Can you come Friday?')).resolves.toEqual([
      'Sounds good', 'Sure', 'On my way',
    ]);
  });

  it('malformed AI output cannot crash the carousel', async () => {
    mockFetch({ replies: 'not-an-array' });
    await expect(getQuickReplies('hi')).resolves.toEqual([]);
    mockFetch({ replies: [42, null, '', '  ok  '] });
    await expect(getQuickReplies('hi')).resolves.toEqual(['ok']);
    mockFetch({});
    await expect(getQuickReplies('hi')).resolves.toEqual([]);
  });

  it('falls back to safe replies when the AI service is down', async () => {
    mockFetch({}, false);
    const replies = await getQuickReplies('hi');
    expect(replies.length).toBeGreaterThan(0);
    expect(replies.every((r) => typeof r === 'string')).toBe(true);
  });

  it('caps the message sent to the AI endpoint', async () => {
    const fetchMock = mockFetch({ replies: [] });
    await getQuickReplies('x'.repeat(5000));
    const sent = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, { body: string }])[1].body);
    expect(sent.lastMessage.length).toBe(1000);
  });
});
