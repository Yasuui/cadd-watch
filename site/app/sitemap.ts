import type { MetadataRoute } from 'next';
import { latest, loadSnapshots } from '@/lib/data';
import { siteUrl } from '@/lib/site';

export const dynamic = 'force-static';

export default function sitemap(): MetadataRoute.Sitemap {
  const url = siteUrl();
  return [
    { url, lastModified: latest().collectedAt, changeFrequency: 'daily', priority: 1 },
    ...loadSnapshots().map((s) => ({ url: `${url}/snapshot/${s.date}`, lastModified: s.collectedAt, changeFrequency: 'never' as const, priority: 0.5 })),
  ];
}
