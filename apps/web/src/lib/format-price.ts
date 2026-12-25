/** Prices arrive from the API as decimal strings, e.g. "85000.00". */
export function formatPrice(value: number | string, currency: string): string {
  const code = currency || 'IDR';
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: code,
    minimumFractionDigits: 0,
    maximumFractionDigits: code === 'IDR' ? 0 : 2,
  }).format(Number(value));
}
