import {
  BrandKitStoreError,
  type BrandKit,
  type BrandKitPage,
  type BrandKitRecordResult,
  type BrandKitStore,
  type BrandKitSummaryResult,
  type StoredBrandKit,
} from "@identgineer/brand";
import { generateBrandTheme } from "@identgineer/brand/edit";
import { createNotifier } from "../mock-common/notifier.ts";
import { EXAMPLE_KIT } from "./example-kit.ts";

/** The most kits the demo holds: a visitor who has reached it starts again to make room. */
export const MAX_KITS = 5;

/** The example kit's document id: what a session starts with, and what "Start again" restores. */
export const EXAMPLE_DOCUMENT_ID = "example";

/** The package's own limits, which an in-memory store holds to as the CMS's store does. */
const MAX_PAGE_SIZE = 10;
const DOCUMENT_ID = /^[A-Za-z0-9_-]{1,128}$/;

export interface DemoKitStore {
  /** The package's store interface, over the kits held here. */
  readonly store: BrandKitStore;
  /** The kits as held, oldest first, for the page to draw without asking the store a question. */
  readonly kits: () => readonly StoredBrandKit[];
  /** Calls the listener after each change of what is held; returns the function that stops it. */
  readonly subscribe: (listener: () => void) => () => void;
  /** Holds the example kit alone again. */
  readonly reset: () => void;
}

interface Options {
  readonly signal?: AbortSignal;
  readonly isPublic?: boolean;
}

const validation = (fields?: readonly string[]): BrandKitStoreError =>
  new BrandKitStoreError("validation", fields === undefined ? {} : { fields });

function readDocumentId(documentId: unknown): string {
  if (typeof documentId !== "string" || !DOCUMENT_ID.test(documentId)) throw validation();
  return documentId;
}

/** A call that answers as the package's store does: a promise, a throw of the call's own a rejection. */
function asked<Args extends unknown[], Answer>(
  call: (...args: Args) => Answer,
): (...args: Args) => Promise<Answer> {
  return (...args) =>
    new Promise((resolve, reject) => {
      try {
        resolve(call(...args));
      } catch (error) {
        reject(error instanceof Error ? error : new Error("the demo store failed"));
      }
    });
}

function refuseAborted(options: Options | undefined): void {
  if (options?.signal?.aborted === true) throw new BrandKitStoreError("network");
}

function readPage(options: { page?: number; pageSize?: number } | undefined) {
  const page = options?.page ?? 1;
  const pageSize = options?.pageSize ?? MAX_PAGE_SIZE;
  if (!Number.isSafeInteger(page) || page < 1) throw validation();
  if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    throw validation();
  }
  return { page, pageSize };
}

/** A list's summary of a kit: every field but the logo and mark, which a list never holds. */
function summaryOf(stored: StoredBrandKit): BrandKitSummaryResult {
  const { kit } = stored;
  return {
    ok: true,
    record: {
      documentId: stored.documentId,
      isPublic: stored.isPublic,
      summary: {
        id: kit.id,
        name: kit.name,
        ...(kit.tagline === undefined ? {} : { tagline: kit.tagline }),
        colors: kit.colors,
        typography: kit.typography,
        corners: kit.corners,
        tone: kit.tone,
        logos: "not-loaded",
      },
    },
  };
}

/**
 * The package's brand kit store over memory, for the life of the page: it makes no request and
 * keeps nothing in the browser, holds at most `MAX_KITS` kits, starts with the example kit, and
 * refuses what the CMS's store would (a kit that is not one, a logo that is not the sanitiser's own
 * output, a brand id another kit has, a list's summary written back as a kit). A kit it is given is
 * read again, and what it holds is that reading, never the object it was handed.
 */
export function createDemoKitStore(): DemoKitStore {
  const { subscribe, notify } = createNotifier();
  let held: StoredBrandKit[] = [];
  let made = 0;

  const start = (): void => {
    held = [{ documentId: EXAMPLE_DOCUMENT_ID, isPublic: false, kit: EXAMPLE_KIT }];
    made = 0;
  };
  start();

  const find = (documentId: string): StoredBrandKit => {
    const found = held.find((stored) => stored.documentId === documentId);
    if (found === undefined) throw new BrandKitStoreError("not-found");
    return found;
  };

  /** The kit read again, for a write: refused as the CMS's store refuses it. */
  const readKit = (kit: unknown, except: string | undefined, options: Options | undefined) => {
    if (typeof kit === "object" && kit !== null && Object.hasOwn(kit, "logos")) {
      throw validation(["logo", "mark"]);
    }
    const isPublic: unknown = options?.isPublic;
    if (isPublic !== undefined && typeof isPublic !== "boolean") throw validation(["isPublic"]);
    let checked: BrandKit;
    try {
      checked = generateBrandTheme(kit as BrandKit).kit;
    } catch {
      throw validation();
    }
    if (held.some((stored) => stored.documentId !== except && stored.kit.id === checked.id)) {
      throw validation(["brandId"]);
    }
    return { checked, isPublic };
  };

  const record = (stored: StoredBrandKit): BrandKitRecordResult => ({ ok: true, record: stored });

  const list = (publicOnly: boolean) =>
    asked((options?: { page?: number; pageSize?: number; signal?: AbortSignal }): BrandKitPage => {
      const { page, pageSize } = readPage(options);
      refuseAborted(options);
      const matching = held.filter((stored) => !publicOnly || stored.isPublic);
      const from = (page - 1) * pageSize;
      return {
        results: matching.slice(from, from + pageSize).map(summaryOf),
        page,
        pageSize,
        pageCount: Math.ceil(matching.length / pageSize),
        total: matching.length,
      };
    });

  const get = (publicOnly: boolean) =>
    asked((documentId: string, options?: Options): BrandKitRecordResult => {
      readDocumentId(documentId);
      refuseAborted(options);
      const stored = find(documentId);
      if (publicOnly && !stored.isPublic) throw new BrandKitStoreError("not-found");
      return record(stored);
    });

  const store: BrandKitStore = Object.freeze({
    list: list(false),
    listPublic: list(true),
    get: get(false),
    getPublic: get(true),
    create: asked((kit: BrandKit, options?: Options): BrandKitRecordResult => {
      refuseAborted(options);
      const { checked, isPublic } = readKit(kit, undefined, options);
      if (held.length >= MAX_KITS) throw new BrandKitStoreError("forbidden");
      made += 1;
      const stored: StoredBrandKit = {
        documentId: `kit-${String(made)}`,
        isPublic: isPublic ?? false,
        kit: checked,
      };
      held = [...held, stored];
      notify();
      return record(stored);
    }),
    update: asked((documentId: string, kit: BrandKit, options?: Options): BrandKitRecordResult => {
      readDocumentId(documentId);
      refuseAborted(options);
      const before = find(documentId);
      const { checked, isPublic } = readKit(kit, documentId, options);
      const stored: StoredBrandKit = {
        documentId,
        isPublic: isPublic ?? before.isPublic,
        kit: checked,
      };
      held = held.map((each) => (each === before ? stored : each));
      notify();
      return record(stored);
    }),
    remove: asked((documentId: string, options?: Options): void => {
      readDocumentId(documentId);
      refuseAborted(options);
      const stored = find(documentId);
      held = held.filter((each) => each !== stored);
      notify();
    }),
  });

  return {
    store,
    kits: () => held,
    subscribe,
    reset: () => {
      start();
      notify();
    },
  };
}
