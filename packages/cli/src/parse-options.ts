export { option as takeOption } from "./parity-parse.js";

export function positional(args: string[]): string | undefined {
  return args[0]?.startsWith("--") ? undefined : args.shift();
}

export function leftover(args: readonly string[], command: string): void {
  if (args.length === 0) return;
  // Never echo an unexpected positional value or the value of --option=...
  const name = args[0]?.split("=")[0] ?? "";
  const extra = /^--[a-z][a-z-]{0,31}$/.test(name) ? name : "extra arguments";
  throw new Error(
    `${command} does not take ${extra}. Run opensesame-id ${command} --help.`,
  );
}
