// Storage adapters. Local PC storage is the default replacement for a
// cloud VM. External services are connection points only — no credential
// is stored here, and no real connection is made by this file.

export const STORAGE_ADAPTERS = [
  { id: "local-pc", name: "Local PC storage", note: "Long-term memory lives on the PC. If the PC is lost, the user must manage backup." },
  { id: "google-drive", name: "Google Drive", note: "Connect with the user's own official OAuth login. Not connected in this build." },
  { id: "other-external", name: "Other external service", note: "Add one adapter at a time, with the user's own login. No keys in code." },
];

export function getAdapter(id) {
  return STORAGE_ADAPTERS.find((a) => a.id === id) || null;
}

export function assertNoCredentialInConfig(config) {
  const text = JSON.stringify(config || {});
  const bad = ["api_key", "apiKey", "secret", "token", "password"];
  for (const key of bad) {
    if (text.toLowerCase().includes(key)) {
      throw new Error(`config must not contain credentials (${key})`);
    }
  }
  return true;
}
