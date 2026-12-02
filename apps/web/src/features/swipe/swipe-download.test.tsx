import { fireEvent, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Sonner from 'sonner';
import type { SwipeItem } from '@conbert/schemas';
import { ApiRequestError } from '@/lib/api';
import { renderWithProviders } from '@/test/render';
import type * as SwipeApi from './swipe-api';
import { SwipeView } from './SwipeView';

const api = vi.hoisted(() => ({
  download: vi.fn(),
  swipe: vi.fn(),
  items: [] as SwipeItem[],
  toastError: vi.fn(),
}));

vi.mock('sonner', async (importOriginal) => {
  const real = await importOriginal<typeof Sonner>();
  return { ...real, toast: Object.assign(vi.fn(), real.toast, { error: api.toastError }) };
});

vi.mock('./swipe-api', async (importOriginal) => ({
  ...(await importOriginal<typeof SwipeApi>()),
  useMediaStatus: () => ({
    isPending: false,
    isError: false,
    data: {
      target: { id: 't', name: 'NAS' },
      problem: null,
      items: 2,
      unsorted: 2,
      favorites: 0,
      lastSyncAt: null,
      syncing: false,
      progress: null,
      syncError: null,
    },
  }),
  useSwipeSources: () => ({ data: { sources: [] } }),
  fetchNext: () => {
    const items = api.items;
    api.items = [];
    return Promise.resolve({ items, pending: 0, newRound: false });
  },
  sendSwipe: (...args: unknown[]) => api.swipe(...args),
  downloadItem: (...args: unknown[]) => api.download(...args),
}));

const item = (id: string): SwipeItem => ({
  id,
  targetId: 't',
  path: `Insta/${id}.jpg`,
  name: `${id}.jpg`,
  size: 1000,
  kind: 'image',
  status: 'present',
});

beforeEach(() => {
  api.items = [item('erstes'), item('zweites')];
  api.download.mockReset().mockResolvedValue(undefined);
  api.swipe.mockReset();
  api.toastError.mockReset();
});

describe('downloading in Swipe', () => {
  it('saves the card on top, without deciding anything', async () => {
    renderWithProviders(<SwipeView />);
    const button = await screen.findByRole('button', { name: /erstes\.jpg/ });
    await waitFor(() => expect(button).toBeEnabled());
    // A touch on the button must not start dragging the card.
    fireEvent.pointerDown(button, { pointerId: 1, clientX: 10, clientY: 10 });
    await userEvent.click(button);
    expect(api.download).toHaveBeenCalledWith(expect.objectContaining({ id: 'erstes' }));
    expect(api.swipe).not.toHaveBeenCalled();
    // The card is still there.
    expect(screen.getByRole('button', { name: /erstes\.jpg/ })).toBeInTheDocument();
  });

  it('downloads with the D key', async () => {
    renderWithProviders(<SwipeView />);
    await screen.findByRole('button', { name: /erstes\.jpg/ });
    fireEvent.keyDown(document.body, { key: 'd' });
    await waitFor(() => expect(api.download).toHaveBeenCalledOnce());
    expect(api.swipe).not.toHaveBeenCalled();
  });

  it('explains a failed download', async () => {
    api.download.mockRejectedValue(new ApiRequestError(404, 'errors.storageNotFound'));
    renderWithProviders(<SwipeView />);
    await userEvent.click(await screen.findByRole('button', { name: /erstes\.jpg/ }));
    // What happened, plus cause and what to do.
    await waitFor(() =>
      expect(api.toastError).toHaveBeenCalledWith(
        'Diesen Ordner oder diese Datei gibt es dort nicht.',
        expect.objectContaining({ description: expect.stringMatching(/\S/) as unknown }),
      ),
    );
  });
});

describe('downloadItem', () => {
  const clicks: { href: string; download: string }[] = [];
  beforeEach(() => {
    clicks.length = 0;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicks.push({ href: this.getAttribute('href') ?? '', download: this.download });
    });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => vi.restoreAllMocks());

  it('fetches the original file and saves it under its own name', async () => {
    const { downloadItem } = await vi.importActual<typeof SwipeApi>('./swipe-api');
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response(new Blob(['bytes'])));
    await downloadItem({ ...item('a'), path: 'Insta/Ä b.jpg', name: 'Ä b.jpg' });
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/targets/t/file?path=Insta%2F%C3%84%20b.jpg&download=1',
      expect.anything(),
    );
    expect(clicks).toEqual([{ href: 'blob:x', download: 'Ä b.jpg' }]);
  });

  it('hands big videos straight to the browser', async () => {
    const { downloadItem, DIRECT_DOWNLOAD_BYTES } =
      await vi.importActual<typeof SwipeApi>('./swipe-api');
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    await downloadItem({ ...item('v'), kind: 'video', size: DIRECT_DOWNLOAD_BYTES + 1 });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(clicks).toEqual([
      { href: '/api/targets/t/file?path=Insta%2Fv.jpg&download=1', download: 'v.jpg' },
    ]);
  });

  it('turns an error answer into a three-part message', async () => {
    const { downloadItem } = await vi.importActual<typeof SwipeApi>('./swipe-api');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      Response.json(
        { error: { code: 'NOT_FOUND', messageKey: 'errors.api.notFound', details: 'x' } },
        { status: 404 },
      ),
    );
    await expect(downloadItem(item('a'))).rejects.toMatchObject({
      messageKey: 'errors.api.notFound',
    });
    expect(clicks).toEqual([]);
  });
});
