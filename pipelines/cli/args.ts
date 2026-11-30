export function numberFlag(argv: string[], name: string, fallback: number): number {
  const inline = argv.find((arg) => arg.startsWith(`--${name}=`));
  if (inline) return Number(inline.slice(name.length + 3));
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? Number(argv[index + 1]) : fallback;
}
