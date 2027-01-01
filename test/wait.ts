/** Waits until `ready()` holds; after `ms` (3 s by default) fails saying what never happened. */
export async function waitFor(what: string, ready: () => boolean, ms = 3000): Promise<void> {
  for (let i = 0; !ready(); i++) {
    if (i * 5 >= ms) throw new Error(`waited ${ms / 1000} s for ${what}`);
    await Bun.sleep(5);
  }
}
