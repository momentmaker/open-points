export const REQUIRED: readonly string[] = [
  "dist/src/package/node.js",
  "dist/src/package/node.d.ts",
  "dist/src/package/core.js",
  "dist/src/package/core.d.ts",
  "dist/src/package/cli.js",
  "build/dataset.json",
  "build/index.json",
  "feeds/changes.json",
  "redirects.json",
  "LICENSE",
  "LICENSE-DATA",
  "CHANGELOG.md",
  "package.json",
];

export const MAX_UNPACKED_BYTES = 30 * 1024 * 1024;

const FORBIDDEN_FOLDERS = ["scripts", "pipelines", "site", "eval", "watch", ".github", "src"];
const SHIPPED_FEEDS = new Set(["feeds/changes.json"]);

export interface PackedFile {
  path: string;
  size: number;
}

function forbidden(path: string): boolean {
  const segments = path.split("/");
  if (segments.some((s) => s.startsWith(".env"))) return true;
  if (segments[0] === "feeds") return !SHIPPED_FEEDS.has(path);
  return FORBIDDEN_FOLDERS.includes(segments[0]);
}

function largestFolders(files: PackedFile[]): string {
  const totals = new Map<string, number>();
  for (const { path, size } of files) {
    const top = path.includes("/") ? path.split("/")[0] : "(root files)";
    totals.set(top, (totals.get(top) ?? 0) + size);
  }
  return [...totals.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([folder, bytes]) => `${folder} ${(bytes / 1024 / 1024).toFixed(1)} MB`)
    .join(", ");
}

export function packageProblems(files: PackedFile[]): string[] {
  const problems: string[] = [];
  const paths = new Set(files.map((f) => f.path));
  for (const required of REQUIRED) {
    if (!paths.has(required)) problems.push(`missing required file: ${required}`);
  }
  for (const folder of ["data", "schema"]) {
    if (!files.some((f) => f.path.startsWith(`${folder}/`))) problems.push(`no files under ${folder}/`);
  }
  for (const { path } of files) {
    if (forbidden(path)) problems.push(`forbidden file in the package: ${path}`);
  }
  const total = files.reduce((sum, f) => sum + f.size, 0);
  if (total > MAX_UNPACKED_BYTES) {
    problems.push(
      `unpacked size ${(total / 1024 / 1024).toFixed(1)} MB is over the ${MAX_UNPACKED_BYTES / 1024 / 1024} MB cap; largest folders: ${largestFolders(files)}`,
    );
  }
  return problems;
}
