/**
 * Cloudflare Worker · LinkedIn Post Landing
 *
 * Sirve la landing estática (public/index.html, og-llaves.png, iker.jpeg)
 * y expone el endpoint POST /api/chat con streaming SSE de Claude.
 *
 * Mismo origen para front y back — el frontend hace fetch a /api/chat
 * en relativa, no hay CORS.
 */

import Anthropic from '@anthropic-ai/sdk';
import { SYSTEM_PROMPT } from './system';

interface Env {
  /** API key de Anthropic. Se define como secret en Cloudflare:
   *  npx wrangler secret put ANTHROPIC_API_KEY */
  ANTHROPIC_API_KEY: string;

  /** Modelo a usar (opcional). Default: claude-sonnet-4-5 */
  ANTHROPIC_MODEL?: string;

  /** Max tokens por respuesta (opcional). Default: 2048 */
  MAX_TOKENS?: string;

  /** Binding de assets estáticos (configurado en wrangler.toml) */
  ASSETS: Fetcher;
}

interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface ChatRequestBody {
  messages?: ChatMessage[];
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // ── API · health ────────────────────────────────────────
    if (url.pathname === '/api/health') {
      return Response.json({
        ok: true,
        model: env.ANTHROPIC_MODEL || 'claude-sonnet-4-5',
        hasApiKey: !!env.ANTHROPIC_API_KEY,
        timestamp: new Date().toISOString(),
      });
    }

    // ── API · chat (streaming) ──────────────────────────────
    if (url.pathname === '/api/chat') {
      if (request.method !== 'POST') {
        return new Response('Method not allowed', { status: 405 });
      }
      return handleChat(request, env);
    }

    // ── 404 para el resto de rutas /api ─────────────────────
    if (url.pathname.startsWith('/api/')) {
      return Response.json({ error: 'Not found' }, { status: 404 });
    }

    // ── Static assets (index.html, png, jpeg, …) ───────────
    return env.ASSETS.fetch(request);
  },
};

async function handleChat(request: Request, env: Env): Promise<Response> {
  if (!env.ANTHROPIC_API_KEY) {
    return Response.json(
      { error: 'ANTHROPIC_API_KEY not configured. Run: npx wrangler secret put ANTHROPIC_API_KEY' },
      { status: 500 }
    );
  }

  let body: ChatRequestBody;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const messages = body.messages;
  if (!Array.isArray(messages) || messages.length === 0) {
    return Response.json({ error: 'Body must include messages: ChatMessage[]' }, { status: 400 });
  }
  for (const m of messages) {
    if (!m || typeof m.content !== 'string' || (m.role !== 'user' && m.role !== 'assistant')) {
      return Response.json(
        { error: 'Each message must have { role: "user"|"assistant", content: string }' },
        { status: 400 }
      );
    }
  }

  const anthropic = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
  const model = env.ANTHROPIC_MODEL || 'claude-sonnet-4-5';
  const maxTokens = parseInt(env.MAX_TOKENS || '2048', 10);

  const encoder = new TextEncoder();

  // Stream SSE: convert Anthropic's async iterator to a ReadableStream
  const sseStream = new ReadableStream({
    async start(controller) {
      const send = (obj: unknown) => {
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(obj)}\n\n`));
      };
      const sendDone = () => {
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      };

      try {
        const stream = await anthropic.messages.stream({
          model,
          max_tokens: maxTokens,
          system: SYSTEM_PROMPT,
          messages: messages.map(m => ({ role: m.role, content: m.content })),
        });

        for await (const event of stream) {
          if (event.type === 'content_block_delta' && event.delta.type === 'text_delta') {
            send({ text: event.delta.text });
          }
          // Other event types ignored — only forward text deltas
        }
        sendDone();
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Anthropic stream error';
        console.error('[chat] error:', message);
        send({ error: message });
        sendDone();
      } finally {
        controller.close();
      }
    },
  });

  return new Response(sseStream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
