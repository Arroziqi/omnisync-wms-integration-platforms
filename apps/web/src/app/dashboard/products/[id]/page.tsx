import { Suspense } from 'react';
import ProductDetail from './product-detail';

/** Only the static demo knows its records at build time; normally pages render on request. */
export async function generateStaticParams() {
  if (process.env.NEXT_PUBLIC_DEMO_MODE !== 'true') return [];
  const { demoProductIds } = await import('../../../../demo/static-ids');
  return [...demoProductIds(), 'view'].map((id) => ({ id }));
}

export default function ProductDetailPage() {
  return (
    <Suspense>
      <ProductDetail />
    </Suspense>
  );
}
