const OLD_NAME = 'ownpilot';

/** Browser settings saved under LEO's old name keep working under the new one. */
export function adoptLegacyStorage(storage: Storage): void {
  for (const key of Object.keys(storage)) {
    if (!key.startsWith(OLD_NAME)) continue;
    const name = `leo${key.slice(OLD_NAME.length)}`;
    if (storage.getItem(name) === null) storage.setItem(name, storage.getItem(key) ?? '');
    storage.removeItem(key);
  }
}

/** Called once, before the page is drawn. */
export function adoptLegacyBrowserSettings(): void {
  try {
    adoptLegacyStorage(localStorage);
    adoptLegacyStorage(sessionStorage);
  } catch {
    // Storage can be blocked by the browser; LEO then starts with its defaults.
  }
}
