import * as crypto from 'crypto';

/** Read when needed: .env is loaded after this module is imported. */
function webhookSecret(marketplace: string): string | undefined {
  return process.env[`${marketplace.toUpperCase()}_WEBHOOK_SECRET`] || undefined;
}

/** HMAC-SHA256 of the raw request body, hex encoded. */
export function signWebhook(marketplace: string, rawBody: string): string {
  const secret = webhookSecret(marketplace);
  if (!secret) throw new Error(`${marketplace.toUpperCase()}_WEBHOOK_SECRET is not set`);
  return crypto.createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
}

/** False for a missing or wrong signature, and when no secret is configured. */
export function isValidWebhookSignature(
  marketplace: string,
  rawBody: string,
  signature: string | undefined,
): boolean {
  if (!signature || !webhookSecret(marketplace)) return false;
  const expected = Buffer.from(signWebhook(marketplace, rawBody), 'hex');
  const received = Buffer.from(signature.replace(/^sha256=/, ''), 'hex');
  return expected.length === received.length && crypto.timingSafeEqual(expected, received);
}
