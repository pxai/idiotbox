/**
 * The one place that touches chrome.storage.local.
 *
 * Everything else takes this object as a parameter, which is what keeps
 * `src/core/` pure and unit-testable with a plain fake.
 */
export const chromeStorage = {
  async get(key, fallback = null) {
    const result = await chrome.storage.local.get(key);
    return result[key] ?? fallback;
  },
  async set(key, value) {
    await chrome.storage.local.set({ [key]: value });
  },
};
