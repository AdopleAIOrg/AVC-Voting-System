import { QueryClient } from '@tanstack/react-query'

// Keep staff API data in one cache so it can be completely cleared on logout.
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: 1,
      staleTime: 15_000,
    },
    mutations: {
      retry: 0,
    },
  },
})
