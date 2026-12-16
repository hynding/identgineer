import type {
  BrandGuideFileLabels,
  BrandGuidelinesLabels,
  BrandSwatchesLabels,
} from "@identgineer/brand/guide-model";
import type { Artefact } from "./brand-export-files";

/**
 * A theme from `generateBrandTheme`, as far as the export reads it: the id the theme is selected
 * by, the kit it was generated from, and the document and radii the emitters check against that kit.
 * Declared here, not imported, so the component's types drag nothing of the brand package in; a
 * `BrandTheme` of that package fits it.
 */
export interface BrandExportTheme {
  readonly id: string;
  readonly kit: object;
  readonly document: object;
  readonly radius: object;
}

/** The detail of `idgCopy` and `idgDownload`: which artefact it was. */
export interface BrandExportDetail {
  readonly artefact: Artefact;
}

/**
 * What the brand guide file is written in, as `emitBrandGuide` of `@identgineer/brand/guide`
 * takes it: its language (a language tag, `en` by default) and any of its words in place of the
 * defaults, the guide's own, its colour tables' and the file's.
 */
export interface BrandExportGuideOptions {
  readonly lang?: string;
  readonly labels?: Partial<BrandGuidelinesLabels>;
  readonly swatchLabels?: Partial<BrandSwatchesLabels>;
  readonly fileLabels?: Partial<BrandGuideFileLabels>;
}
