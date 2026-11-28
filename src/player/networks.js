/**
 * What the empty state offers, in display order.
 *
 * `collector: true` means Idiotbox can actually read that platform today —
 * keep it in step with the collectors registered in the service worker.
 * The rest are listed so the picker shows where this is going, marked "soon"
 * rather than silently absent.
 */
export const NETWORKS = [
  { platform: 'x', url: 'https://x.com/home', collector: true, brandColor: '#e7e9ea' },
  { platform: 'reddit', url: 'https://www.reddit.com/', collector: true },
  { platform: 'instagram', url: 'https://www.instagram.com/', collector: false },
  { platform: 'youtube', url: 'https://www.youtube.com/', collector: false },
  { platform: 'tiktok', url: 'https://www.tiktok.com/', collector: false },
  { platform: 'bluesky', url: 'https://bsky.app/', collector: false },
];
