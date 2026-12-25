export async function copyText(text: string): Promise<void> {
  if (!globalThis.navigator?.clipboard?.writeText) {
    throw new Error('Clipboard is unavailable');
  }
  await navigator.clipboard.writeText(text);
}
