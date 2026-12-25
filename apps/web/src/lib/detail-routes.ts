'use client';

import { useParams, useSearchParams } from 'next/navigation';
import { DEMO_CREATED_ID_PREFIX } from '../demo/created-id-prefix';
import { isDemoMode } from './api-client';

type DetailSection = 'orders' | 'products';

/**
 * Link to an order or product page. The static demo only has a page for each
 * seeded record, so records created in the browser share one "view" page.
 */
export function detailHref(section: DetailSection, id: string): string {
  return isDemoMode && id.startsWith(DEMO_CREATED_ID_PREFIX)
    ? `/dashboard/${section}/view?id=${id}`
    : `/dashboard/${section}/${id}`;
}

/** The record ID for either form of link made by detailHref. */
export function useDetailId(): string {
  const { id } = useParams<{ id: string }>();
  const query = useSearchParams();
  return id === 'view' ? (query.get('id') ?? '') : id;
}
