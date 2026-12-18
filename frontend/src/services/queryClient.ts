import { QueryClient, keepPreviousData } from '@tanstack/react-query';
import { useAuthStore } from '@/stores/authStore';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      gcTime: 10 * 60_000,
      refetchOnWindowFocus: false,
      retry: false,
      placeholderData: keepPreviousData,
    },
    mutations: {
      retry: false,
    },
  },
});

useAuthStore.subscribe((current, previous) => {
  if (
    current.token !== previous.token ||
    current.sessionNonce !== previous.sessionNonce
  ) {
    queryClient.clear();
  }
});
