/** A reason a tarball must not be published, worded so that it says which file or field to fix. */
export interface Problem {
  readonly rule: string;
  readonly message: string;
}

export interface PackedFile {
  /** Relative to the package root, with forward slashes, as it is inside the tarball. */
  readonly path: string;
  readonly bytes: number;
}
