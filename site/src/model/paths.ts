const DATA_URL = "https://github.com/momentmaker/open-points/blob/main/data/";

export function cardPath(id: string): string {
  const [, , issuer, slug] = id.split("/");
  return `/cards/${issuer}/${slug}/`;
}

export function dataUrl(id: string): string {
  return `${DATA_URL}${id}.json`;
}
