import { HttpError } from './util.ts';

export interface ClaudeRequest {
  apiKey: string;
  model: string;
  system: string;
  user: string;
  maxTokens: number;
}

export async function askClaude(req: ClaudeRequest): Promise<string> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 90_000);
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: ctrl.signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': req.apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model: req.model,
        max_tokens: req.maxTokens,
        system: req.system,
        messages: [{ role: 'user', content: req.user }],
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      let msg = body.slice(0, 300);
      try {
        msg = (JSON.parse(body) as { error?: { message?: string } }).error?.message ?? msg;
      } catch {
        /* keep raw text */
      }
      throw new HttpError(res.status, `Claude API ${res.status}: ${msg}`);
    }
    const data = (await res.json()) as { content?: { type: string; text?: string }[] };
    return (data.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('');
  } finally {
    clearTimeout(timer);
  }
}

/** Pulls the first JSON object or array out of a reply, tolerating code fences. */
export function extractJson<T>(text: string): T {
  const cleaned = text.replace(/```(?:json)?/gi, '').trim();
  const start = cleaned.search(/[[{]/);
  if (start < 0) throw new Error('Claude did not return JSON');
  const open = cleaned[start];
  const close = open === '{' ? '}' : ']';
  const end = cleaned.lastIndexOf(close);
  return JSON.parse(cleaned.slice(start, end + 1)) as T;
}

export async function askClaudeJson<T>(req: ClaudeRequest): Promise<T> {
  return extractJson<T>(await askClaude(req));
}
