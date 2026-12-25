import { Suspense } from 'react';
import OrderDetail from './order-detail';

/** Only the static demo knows its records at build time; normally pages render on request. */
export async function generateStaticParams() {
  if (process.env.NEXT_PUBLIC_DEMO_MODE !== 'true') return [];
  const { demoOrderIds } = await import('../../../../demo/static-ids');
  return [...demoOrderIds(), 'view'].map((id) => ({ id }));
}

export default function OrderDetailPage() {
  return (
    <Suspense>
      <OrderDetail />
    </Suspense>
  );
}
