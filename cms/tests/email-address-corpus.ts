// Values for the address checks no one wrote by hand: built from a seeded generator over the
// characters an address check gets wrong, so the checks held to each other answer alike beyond the
// vectors in fixtures/email-address-vectors.json.

const CORPUS_SIZE = 4000;
const SEED = 0x1d6e_e1;

// Each a whole code point or a run of them, so no value holds a lone surrogate.
const PIECES = [
  "a",
  "Z",
  "0",
  "9",
  "l",
  "x",
  "n",
  ".",
  ".",
  "@",
  "@",
  "-",
  "--",
  "_",
  "+",
  "'",
  "!",
  "~",
  '"',
  "[",
  "]",
  "(",
  ")",
  ",",
  ";",
  ":",
  "<",
  ">",
  "\\",
  " ",
  "\t",
  "\r\n",
  "\u0000",
  "\u007f",
  "\u00a0",
  "\u200b",
  "\u2028",
  "\ufeff",
  "\u00e9",
  "e\u0301",
  "\u00c4",
  "\u00df",
  "\u0130",
  "\u212a",
  "\uff45",
  "\uff58",
  "\ud835\udc1a",
  "\u0661",
  "\u00b2",
  "\u0430",
  "xn--",
  "com",
  "example",
  "example.com",
  "co.uk",
  "127.0.0.1",
  "l".repeat(63),
  "d".repeat(64),
] as const;

/** mulberry32: a small PRNG, so the corpus is the same on every run and every machine. */
const generator = (seed: number) => {
  let state = seed >>> 0;
  return (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
};

// Mostly what an address is made of, and a few look-alikes, for values shaped like an address.
const ADDRESS_PIECES = [
  "a",
  "Z",
  "0",
  "9",
  "x",
  "n",
  "l",
  "-",
  "_",
  "+",
  ".",
  "xn--",
  "example",
  "com",
  "\u00e9",
  "\uff45",
  "\u212a",
] as const;

// Pieces that make an accepted address in any order.
const PLAIN_PIECES = ["a", "x", "n", "l", "0", "9", "example", "com"] as const;

export const addressCorpus = (): string[] => {
  const random = generator(SEED);
  const pick = (pieces: readonly string[]) => (): string =>
    pieces[Math.floor(random() * pieces.length)] ?? "";
  const run = (pieces: readonly string[], least: number, most: number): string =>
    Array.from({ length: least + Math.floor(random() * (most - least + 1)) }, pick(pieces)).join(
      "",
    );
  // Free-form values, and values shaped like local@domain of either set of pieces, so the corpus
  // reaches accepted addresses as well as refused ones.
  return Array.from({ length: CORPUS_SIZE }, (_, index) => {
    if (index % 2 === 0) return run(PIECES, 0, 12);
    const pieces = [PLAIN_PIECES, ADDRESS_PIECES, PIECES][Math.floor(index / 2) % 3] ?? PIECES;
    return `${run(pieces, 1, 4)}@${run(pieces, 1, 3)}.${run(pieces, 1, 2)}`;
  });
};
