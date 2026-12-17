/**
 * The words of idg-brand-export. Override any of them through `labels`; the placeholders in braces
 * are filled in where a default has them.
 */
export interface BrandExportLabels {
  /** The accessible name of the whole, when `label` is not set. */
  readonly name: string;
  /** What each artefact is called inside a sentence or a button: lower case in English. */
  readonly cssName: string;
  readonly tokensName: string;
  readonly snippetName: string;
  readonly guideName: string;
  readonly cssHeading: string;
  readonly tokensHeading: string;
  readonly snippetHeading: string;
  readonly guideHeading: string;
  /** What the stylesheet is for, with the `{file}` it downloads as. */
  readonly cssHint: string;
  readonly tokensHint: string;
  readonly snippetHint: string;
  /** What the brand guide is, with the `{file}` it downloads as. */
  readonly guideHint: string;
  /** The buttons, with the artefact's `{artefact}` name. */
  readonly copy: string;
  readonly download: string;
  /** The messages that follow an action, with the `{artefact}` and for a download its `{file}`. */
  readonly copied: string;
  readonly copyFailed: string;
  readonly downloaded: string;
  readonly downloadFailed: string;
  /** Said when the code that writes the brand guide, fetched when it is asked for, did not arrive. */
  readonly guideNotLoaded: string;
  readonly emitFailed: string;
  /** Shown instead of `emitFailed` for a theme that holds no kit. */
  readonly emitNoKit: string;
  readonly empty: string;
}

export const BRAND_EXPORT_LABELS: BrandExportLabels = {
  name: "Brand theme files",
  cssName: "stylesheet",
  tokensName: "design tokens",
  snippetName: "snippet",
  guideName: "brand guide",
  cssHeading: "Stylesheet",
  tokensHeading: "Design tokens",
  snippetHeading: "Use it",
  guideHeading: "Brand guide",
  cssHint: "The theme as CSS. Save it as {file} and load it after the tokens stylesheet.",
  tokensHint: "The theme as a design token source. Save it as {file}.",
  snippetHint: "Add these lines to your page, with the paths changed to where you put the files.",
  guideHint:
    "The brand guide as one web page to keep, print or send, which runs no script and loads nothing. It downloads as {file}.",
  copy: "Copy {artefact}",
  download: "Download {artefact}",
  copied: "The {artefact} was copied.",
  copyFailed: "The {artefact} could not be copied. The text is selected: copy it yourself.",
  downloaded: "The {artefact} was downloaded as {file}.",
  downloadFailed: "The {artefact} could not be downloaded.",
  guideNotLoaded: "The brand guide could not be prepared. Reload the page to try again.",
  emitFailed: "The theme could not be turned into files: it no longer matches its brand kit.",
  emitNoKit: "The theme could not be turned into files: it has no brand kit.",
  empty: "There is nothing to export yet.",
};
