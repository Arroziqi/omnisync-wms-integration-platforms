import axios from 'axios';

/** A marketplace call that did not succeed. */
export class MarketplaceApiError extends Error {
  constructor(
    message: string,
    /** False when repeating the same call cannot help (bad request, revoked token). */
    readonly retryable: boolean,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'MarketplaceApiError';
  }

  static from(err: unknown, action: string): MarketplaceApiError {
    if (err instanceof MarketplaceApiError) return err;
    if (axios.isAxiosError(err) && err.response) {
      const { status, data } = err.response;
      const detail = data?.error ?? data?.message ?? err.message;
      const retryable = status === 408 || status === 429 || status >= 500;
      return new MarketplaceApiError(`${action} failed: HTTP ${status} ${detail}`, retryable, status);
    }
    const reason = err instanceof Error ? err.message : String(err);
    return new MarketplaceApiError(`${action} failed: ${reason}`, true);
  }
}
