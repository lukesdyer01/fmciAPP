import { useQuery } from '@tanstack/react-query'
import { api } from './server'

export const resourceCategoriesKey = ['resource-categories'] as const

export function useResourceCategories() {
  return useQuery({
    queryKey: resourceCategoriesKey,
    queryFn: () => api<string[]>('/resource-categories'),
    staleTime: 30_000,
    refetchInterval: 30_000,
  })
}
