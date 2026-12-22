import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';

import type { TodayArrivalsParams, ArrivalView, ArrivalWorkView } from '../types/today-arrivals';
import {
  getTodayArrivals,
  getOverdueArrivals,
  getArrivalWork,
  getArrivalOrders,
} from './front-desk-api';

export const frontDeskKeys = {
  all: ['front-desk'] as const,
  arrivals: ['front-desk', 'today-arrivals'] as const,
  todayArrivals: (params: TodayArrivalsParams) => [...frontDeskKeys.arrivals, params] as const,
  overdueArrivals: (params: TodayArrivalsParams) =>
    [...frontDeskKeys.all, 'overdue-arrivals', params] as const,
};

const CHECK_IN_UPDATE_KEY = 'hanbay:check-in-completed';

export function refreshArrivalsAfterCheckIn(client: QueryClient) {
  try {
    window.localStorage.setItem(CHECK_IN_UPDATE_KEY, crypto.randomUUID());
  } catch {
    // Polling and focus refresh still work when browser storage is unavailable.
  }
  return client.invalidateQueries({ queryKey: frontDeskKeys.all });
}

export function useArrivals(params: TodayArrivalsParams, view: ArrivalView = 'today') {
  const client = useQueryClient();
  const queryKey =
    view === 'today'
      ? frontDeskKeys.todayArrivals(params)
      : view === 'overdue'
        ? frontDeskKeys.overdueArrivals(params)
        : [...frontDeskKeys.all, 'arrival-work', view, params];
  useArrivalUpdates(client);

  return useQuery({
    queryKey,
    queryFn: () =>
      view === 'today'
        ? getTodayArrivals(params)
        : view === 'overdue'
          ? getOverdueArrivals(params)
          : getArrivalWork(
              params,
              view === 'waiting' ? 'WAITING' : view === 'action' ? 'ACTION_REQUIRED' : 'RESOLVED',
            ),
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[1] === queryKey[1] &&
      previousQuery?.queryKey[2] === queryKey[2] &&
      (previousQuery?.queryKey[3] as TodayArrivalsParams | undefined)?.reason === params.reason &&
      (previousQuery?.queryKey[3] as TodayArrivalsParams | undefined)?.resolvedFrom ===
        params.resolvedFrom &&
      (previousQuery?.queryKey[3] as TodayArrivalsParams | undefined)?.resolvedTo ===
        params.resolvedTo
        ? previous
        : undefined,
    staleTime: 0,
    refetchInterval: 5_000,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  });
}

function useArrivalUpdates(client: QueryClient) {
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key === CHECK_IN_UPDATE_KEY && event.newValue) {
        void client.invalidateQueries({ queryKey: frontDeskKeys.all });
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [client]);
}

export function useArrivalOrders(params: TodayArrivalsParams, view: ArrivalWorkView = 'waiting') {
  const client = useQueryClient();
  useArrivalUpdates(client);
  return useQuery({
    queryKey: [...frontDeskKeys.all, 'arrival-orders', view, params],
    queryFn: () =>
      getArrivalOrders(
        params,
        view === 'waiting' ? 'WAITING' : view === 'action' ? 'ACTION_REQUIRED' : 'RESOLVED',
      ),
    placeholderData: (previous, previousQuery) => {
      const previousParams = previousQuery?.queryKey[3] as TodayArrivalsParams | undefined;
      return previousQuery?.queryKey[2] === view &&
        previousParams?.reason === params.reason &&
        previousParams?.resolvedFrom === params.resolvedFrom &&
        previousParams?.resolvedTo === params.resolvedTo
        ? previous
        : undefined;
    },
    staleTime: 0,
    refetchInterval: 5_000,
    refetchOnWindowFocus: 'always',
    refetchOnReconnect: 'always',
  });
}
