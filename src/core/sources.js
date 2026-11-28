/**
 * Which platforms exist, and which are on by default.
 * One definition, imported by the popup and the service worker.
 */
export const SUPPORTED_SOURCES = ['x', 'reddit', 'instagram'];

/** Instagram has no collector yet, so it stays off. */
export const DEFAULT_SOURCES = { x: true, reddit: true, instagram: false };
