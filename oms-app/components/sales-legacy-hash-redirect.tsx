'use client';

import { useRouter } from 'next/navigation';
import { useEffect } from 'react';

export function SalesLegacySkuHashRedirect() {
  const router = useRouter();

  useEffect(() => {
    if (window.location.hash === '#sku-table') {
      router.replace('/catalogue');
    }
  }, [router]);

  return null;
}
