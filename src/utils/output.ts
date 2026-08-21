import chalk from "chalk";
import { createWriteStream } from "node:fs";

export type OutputMode = "pretty" | "json" | "plain";

export function isJsonMode(jsonFlag?: boolean): boolean {
  return Boolean(jsonFlag) || process.env.CREED_OUTPUT === "json";
}

export function printJson(data: unknown) {
  process.stdout.write(JSON.stringify(data, null, 2) + "\n");
}

export function printPretty(lines: string[]) {
  for (const line of lines) process.stdout.write(line + "\n");
}

export function error(msg: string) {
  process.stderr.write(chalk.red(msg) + "\n");
}

export function success(msg: string) {
  process.stdout.write(chalk.green(msg) + "\n");
}

export function warn(msg: string) {
  process.stderr.write(chalk.yellow(msg) + "\n");
}

export function dim(msg: string) {
  return chalk.dim(msg);
}

export function bold(msg: string) {
  return chalk.bold(msg);
}

export function heading(text: string) {
  return chalk.bold.cyan(text);
}

export function code(text: string) {
  return chalk.cyan(text);
}

export function truncate(text: string, max = 80): string {
  if (text.length <= max) return text;
  return text.slice(0, max - 1) + "…";
}

export function table(
  headers: string[],
  rows: string[][],
  opts?: { json?: boolean }
) {
  if (opts?.json) {
    printJson(
      rows.map((row) =>
        Object.fromEntries(headers.map((h, i) => [h, row[i] ?? ""]))
      )
    );
    return;
  }
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => (r[i] ?? "").length))
  );
  const pad = (s: string, w: number) => s + " ".repeat(Math.max(0, w - s.length));
  const line = (cells: string[]) =>
    cells.map((c, i) => pad(c, widths[i])).join("  ");
  printPretty([
    chalk.bold(line(headers)),
    chalk.dim(line(headers.map((_, i) => "-".repeat(widths[i])))),
    ...rows.map((r) => line(r)),
  ]);
}

export function fatal(message: string, code = 1): never {
  error(message);
  process.exit(code);
}
