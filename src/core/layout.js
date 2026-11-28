/**
 * How a card is laid out: content in the middle, replies in the side rails.
 *
 * Pure. The player asks it where each reply goes; the settings page
 * (Milestone 7) will write the configuration this reads.
 */

export const LAYOUT_KEY = 'layout';

/**
 * Where replies go.
 *
 *  around — a ring of up to six around the content, best in the slots
 *           closest to eye level. The content keeps the middle.
 *  both / left / right — stacked in one or two rails.
 *  off    — content only.
 */
export const REPLY_SIDES = ['around', 'both', 'left', 'right', 'off'];

/**
 * The ring, in order of prominence: level with the content first, then above,
 * then below. A reply ranked first lands beside the post, not under it.
 */
export const AROUND_SLOTS = [
  { side: 'left', row: 2 },
  { side: 'right', row: 2 },
  { side: 'left', row: 1 },
  { side: 'right', row: 1 },
  { side: 'left', row: 3 },
  { side: 'right', row: 3 },
];

export const DEFAULT_LAYOUT = {
  replies: 'around',
  /** Per rail. Beyond this the rail scrolls out of the safe area on a TV. */
  maxRepliesPerSide: 3,
  /** Justify the body text (not the title). */
  justifyBody: true,
};

/**
 * Merge stored settings over the defaults, dropping anything invalid. Storage
 * can hold junk from an older version, and a broken value must not blank the
 * screen — it falls back to the default instead.
 */
export function resolveLayout(stored) {
  const layout = { ...DEFAULT_LAYOUT };
  if (!stored || typeof stored !== 'object') return layout;

  if (REPLY_SIDES.includes(stored.replies)) layout.replies = stored.replies;

  if (Number.isFinite(stored.maxRepliesPerSide)) {
    layout.maxRepliesPerSide = Math.max(0, Math.min(8, Math.floor(stored.maxRepliesPerSide)));
  }

  if (typeof stored.justifyBody === 'boolean') layout.justifyBody = stored.justifyBody;

  return layout;
}

/**
 * Deal replies into the rails that are turned on.
 *
 * With both rails, they alternate left/right in order, so reading down one
 * side does not skip the conversation entirely. With one rail, they stack.
 *
 * @param {Array<object>} replies
 * @param {object} [layout]
 * @returns {{left: object[], right: object[]}}
 */
export function splitReplies(replies, layout = DEFAULT_LAYOUT) {
  const { replies: sides, maxRepliesPerSide } = resolveLayout(layout);
  const list = Array.isArray(replies) ? replies : [];

  if (sides === 'off' || maxRepliesPerSide === 0) return { left: [], right: [] };
  if (sides === 'left') return { left: list.slice(0, maxRepliesPerSide), right: [] };
  if (sides === 'right') return { left: [], right: list.slice(0, maxRepliesPerSide) };

  const left = [];
  const right = [];
  for (const reply of list) {
    const target = left.length <= right.length ? left : right;
    if (target.length >= maxRepliesPerSide) {
      if (left.length >= maxRepliesPerSide && right.length >= maxRepliesPerSide) break;
      continue;
    }
    target.push(reply);
  }

  return { left, right };
}

/** Which rails should exist in the DOM at all. */
export function activeRails(layout = DEFAULT_LAYOUT) {
  const { replies: sides } = resolveLayout(layout);
  return {
    left: sides === 'around' || sides === 'both' || sides === 'left',
    right: sides === 'around' || sides === 'both' || sides === 'right',
  };
}

/**
 * Place already-ranked replies into the ring around the content.
 *
 * Each side comes back as three slots, top to bottom, with `null` where
 * nothing was placed — the gaps are what keep the remaining replies level
 * with the post instead of sliding up to meet it.
 *
 * @param {Array<object>} ranked most valued first
 * @param {object} [layout]
 * @returns {{left: Array<object|null>, right: Array<object|null>}}
 */
export function arrangeAround(ranked, layout = DEFAULT_LAYOUT) {
  const { maxRepliesPerSide } = resolveLayout(layout);
  const list = Array.isArray(ranked) ? ranked : [];

  const left = [null, null, null];
  const right = [null, null, null];
  const placed = { left: 0, right: 0 };

  for (const slot of AROUND_SLOTS) {
    if (!list.length) break;
    if (slot.row > 3) continue;
    if (placed[slot.side] >= maxRepliesPerSide) continue;

    const reply = list[placed.left + placed.right];
    if (!reply) break;

    (slot.side === 'left' ? left : right)[slot.row - 1] = reply;
    placed[slot.side] += 1;
  }

  return { left, right };
}

/**
 * The one call the player makes: rails, and what goes in them.
 *
 * @returns {{mode: string, around: boolean, left: Array, right: Array}}
 */
export function arrangeReplies(ranked, layout = DEFAULT_LAYOUT) {
  const resolved = resolveLayout(layout);

  if (resolved.replies === 'around') {
    const { left, right } = arrangeAround(ranked, resolved);
    return { mode: 'around', around: true, left, right };
  }

  const { left, right } = splitReplies(ranked, resolved);
  return { mode: resolved.replies, around: false, left, right };
}
