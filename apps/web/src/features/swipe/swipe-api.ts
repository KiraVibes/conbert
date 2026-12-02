import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import {
  mediaStatusSchema,
  reorganizePlanSchema,
  reorganizeResultSchema,
  swipeItemSchema,
  swipeSourceSchema,
  swipeStateSchema,
  type ReorganizePlan,
  type SwipeAction,
  type SwipeItem,
  type SwipeMode,
} from '@conbert/schemas';
import { apiBlob, apiGet, apiPost } from '@/lib/api';

export const MEDIA_STATUS_KEY = ['media-status'] as const;

/** The index's state; asks again every second while a sync runs. */
export function useMediaStatus() {
  return useQuery({
    queryKey: MEDIA_STATUS_KEY,
    queryFn: () => apiGet('/api/media/status', mediaStatusSchema),
    refetchInterval: (query) => (query.state.data?.syncing ? 1000 : false),
  });
}

export const startSync = () => apiPost('/api/media/sync', {}, mediaStatusSchema);

export function useSwipeSources(mode: SwipeMode, sorted: boolean, enabled: boolean) {
  return useQuery({
    queryKey: ['swipe-sources', mode, sorted],
    queryFn: () =>
      apiGet(
        `/api/swipe/sources?mode=${mode}&sorted=${sorted ? '1' : '0'}`,
        z.object({ sources: z.array(swipeSourceSchema) }),
      ),
    enabled,
  });
}

const nextSchema = z.object({
  items: z.array(swipeItemSchema),
  pending: z.number().int(),
  /** Every favourite was seen: they come again, freshly shuffled. */
  newRound: z.boolean().default(false),
});

export function fetchNext(query: {
  mode: SwipeMode;
  folders: string[];
  sorted: boolean;
  exclude: string[];
  count?: number;
}) {
  const params = new URLSearchParams({
    mode: query.mode,
    sorted: query.sorted ? '1' : '0',
    count: String(query.count ?? 6),
  });
  if (query.folders.length > 0) params.set('folders', JSON.stringify(query.folders));
  if (query.exclude.length > 0) params.set('exclude', query.exclude.join(','));
  return apiGet(`/api/swipe/next?${params.toString()}`, nextSchema);
}

export const sendSwipe = (itemId: string, action: SwipeAction) =>
  apiPost('/api/swipe/action', { itemId, action }, swipeStateSchema);

export const undoSwipe = () =>
  apiPost(
    '/api/swipe/undo',
    {},
    z.object({
      item: swipeItemSchema.nullable(),
      action: z.string().nullable(),
      pending: z.number().int(),
    }),
  );

export const flushSwipes = () => apiPost('/api/swipe/flush', {}, swipeStateSchema);

export const planReorganize = () => apiGet('/api/media/reorganize', reorganizePlanSchema);

export const applyReorganize = (body: {
  moves: { from: string; to: string }[];
  leftovers: string[];
  posts: { folder: string; id: string }[];
}) => apiPost('/api/media/reorganize', body, reorganizeResultSchema);

export type { ReorganizePlan, SwipeItem };

/** The card's file, straight from the storage location (the browser caches it). */
export function cardUrl(item: SwipeItem): string {
  return `/api/targets/${item.targetId}/file?path=${encodeURIComponent(item.path)}`;
}

/** The same original file, but to save it (no preview size limit, original name). */
export function downloadUrl(item: SwipeItem): string {
  return `${cardUrl(item)}&download=1`;
}

/**
 * Above this the file goes straight to the browser's download manager (no copy
 * in memory – phones run out of it); smaller files are fetched first so a
 * failure shows a proper error instead of a broken download.
 */
export const DIRECT_DOWNLOAD_BYTES = 150 * 1024 * 1024;

/** Saves the card's original file on the device, under its original name. */
export async function downloadItem(item: SwipeItem): Promise<void> {
  const link = document.createElement('a');
  link.download = item.name;
  if (item.size > DIRECT_DOWNLOAD_BYTES) {
    link.href = downloadUrl(item);
    link.click();
    return;
  }
  const url = URL.createObjectURL(await apiBlob(downloadUrl(item)));
  link.href = url;
  document.body.append(link);
  link.click();
  link.remove();
  // Give the browser a moment to start the download before freeing it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
