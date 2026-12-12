/**
 * The text cut after each of `marks` (a string of the characters to cut after), so a line may end
 * at a mark and a word is broken inside itself only when it cannot stand alone. The pieces joined
 * are the text; a run of marks is pieces of one mark each.
 */
export function splitAfter(text: string, marks: string): string[] {
  const pieces: string[] = [];
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (marks.includes(text.charAt(index))) {
      pieces.push(text.slice(start, index + 1));
      start = index + 1;
    }
  }
  if (start < text.length) pieces.push(text.slice(start));
  return pieces;
}

/** The time as the browser writes it, with the narrow no-break space before AM or PM made a plain space, which a line may end at. */
export function timeOf(milliseconds: number): string {
  return new Date(milliseconds)
    .toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .replace(/[\u202f\u00a0]/g, " ");
}
