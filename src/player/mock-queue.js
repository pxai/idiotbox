/**
 * Five hardcoded MediaItems for Milestone 2: 2 text-only, 2 image, 1 video.
 *
 * Everything is self-contained (inline SVG data URIs and a bundled sample
 * video) so the player can be developed offline and makes no network request.
 * Milestone 3 replaces this with the real queue — delete this file then,
 * along with `src/player/mock/`.
 */
import { makeItem } from '../core/schema.js';

const LANDSCAPE = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxNjAwIiBoZWlnaHQ9IjkwMCIgdmlld0JveD0iMCAwIDE2MDAgOTAwIj48ZGVmcz48bGluZWFyR3JhZGllbnQgaWQ9InMiIHgxPSIwIiB5MT0iMCIgeDI9IjEiIHkyPSIxIj48c3RvcCBvZmZzZXQ9IjAiIHN0b3AtY29sb3I9IiMxZTNhOGEiLz48c3RvcCBvZmZzZXQ9IjAuNTUiIHN0b3AtY29sb3I9IiM5MzMzZWEiLz48c3RvcCBvZmZzZXQ9IjEiIHN0b3AtY29sb3I9IiNmOTczMTYiLz48L2xpbmVhckdyYWRpZW50PjwvZGVmcz48cmVjdCB3aWR0aD0iMTYwMCIgaGVpZ2h0PSI5MDAiIGZpbGw9InVybCgjcykiLz48Y2lyY2xlIGN4PSIxMjQwIiBjeT0iMjIwIiByPSIxMjAiIGZpbGw9IiNmZGU2OGEiIG9wYWNpdHk9IjAuOSIvPjxwYXRoIGQ9Ik0wIDc2MCBMMzgwIDUyMCBMNzAwIDc0MCBMMTAxMCA0NzAgTDEzMDAgNzAwIEwxNjAwIDU0MCBMMTYwMCA5MDAgTDAgOTAwIFoiIGZpbGw9IiMwZjE3MmEiIG9wYWNpdHk9IjAuODUiLz48dGV4dCB4PSI2MCIgeT0iODYwIiBmb250LWZhbWlseT0ic3lzdGVtLXVpLHNhbnMtc2VyaWYiIGZvbnQtc2l6ZT0iMzQiIGZpbGw9IiNlMmU4ZjAiIG9wYWNpdHk9IjAuNiI+bW9jayBsYW5kc2NhcGUgMTY6OTwvdGV4dD48L3N2Zz4=';

const PORTRAIT = 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI5MDAiIGhlaWdodD0iMTIwMCIgdmlld0JveD0iMCAwIDkwMCAxMjAwIj48ZGVmcz48cmFkaWFsR3JhZGllbnQgaWQ9ImciIGN4PSIwLjUiIGN5PSIwLjM1IiByPSIwLjgiPjxzdG9wIG9mZnNldD0iMCIgc3RvcC1jb2xvcj0iI2ZiY2ZlOCIvPjxzdG9wIG9mZnNldD0iMSIgc3RvcC1jb2xvcj0iIzRjMWQ5NSIvPjwvcmFkaWFsR3JhZGllbnQ+PC9kZWZzPjxyZWN0IHdpZHRoPSI5MDAiIGhlaWdodD0iMTIwMCIgZmlsbD0idXJsKCNnKSIvPjxnIGZpbGw9Im5vbmUiIHN0cm9rZT0iIzBmMTcyYSIgc3Ryb2tlLXdpZHRoPSIxMCIgb3BhY2l0eT0iMC41Ij48Y2lyY2xlIGN4PSI0NTAiIGN5PSI1MjAiIHI9IjExMCIvPjxjaXJjbGUgY3g9IjQ1MCIgY3k9IjUyMCIgcj0iMjAwIi8+PGNpcmNsZSBjeD0iNDUwIiBjeT0iNTIwIiByPSIyOTAiLz48L2c+PHRleHQgeD0iNTAiIHk9IjExNTAiIGZvbnQtZmFtaWx5PSJzeXN0ZW0tdWksc2Fucy1zZXJpZiIgZm9udC1zaXplPSIzNCIgZmlsbD0iI2Y4ZmFmYyIgb3BhY2l0eT0iMC43Ij5tb2NrIHBvcnRyYWl0IDM6NDwvdGV4dD48L3N2Zz4=';

const AVATARS = {
  ada: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI5NiIgaGVpZ2h0PSI5NiIgdmlld0JveD0iMCAwIDk2IDk2Ij48Y2lyY2xlIGN4PSI0OCIgY3k9IjQ4IiByPSI0OCIgZmlsbD0iI2VjNDg5OSIvPjx0ZXh0IHg9IjQ4IiB5PSI2MiIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9InN5c3RlbS11aSxzYW5zLXNlcmlmIiBmb250LXNpemU9IjQyIiBmb250LXdlaWdodD0iNjAwIiBmaWxsPSIjZmZmIj5BPC90ZXh0Pjwvc3ZnPg==',
  linus: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI5NiIgaGVpZ2h0PSI5NiIgdmlld0JveD0iMCAwIDk2IDk2Ij48Y2lyY2xlIGN4PSI0OCIgY3k9IjQ4IiByPSI0OCIgZmlsbD0iIzBlYTVlOSIvPjx0ZXh0IHg9IjQ4IiB5PSI2MiIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9InN5c3RlbS11aSxzYW5zLXNlcmlmIiBmb250LXNpemU9IjQyIiBmb250LXdlaWdodD0iNjAwIiBmaWxsPSIjZmZmIj5MPC90ZXh0Pjwvc3ZnPg==',
  grace: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI5NiIgaGVpZ2h0PSI5NiIgdmlld0JveD0iMCAwIDk2IDk2Ij48Y2lyY2xlIGN4PSI0OCIgY3k9IjQ4IiByPSI0OCIgZmlsbD0iIzIyYzU1ZSIvPjx0ZXh0IHg9IjQ4IiB5PSI2MiIgdGV4dC1hbmNob3I9Im1pZGRsZSIgZm9udC1mYW1pbHk9InN5c3RlbS11aSxzYW5zLXNlcmlmIiBmb250LXNpemU9IjQyIiBmb250LXdlaWdodD0iNjAwIiBmaWxsPSIjZmZmIj5HPC90ZXh0Pjwvc3ZnPg==',
};

export const MOCK_QUEUE = [
  makeItem({
    id: 'x_mock_1',
    platform: 'x',
    author: { name: 'Ada Lovelace', handle: '@ada', avatarUrl: AVATARS.ada },
    text: 'The Analytical Engine does not occupy common ground with mere calculating machines. It holds a position wholly its own.',
    publishedAt: '2026-11-28T09:12:00Z',
    originalUrl: 'https://x.com/ada/status/1',
    collectedAt: Date.now(),
  }),
  makeItem({
    id: 'reddit_mock_1',
    platform: 'reddit',
    author: { name: 'r/analog', handle: 'u/grace', avatarUrl: AVATARS.grace },
    text: 'Shot this on expired film and the colours came out better than anything I have metered properly all year.',
    media: [{ type: 'image', url: LANDSCAPE, aspectRatio: 16 / 9 }],
    publishedAt: '2026-11-28T08:40:00Z',
    originalUrl: 'https://www.reddit.com/r/analog/comments/mock1/',
    collectedAt: Date.now(),
  }),
  makeItem({
    id: 'x_mock_2',
    platform: 'x',
    author: { name: 'Linus Pauling', handle: '@linus', avatarUrl: AVATARS.linus },
    text: 'Satisfaction of one\u2019s curiosity is one of the greatest sources of happiness in life.',
    publishedAt: '2026-11-28T08:05:00Z',
    originalUrl: 'https://x.com/linus/status/2',
    collectedAt: Date.now(),
  }),
  makeItem({
    id: 'x_mock_3',
    platform: 'x',
    author: { name: 'Grace Hopper', handle: '@grace', avatarUrl: AVATARS.grace },
    text: 'Testing the portrait path: tall media must letterbox instead of cropping the subject.',
    media: [{ type: 'image', url: PORTRAIT, aspectRatio: 3 / 4 }],
    publishedAt: '2026-11-27T19:30:00Z',
    originalUrl: 'https://x.com/grace/status/3',
    collectedAt: Date.now(),
  }),
  makeItem({
    id: 'reddit_mock_2',
    platform: 'reddit',
    author: { name: 'r/videos', handle: 'u/ada', avatarUrl: AVATARS.ada },
    text: 'Five seconds of test pattern. The player should advance when it ends, not on a timer.',
    media: [{ type: 'video', url: 'mock/sample-video.mp4', aspectRatio: 16 / 9 }],
    publishedAt: '2026-11-27T18:00:00Z',
    originalUrl: 'https://www.reddit.com/r/videos/comments/mock2/',
    collectedAt: Date.now(),
  }),
];
