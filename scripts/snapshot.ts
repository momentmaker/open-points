import { join } from "node:path";
import { DiskCache } from "../pipelines/fetch/cache.js";
import { DiskHostClock, PoliteFetcher } from "../pipelines/fetch/http.js";
import { htmlToText, looksBlank } from "../pipelines/text/text.js";
import { listSnapshots, listUrls, quarterlySample, snapshotDate, snapshotUrl } from "../pipelines/wayback/wayback.js";

const [command, pageUrl, timestamp] = process.argv.slice(2);
const cacheDir = join(import.meta.dirname, "..", ".cache");
const fetcher = new PoliteFetcher({
  cache: new DiskCache(join(cacheDir, "fetch")),
  hostClock: new DiskHostClock(join(cacheDir, "hosts")),
});

if (command === "list" && pageUrl) {
  for (const s of quarterlySample(await listSnapshots(fetcher, pageUrl))) console.log(`${s.timestamp}  ${snapshotDate(s)}`);
} else if (command === "urls" && pageUrl) {
  for (const u of await listUrls(fetcher, pageUrl)) console.log(`${snapshotDate({ timestamp: u.firstTimestamp })}  ${u.original}`);
} else if (command === "text" && pageUrl && timestamp) {
  const response = await fetcher.get(snapshotUrl({ timestamp, original: pageUrl }));
  if (response.status !== 200) {
    console.error(`Snapshot fetch failed with status ${response.status}`);
    process.exit(1);
  }
  const text = htmlToText(response.body);
  console.log(text);
  if (looksBlank(text)) console.error("\nThis snapshot looks blank (the page is probably rendered by JavaScript).");
} else {
  console.error(
    "Usage:\n  npm run snapshot -- list <page-url>\n  npm run snapshot -- urls <url-prefix>\n  npm run snapshot -- text <page-url> <timestamp>",
  );
  process.exit(1);
}
