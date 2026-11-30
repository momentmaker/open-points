export function numberFlag(argv: string[], name: string, fallback: number): number {
  const inline = argv.find((arg) => arg.startsWith(`--${name}=`));
  if (inline) return Number(inline.slice(name.length + 3));
  const index = argv.indexOf(`--${name}`);
  return index >= 0 ? Number(argv[index + 1]) : fallback;
}

export function choiceFlag<T extends string>(argv: string[], name: string, choices: readonly T[], fallback: T): T {
  const inline = argv.find((arg) => arg.startsWith(`--${name}=`));
  const index = argv.indexOf(`--${name}`);
  const value = inline ? inline.slice(name.length + 3) : index >= 0 ? argv[index + 1] : fallback;
  if (!choices.includes(value as T)) throw new Error(`--${name} must be one of ${choices.join(", ")}`);
  return value as T;
}
