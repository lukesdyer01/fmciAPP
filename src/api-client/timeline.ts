import type { QueryClient } from '@tanstack/react-query'
import { api } from './server'
import type { Resource } from '../components/ResourcesView'

export type TimelinePage = {
  items: { kind: 'post' | 'event' | 'blogPost' | 'resource'; id: string; createdAt: string; value: unknown }[]
  nextCursor: string | null
}

export const timelineKey = (orgId: string | null = null, hashtag: string | null = null) =>
  ['timeline', orgId, hashtag] as const

export async function fetchTimelinePage(
  { cursor = '', orgId, hashtag, includeResources = false }: { cursor?: string; orgId?: string | null; hashtag?: string | null; includeResources?: boolean },
  signal?: AbortSignal,
): Promise<TimelinePage> {
  const params = new URLSearchParams({ limit: '20' })
  if (cursor) params.set('cursor', cursor)
  if (orgId) params.set('orgId', orgId)
  if (hashtag) params.set('hashtag', hashtag)
  if (includeResources) params.set('includeResources', 'true')
  return api<TimelinePage>(`/feed?${params}`, { signal })
}

export function prefetchNetworkFeed(client: QueryClient) {
  void client.prefetchInfiniteQuery({
    queryKey: timelineKey(),
    initialPageParam: '',
    queryFn: ({ pageParam, signal }) => fetchTimelinePage({ cursor: String(pageParam), includeResources: true }, signal),
    getNextPageParam: (page: TimelinePage) => page.nextCursor ?? undefined,
    staleTime: 30_000,
  })
  void client.prefetchQuery({
    queryKey: ['feed-resource-carousels'],
    queryFn: () => api<Resource[]>('/resources'),
    staleTime: 30_000,
  })
}
