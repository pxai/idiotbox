/**
 * Playlist ordering across platforms.
 *
 * Collecting platform by platform and appending each batch whole would give a
 * run of 20 tweets, then a run of 20 Reddit posts. A TV channel should cut
 * between sources, so batches are round-robined before they reach the queue.
 */

/**
 * Round-robin several ordered groups into one list, preserving each group's
 * internal order and skipping groups as they run out.
 *
 * @param {Array<Array<any>>} groups
 * @returns {any[]}
 */
export function interleave(groups) {
  const lists = (groups ?? []).filter((group) => Array.isArray(group) && group.length);
  if (!lists.length) return [];
  if (lists.length === 1) return [...lists[0]];

  const longest = Math.max(...lists.map((list) => list.length));
  const merged = [];

  for (let round = 0; round < longest; round += 1) {
    for (const list of lists) {
      if (round < list.length) merged.push(list[round]);
    }
  }

  return merged;
}
