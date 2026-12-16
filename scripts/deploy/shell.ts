// The one place a command line for a shell is written. Every command the deploy sends over SSH is an
// array of arguments, and each is quoted here: a plain token as it is, so the gate on the server
// (remote/deploy-gate.sh), which reads plain tokens only, can check it; anything else in single
// quotes, which a POSIX shell reads with no expansion at all. A single quote inside is closed,
// escaped and reopened ('\''). Nothing else in the deploy builds a shell string.

/** Characters no POSIX shell treats specially, anywhere in a word. */
const PLAIN = /^[A-Za-z0-9_./=:@%+,-]+$/;

export function quoteArgument(argument: string): string {
  if (argument.includes("\0")) throw new Error("an argument cannot hold a NUL character");
  if (PLAIN.test(argument)) return argument;
  return `'${argument.replaceAll("'", "'\\''")}'`;
}

export function commandLine(args: readonly string[]): string {
  if (args.length === 0) throw new Error("a command cannot be empty");
  return args.map(quoteArgument).join(" ");
}
