/**
 * The demo's pages are plain files, but the Next.js router still marks its page
 * data requests with an `RSC` header. Vercel answers any request that has it
 * from server-rendered output, which an exported page lacks, so it returns 404.
 * The router then falls back to a full page load, and that resets the demo.
 * Files need no such header, so leave it out.
 */
export function withoutRscHeader(send: typeof fetch): typeof fetch {
  return (input, init) => {
    const headers = new Headers(init?.headers);
    if (!headers.has('RSC')) return send(input, init);
    headers.delete('RSC');
    return send(input, { ...init, headers });
  };
}
