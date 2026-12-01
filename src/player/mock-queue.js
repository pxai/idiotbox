/**
 * Five hardcoded MediaItems: 2 text-only, 2 image, 1 video, with replies on
 * four of them and none on the fifth, so the side rails and their collapse
 * can both be seen.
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
    metrics: { likes: 48200, reposts: 6100, replies: 1300 },
    text: 'The Analytical Engine does not occupy common ground with mere calculating machines. It holds a position wholly its own. The bounds of arithmetic were outstepped the moment the idea of applying cards had occurred, and the engine became the material expression of an abstract branch of mathematical science.',
    replies: [
      // Deliberately out of rank order: the player sorts them.
      { author: { name: 'Charles Babbage', handle: '@babbage' }, text: 'Put more plainly than I managed in forty years of trying.', metrics: { likes: 1240, reposts: 88, replies: 12 }, score: 1240 },
      { author: { name: 'Grace Hopper', handle: '@grace' }, text: 'Still the clearest statement of what a computer is for. I have read it at least once a year since I first found it, and every time a different sentence turns out to be the one that matters. This year it was the cards: the idea that the machine is general because its instructions are just more input, which is the whole of programming in one line, written a century before anyone needed it.', metrics: { likes: 18400, reposts: 2100, replies: 140 }, score: 18400 },
      { author: { name: 'Alan Turing', handle: '@alan' }, text: 'The question is whether the machine can originate anything at all.', metrics: { likes: 9600, reposts: 760, replies: 51 }, score: 9600 },
      { author: { name: 'Linus Pauling', handle: '@linus' }, text: 'Reading this a century late and it has not aged a day.', metrics: { likes: 203, reposts: 4, replies: 1 }, score: 203 },
      { author: { name: 'Katherine Johnson', handle: '@katherine' }, text: 'The engine is the expression; the mathematics is the thing.', metrics: { likes: 4300, reposts: 310, replies: 22 }, score: 4300 },
      { author: { name: 'Hedy Lamarr', handle: '@hedy' }, text: 'People think invention is a flash. It is mostly arithmetic.', metrics: { likes: 760, reposts: 40, replies: 6 }, score: 760 },
      { author: { name: 'Claude Shannon', handle: '@claude' }, text: 'A seventh reply, which should not fit in the ring.', metrics: { likes: 12, reposts: 0, replies: 0 }, score: 12 },
    ],
    publishedAt: '2026-11-28T09:12:00Z',
    originalUrl: 'https://x.com/ada/status/1',
    collectedAt: Date.now(),
  }),
  makeItem({
    id: 'reddit_mock_1',
    platform: 'reddit',
    author: { name: 'r/analog', handle: 'u/grace', avatarUrl: AVATARS.grace },
    title: 'Expired film, unexpected colours',
    metrics: { likes: 2300, replies: 140 },
    text: 'Shot this on a roll that went out of date in 2019 and kept in a drawer since. The colours came out better than anything I have metered properly all year, which is either luck or a lesson.',
    replies: [
      { author: { name: 'u/devnull', handle: 'u/devnull' }, text: 'The shift in the shadows is doing all the work here.', metrics: { likes: 412, reposts: null, replies: 3 }, score: 412 },
      { author: { name: 'u/halide', handle: 'u/halide' }, text: 'What did you develop it in?', metrics: { likes: 1900, reposts: null, replies: 8 }, score: 1900 },
    ],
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
    replies: [
      { author: { name: 'Ada Lovelace', handle: '@ada' }, text: 'And the cheapest, which is rarely mentioned.', metrics: { likes: 2400, reposts: 190, replies: 7 }, score: 2400 },
    ],
    publishedAt: '2026-11-28T08:05:00Z',
    originalUrl: 'https://x.com/linus/status/2',
    collectedAt: Date.now(),
  }),
  makeItem({
    id: 'x_mock_3',
    platform: 'x',
    author: { name: 'Grace Hopper', handle: '@grace', avatarUrl: AVATARS.grace },
    text: 'Testing the portrait path: tall media must letterbox instead of cropping the subject. This card deliberately carries no replies, so the rails should collapse and let the content take the full width.',
    media: [{ type: 'image', url: PORTRAIT, aspectRatio: 3 / 4 }],
    publishedAt: '2026-11-27T19:30:00Z',
    originalUrl: 'https://x.com/grace/status/3',
    collectedAt: Date.now(),
  }),
  makeItem({
    id: 'reddit_mock_2',
    platform: 'reddit',
    author: { name: 'r/videos', handle: 'u/ada', avatarUrl: AVATARS.ada },
    title: 'Five seconds of test pattern',
    text: 'The player should advance when this ends, not on a timer.',
    replies: [
      { author: { name: 'u/sync', handle: 'u/sync' }, text: 'Colour bars still beat most of what is on television.', metrics: { likes: 870, reposts: null, replies: 4 }, score: 870 },
      { author: { name: 'u/vsync', handle: 'u/vsync' }, text: 'Audio is a 330Hz sine, in case anyone unmutes.', metrics: { likes: 65, reposts: null, replies: 0 }, score: 65 },
      // No score at all: it should sort last, not as zero.
      { author: { name: 'u/raster', handle: 'u/raster' }, text: 'Good test card.' },
    ],
    media: [{ type: 'video', url: 'mock/sample-video.mp4', aspectRatio: 16 / 9 }],
    publishedAt: '2026-11-27T18:00:00Z',
    originalUrl: 'https://www.reddit.com/r/videos/comments/mock2/',
    collectedAt: Date.now(),
  }),
  makeItem({
    id: 'x_thread',
    platform: 'x',
    author: { name: 'Grace Hopper', handle: '@grace', avatarUrl: AVATARS.grace },
    text: 'A ship in port is safe, but that is not what ships are built for. A thread on why we kept the nanoseconds.',
    originalUrl: 'https://x.com/grace/status/5',
    publishedAt: '2026-11-28T09:30:00.000Z',
    thread: [
      {
        text: 'I used to hand out pieces of wire, 11.8 inches long: the distance light travels in a nanosecond.',
        media: [],
      },
      {
        text: 'Engineers would ask why a satellite call took so long. I would hold up the wire and let them count.',
        media: [],
      },
      { text: 'You cannot argue with a piece of wire. That is the whole trick of teaching.', media: [] },
    ],
    replies: [
      {
        author: { name: 'Ada Lovelace', handle: '@ada' },
        text: 'The wire is the argument.',
        metrics: { likes: 2100 },
        score: 2100,
      },
      {
        author: { name: 'Alan Turing', handle: '@alan' },
        text: 'Stealing this for Tuesday.',
        metrics: { likes: 870 },
        score: 870,
      },
    ],
  }),
];
