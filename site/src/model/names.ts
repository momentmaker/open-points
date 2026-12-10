export function displayName(issuerName: string, name: string): string {
  return name === issuerName || name.startsWith(`${issuerName} `) ? name : `${issuerName} ${name}`;
}
