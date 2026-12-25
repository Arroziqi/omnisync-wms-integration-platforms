import { DemoBackend } from './backend';

/** One backend per page load, so a reload starts over. */
const backend = new DemoBackend();

/** Long enough for loading states to show, short enough not to annoy. */
const LATENCY_MS = 150;

/** Stands in for `fetch`: same paths and response shapes as the API, no network. */
export async function demoFetch(path: string, init: RequestInit): Promise<Response> {
  await new Promise((resolve) => setTimeout(resolve, LATENCY_MS));
  const body = typeof init.body === 'string' ? JSON.parse(init.body) : undefined;
  const result = backend.handle(init.method ?? 'GET', path, body);
  const hasBody = result.status !== 204;
  return new Response(hasBody ? JSON.stringify(result.body) : null, {
    status: result.status,
    headers: hasBody ? { 'Content-Type': 'application/json' } : {},
  });
}
