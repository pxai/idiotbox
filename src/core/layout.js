/**
 * How a card is laid out: content in the middle, replies in the side rails.
 *
 * Pure. The player asks it where each reply goes; the settings page
 * (Milestone 7) will write the configuration this reads.
 */

export const LAYOUT_KEY = 'layout';

/** `replies` picks which rails are used: both, one side, or none. */
export const REPLY_SIDES = ['both', 'left', 'right', 'off'];

export const DEFAULT_LAYOUT = {
  replies: 'both',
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
    left: sides === 'both' || sides === 'left',
    right: sides === 'both' || sides === 'right',
  };
}
