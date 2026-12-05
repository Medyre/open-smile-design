import type { Page } from "@playwright/test";

/** Leave no browser picker in the way: saving downloads, opening uses the file input. */
async function plainFiles(page: Page) {
  await page.evaluate(() => {
    for (const name of ["showSaveFilePicker", "showOpenFilePicker"]) Object.defineProperty(window, name, { value: undefined, configurable: true });
  });
}

/**
 * ⌘S, and the file the person gets. A save asked for while the work is still
 * opening is not taken, so the press is repeated until a file comes.
 */
async function saveToFile(page: Page): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    const download = page.waitForEvent("download", { timeout: 3000 }).catch(() => null);
    await page.keyboard.press("ControlOrMeta+s");
    const file = await download;
    if (file) return (await file.path())!;
    if (attempt >= 6) throw new Error("The work was not saved to a file.");
  }
}

/**
 * What a reload used to test, now that nothing is kept in the browser: save the
 * work as a file (⌘S), reload the page, and open that file again (⌘O).
 */
export async function saveAndReopen(page: Page) {
  await plainFiles(page);
  const file = await saveToFile(page);
  const unsaved: string[] = [];
  const leaving = (dialog: import("@playwright/test").Dialog) => { unsaved.push(dialog.type()); void dialog.accept(); };
  page.on("dialog", leaving);
  await page.reload();
  page.off("dialog", leaving);
  if (unsaved.length) console.warn("saveAndReopen: the page asked before leaving right after a save");
  await plainFiles(page);
  // The keys are heard once the reloaded page has mounted (WebKit can report the load before that), so ⌘O is
  // pressed again until the chooser comes, as ⌘S above.
  for (let attempt = 0; ; attempt++) {
    const chooser = page.waitForEvent("filechooser", { timeout: 3000 }).catch(() => null);
    await page.keyboard.press("ControlOrMeta+o");
    const opened = await chooser;
    if (opened) { await opened.setFiles(file); return; }
    if (attempt >= 6) throw new Error("No file chooser came for ⌘O.");
  }
}

type SavedStores = Record<string, Record<string, { key: unknown; value: any }[]>>;

/** Saves the work (⌘S) and reads the stores back out of the file the user gets. */
export async function savedStores(page: Page): Promise<SavedStores> {
  const { readFile } = await import("node:fs/promises");
  const { readZip } = await import("../../src/export/zipArchive");
  await plainFiles(page);
  const entries = await readZip(new Uint8Array(await readFile(await saveToFile(page))));
  const manifest = JSON.parse(new TextDecoder().decode(entries.get("open-smile-design.json")!)) as {
    databases: { name: string; stores: { name: string; records: { key: unknown; value: unknown }[] }[] }[];
  };
  return Object.fromEntries(manifest.databases.map(db => [db.name, Object.fromEntries(db.stores.map(store => [store.name, store.records]))])) as SavedStores;
}
