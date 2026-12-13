import type { BrandKit, BrandTheme, StoredBrandKit } from "@identgineer/brand";
import { generateBrandTheme } from "@identgineer/brand/edit";
import { createNotifier } from "../mock-common/notifier.ts";
import {
  EXAMPLE_DOCUMENT_ID,
  MAX_KITS,
  createDemoKitStore,
  type DemoKitStore,
} from "./demo-kit-store.ts";
import { EXAMPLE_KIT } from "./example-kit.ts";
import { themeProperties, type ThemeProperties } from "./theme-properties.ts";

/** What the page draws of a session, as plain data: the page's first paint is a new session's. */
export interface BrandDemoView {
  /** The kits held, oldest first. */
  readonly kits: readonly {
    readonly documentId: string;
    readonly id: string;
    readonly name: string;
  }[];
  /** The document id of the kit the logo, swatches, export and preview region show. */
  readonly shown: string;
  /**
   * Which kit the editor was started on (none, for a new kit) and how many times it has been
   * started: a new run is a new element, since the editor takes its kit when it is made.
   */
  readonly editor: { readonly run: number; readonly documentId: string | undefined };
  /** Whether the store holds as many kits as it may. */
  readonly full: boolean;
}

/** The kit the page shows, as saved, with its theme and the properties the preview region wears. */
export interface ShownKit {
  readonly documentId: string;
  readonly kit: BrandKit;
  readonly theme: BrandTheme;
  readonly properties: ThemeProperties;
}

export interface BrandSession {
  /** The store the editor saves to. */
  readonly demo: DemoKitStore;
  readonly view: () => BrandDemoView;
  /**
   * The kit as saved that is shown, or nothing if the store no longer holds it. When the theme of
   * the kit could not be read, it is the last one that could be, and `problem` says so.
   */
  readonly shown: () => ShownKit | undefined;
  /** What to tell the visitor when the shown kit's theme could not be read, and nothing otherwise. */
  readonly problem: () => string | undefined;
  /** The kit the editor was started with: none for a new kit. */
  readonly editorKit: () => BrandKit | undefined;
  /**
   * Edits a kit of the list, which is then the one shown. False, and nothing changes, when the editor
   * is on that kit already (a new editor would lose what was typed in it) or the store lacks it.
   */
  readonly choose: (documentId: string) => boolean;
  /** Starts the editor on an empty kit; false, and nothing changes, when the store is full. */
  readonly startNew: () => boolean;
  /** The editor saved this kit: it is the one shown, and the editor goes on updating it. */
  readonly saved: (documentId: string) => void;
  /** The example kit alone, in a new editor. */
  readonly restart: () => void;
  readonly subscribe: (listener: () => void) => () => void;
  readonly dispose: () => void;
}

/** How a theme is read into the properties the preview wears: the package's emitter, strictly, unless a test gives another. */
export interface SessionOptions {
  readonly readTheme?: (theme: BrandTheme) => ThemeProperties;
}

export const THEME_PROBLEM =
  "This kit's theme could not be shown here, so the preview and the saved kit still show the last theme that could be.";

interface EditorStart {
  readonly run: number;
  readonly documentId: string | undefined;
  readonly kit: BrandKit | undefined;
}

/**
 * What the brand demo's page holds: the in-memory store, the kit it shows and the kit its editor was
 * started on. The editor saves into the store and says so; the page then shows what the store
 * holds, so what it shows is always the kit as it was saved and validated, not as it was typed.
 */
export function createBrandSession(options: SessionOptions = {}): BrandSession {
  const readTheme = options.readTheme ?? themeProperties;
  const demo = createDemoKitStore();
  const { subscribe: listen, notify } = createNotifier();
  let disposed = false;
  const emit = (): void => {
    if (!disposed) notify();
  };
  let shownId = EXAMPLE_DOCUMENT_ID;
  let editor: EditorStart = { run: 0, documentId: EXAMPLE_DOCUMENT_ID, kit: EXAMPLE_KIT };
  let cached: { readonly stored: StoredBrandKit; readonly shown: ShownKit } | undefined;
  /** The stored kit whose theme was refused, so that it is read once and not at every drawing. */
  let refused: StoredBrandKit | undefined;
  const stopStore = demo.subscribe(emit);

  const held = (documentId: string): StoredBrandKit | undefined =>
    demo.kits().find((stored) => stored.documentId === documentId);

  return {
    demo,
    view: () => ({
      kits: demo.kits().map(({ documentId, kit }) => ({ documentId, id: kit.id, name: kit.name })),
      shown: shownId,
      editor: { run: editor.run, documentId: editor.documentId },
      full: demo.kits().length >= MAX_KITS,
    }),
    shown: () => {
      const stored = held(shownId);
      if (stored === undefined) return undefined;
      if (cached?.stored !== stored && refused !== stored) {
        try {
          const theme = generateBrandTheme(stored.kit);
          cached = {
            stored,
            shown: {
              documentId: stored.documentId,
              kit: stored.kit,
              theme,
              properties: readTheme(theme),
            },
          };
          refused = undefined;
        } catch {
          refused = stored;
        }
      }
      return cached?.shown;
    },
    problem: () => (refused === undefined || refused !== held(shownId) ? undefined : THEME_PROBLEM),
    editorKit: () => editor.kit,
    choose: (documentId) => {
      const stored = held(documentId);
      if (stored === undefined || editor.documentId === documentId) return false;
      shownId = documentId;
      editor = { run: editor.run + 1, documentId, kit: stored.kit };
      emit();
      return true;
    },
    startNew: () => {
      if (demo.kits().length >= MAX_KITS) return false;
      editor = { run: editor.run + 1, documentId: undefined, kit: undefined };
      emit();
      return true;
    },
    saved: (documentId) => {
      shownId = documentId;
      editor = { ...editor, documentId };
      emit();
    },
    restart: () => {
      shownId = EXAMPLE_DOCUMENT_ID;
      editor = { run: editor.run + 1, documentId: EXAMPLE_DOCUMENT_ID, kit: EXAMPLE_KIT };
      // The store's reset is the notice: what the page draws is read after it.
      demo.reset();
    },
    subscribe: listen,
    dispose: () => {
      disposed = true;
      stopStore();
    },
  };
}
