import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const fs = vi.hoisted(() => ({
  sizes: new Map<string, number>(),
  dirs: new Set<string>(),
  download: null as null | ((url: string, signal: AbortSignal) => Promise<void>),
}));
const pickers = vi.hoisted(() => ({
  library: vi.fn(),
  documents: vi.fn(),
  persist: vi.fn(),
  remove: vi.fn(async () => {}),
  removeCache: vi.fn(async () => {}),
}));

vi.mock("expo-file-system", () => {
  class Directory {
    readonly uri: string;
    constructor(parent: string | { readonly uri: string }, name: string) {
      this.uri = `${typeof parent === "string" ? parent : parent.uri}/${name}`;
    }
    get exists() {
      return fs.dirs.has(this.uri);
    }
    create() {
      fs.dirs.add(this.uri);
    }
    delete() {
      for (const dir of fs.dirs) if (dir.startsWith(this.uri)) fs.dirs.delete(dir);
    }
  }
  class File {
    readonly uri: string;
    constructor(parent: string | { readonly uri: string }, name?: string) {
      const base = typeof parent === "string" ? parent : parent.uri;
      this.uri = name === undefined ? base : `${base}/${name}`;
    }
    get size() {
      return fs.sizes.get(this.uri) ?? null;
    }
    get name() {
      return this.uri.split("/").at(-1) ?? "";
    }
    get type() {
      return "";
    }
    static async downloadFileAsync(
      url: string,
      destination: File,
      options: { readonly signal: AbortSignal },
    ) {
      await fs.download?.(url, options.signal);
      return destination;
    }
  }
  return { Directory, File, Paths: { cache: "file:///cache" } };
});
vi.mock("expo-image-picker", () => ({
  launchImageLibraryAsync: pickers.library,
  UIImagePickerPreferredAssetRepresentationMode: { Current: "current" },
}));
vi.mock("expo-document-picker", () => ({ getDocumentAsync: pickers.documents }));
vi.mock("../../../lib/composerImages", () => ({
  createComposerFileAttachment: pickers.persist,
  removePersistedComposerAttachmentFile: pickers.remove,
  removeDocumentPickerCacheFiles: pickers.removeCache,
}));
vi.mock("../../../lib/uuid", () => ({ uuidv4: () => "one" }));
const platform = vi.hoisted(() => ({ OS: "ios" }));
vi.mock("react-native", () => ({ Platform: platform }));

import { avalonFilesDownload, avalonFilesPick } from "./avalonFilesLocal";

const MB = 1024 * 1024;

describe("avalonFilesPick", () => {
  beforeEach(() => {
    fs.sizes.clear();
    pickers.persist.mockReset();
    pickers.persist.mockImplementation(async (input: { uri: string; name: string }) => ({
      type: "file",
      id: input.name,
      fileUri: `file:///documents/${input.name}`,
      ...input,
    }));
    pickers.remove.mockClear();
  });

  it("keeps a large photo's own bytes, name and type", async () => {
    fs.sizes.set("file:///cache/IMG_0001.HEIC", 24 * MB);
    pickers.library.mockResolvedValue({
      canceled: false,
      assets: [
        {
          type: "image",
          uri: "file:///cache/IMG_0001.HEIC",
          fileName: "IMG_0001.HEIC",
          mimeType: "image/heic",
        },
      ],
    });

    const picked = await avalonFilesPick("photo");

    expect(picked.error).toBeNull();
    expect(pickers.library.mock.calls[0]?.[0]).toMatchObject({
      preferredAssetRepresentationMode: "current",
    });
    expect(pickers.persist).toHaveBeenCalledWith(
      expect.objectContaining({
        uri: "file:///cache/IMG_0001.HEIC",
        name: "IMG_0001.HEIC",
        mimeType: "image/heic",
        maxBytes: 50 * MB,
      }),
    );
    expect(picked.drafts.map((draft) => draft.type)).toEqual(["file"]);
  });

  it("renames a picked media id on Android only", async () => {
    fs.sizes.set("file:///cache/92.png", MB);
    const pick = async (os: string) => {
      platform.OS = os;
      pickers.persist.mockClear();
      pickers.library.mockResolvedValue({
        canceled: false,
        assets: [{ type: "image", uri: "file:///cache/92.png", fileName: "92.png" }],
      });
      await avalonFilesPick("photo");
      return (pickers.persist.mock.calls[0]?.[0] as { name: string } | undefined)?.name;
    };
    expect(await pick("ios")).toBe("92.png");
    expect(await pick("android")).toMatch(/^Photo \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d\.png$/);
    platform.OS = "ios";
  });

  it("refuses an oversized selection before staging any files and accepts a retry at the limit", async () => {
    const assets = Array.from({ length: 101 }, (_, i) => ({
      uri: `file:///cache/${i}.txt`,
      name: `${i}.txt`,
    }));
    pickers.documents.mockResolvedValueOnce({ canceled: false, assets });

    const refused = await avalonFilesPick("file");

    expect(refused.error).toBe("Nothing was uploaded. Choose up to 100 files at a time.");
    expect(refused.drafts).toEqual([]);
    expect(pickers.persist).not.toHaveBeenCalled();
    expect(pickers.removeCache).toHaveBeenCalledWith(assets.map((asset) => asset.uri));

    const retry = assets.slice(0, 100);
    pickers.documents.mockResolvedValueOnce({ canceled: false, assets: retry });
    const accepted = await avalonFilesPick("file");
    expect(accepted.error).toBeNull();
    expect(accepted.drafts.map((draft) => draft.name)).toEqual(retry.map((asset) => asset.name));
  });

  it("refuses a file over the Files limit with Files' sentence, keeping nothing", async () => {
    fs.sizes.set("file:///cache/small.png", MB);
    fs.sizes.set("file:///cache/film.mov", 60 * MB);
    pickers.documents.mockResolvedValue({
      canceled: false,
      assets: [
        { uri: "file:///cache/small.png", name: "small.png", mimeType: "image/png" },
        { uri: "file:///cache/film.mov", name: "film.mov", mimeType: "video/quicktime" },
      ],
    });

    const picked = await avalonFilesPick("file");

    expect(picked.drafts).toEqual([]);
    expect(picked.error).toBe("film.mov is larger than 50 MB, so nothing was uploaded.");
    expect(pickers.persist).not.toHaveBeenCalled();
  });
});

describe("avalonFilesDownload", () => {
  beforeEach(() => {
    fs.dirs.clear();
    fs.download = null;
  });

  it("clears an earlier run's copies once, then keeps this run's", async () => {
    fs.dirs.add("file:///cache/avalon-files");
    fs.dirs.add("file:///cache/avalon-files/left-over");

    const first = await avalonFilesDownload("https://host/a", new AbortController().signal);
    expect(fs.dirs.has("file:///cache/avalon-files/left-over")).toBe(false);
    expect(first?.uri).toBe("file:///cache/avalon-files/one/file");

    fs.dirs.add("file:///cache/avalon-files/other");
    await avalonFilesDownload("https://host/b", new AbortController().signal);
    expect(fs.dirs.has("file:///cache/avalon-files/other")).toBe(true);
  });

  it("cancels on leaving and drops a copy that lands afterwards", async () => {
    const leaving = new AbortController();
    let seen: AbortSignal | undefined;
    fs.download = async (_url, signal) => {
      seen = signal;
      leaving.abort();
    };

    const local = await avalonFilesDownload("https://host/a", leaving.signal);

    expect(seen).toBe(leaving.signal);
    expect(local).toBeNull();
    expect(fs.dirs.has("file:///cache/avalon-files/one")).toBe(false);
  });
});
