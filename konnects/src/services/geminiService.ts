/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */


export async function askAI(prompt: string, context?: string) {
  try {
    const response = await fetch('/api/gemini/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, context })
    });
    
    if (!response.ok) {
      const errData = await response.json();
      throw new Error(errData.error || 'Failed to connect to AI');
    }

    const data = await response.json();
    return data.text;
  } catch (error) {
    console.warn("Gemini AI failed:", error);
    return "I'm sorry, I'm having trouble connecting to my brain right now. How can I help you manually?";
  }
}

export async function getQuickReplies(lastMessage: string): Promise<string[]> {
  try {
    const response = await fetch('/api/gemini/quick-reply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lastMessage: String(lastMessage ?? '').slice(0, 1000) })
    });
    if (!response.ok) throw new Error('Failed to get quick replies');
    const data = await response.json();
    // Never trust the shape: a non-array (or non-string entries) would crash
    // the quick-reply carousel render. Keep at most 3 short suggestions.
    if (!Array.isArray(data?.replies)) return [];
    return data.replies
      .filter((r: unknown): r is string => typeof r === 'string' && r.trim().length > 0)
      .map((r: string) => r.trim().slice(0, 120))
      .slice(0, 3);
  } catch (error) {
    console.warn("Quick replies failed:", error);
    return ["Sounds good!", "Sure thing.", "I will check."];
  }
}

