/**
 * A post and its own continuations, as pages of one card.
 *
 * On X a thread is the author replying to themselves: the post page lists
 * those continuations above everyone else's replies, so they come back from
 * the same visit that fetches the replies. They are not replies — they are
 * the rest of the post — and showing only the first part of a thread shows
 * the setup without the point.
 */

/** A part is worth showing if it says something or shows something. */
function hasContent(part) {
  return Boolean(part?.text?.trim() || part?.media?.length);
}

/**
 * The pages of a card: the post first, then its continuations.
 *
 * Always at least one, so the player can treat every card the same way and
 * a card with no thread is simply a thread of one.
 *
 * @param {object} item
 * @returns {Array<{title: string, text: string, media: Array}>}
 */
export function threadParts(item) {
  const head = {
    title: item?.title ?? '',
    text: item?.text ?? '',
    media: item?.media ?? [],
  };

  const thread = Array.isArray(item?.thread) ? item.thread : [];
  const rest = thread.filter(hasContent).map((part) => ({
    title: '',
    text: part.text ?? '',
    // The title belongs to the post, not to every page of it: repeating a
    // Reddit headline over each part would read as a stutter.
    media: part.media ?? [],
  }));

  return [head, ...rest];
}

/** Does this card have more than one page? */
export function isThread(item) {
  return threadParts(item).length > 1;
}
