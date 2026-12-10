# The op.iexj.com site

The site is a static Astro project in `site/`. It reads the award data in `data/` at build time and writes plain HTML to `site/dist/`. Nothing runs on a server.

A GitHub Actions workflow, `.github/workflows/site.yml`, builds and deploys it to GitHub Pages at `https://op.iexj.com/` on every push to `main`, so a data change redeploys the site. You can also run it by hand from the Actions tab (`workflow_dispatch`).

## Commands

Run these from the repo root.

- `npm ci --prefix site` installs the site's dependencies.
- `npm run site:dev` starts the site locally.
- `npm run site:build` builds it into `site/dist/` (it makes the favicons first).
- `npm run site:check` runs the Astro type check and the checks on the built pages. Build first.

## Build settings

The build reads these environment variables. All are optional.

- `OP_TODAY`: the date the site treats as today, as `YYYY-MM-DD`. Without it, the build uses the current date.
- `OP_COMMIT`: the short commit hash shown on the site.
- `OP_DATA_DATE`: the date of the last commit that touched `data/`.
- `OP_STATUS_DIR`: a folder holding `last-verified.json`, the watcher's freshness record. If the file is missing, the build prints a warning and leaves the freshness marks off.

The workflow sets `OP_COMMIT` and `OP_DATA_DATE` from git. It fetches `last-verified.json` from the `status` branch into a temporary folder and points `OP_STATUS_DIR` at it. If that fetch fails, the build still runs without freshness marks.

## One-time setup (owner)

1. In the repo, go to Settings, Pages, and set Source to "GitHub Actions".
2. In the DNS for iexj.com, add a record: `CNAME op` pointing to `momentmaker.github.io`. If the iexj.com zone is on Cloudflare, set the record to DNS only (grey cloud, proxy off). GitHub needs to reach the name directly to issue the HTTPS certificate.
3. In Settings, Pages, set Custom domain to `op.iexj.com`. Wait for the DNS check to pass, then tick "Enforce HTTPS".
4. Optional but recommended: verify iexj.com for the `momentmaker` account (account Settings, Pages, Verified domains). This stops any other repo or account from claiming the domain.

Then push to `main` (or run the `site` workflow by hand) and check that:

- the `site` workflow run succeeded;
- `https://op.iexj.com/` shows the home board over HTTPS;
- `/favicon.ico`, `/robots.txt` and `/sitemap.xml` respond;
- a card page's source has the canonical link, the description and the JSON-LD;
- Google's Rich Results Test reads the card page's JSON-LD without errors.
