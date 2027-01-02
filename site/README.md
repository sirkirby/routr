# routr.build

Build from the repository root with the Bun version in `.bun-version` and release tags available.

```sh
bun --no-env-file site/build.ts
python3 -m http.server 4187 --bind 127.0.0.1 --directory dist/site
```

Open [the local site](http://127.0.0.1:4187/). Rebuild after edits. Only `dist/site` goes to Pages.

## Content

- Edit the homepage in `index.html` and the shared header, footer and metadata in `layout.html`. The circuit, sample accounts, conversations and Herdr replay are illustrations. They run in the browser and never contact a harness or account. The install commands are real.
- The install section links to the same stable release as the docs. The build snapshots the [project API](https://api.chriskirby.net/v1/projects/routr) release download total and source date. The homepage checks once near the installer, without credentials or a referrer. Older readings and errors leave the snapshot alone. If neither request returns a valid count, only the release link appears. Counts include updates and repeat downloads.
- Edit task guides under `guides/`. Use relative Markdown links to other guides or repository docs. Register a guide in the page list in `build.ts`. Keep features still in development in the preview set and label the corresponding demos. Recheck examples and remove preview labels when the relevant behavior ships.
- Reference pages and the changelog come from the published stable tag. Only versions in that changelog appear. For those versions the site reads the reviewed `docs/releases/<tag>.md` files from the checkout so corrections and post-release checks can publish without another binary release. Keep the corresponding GitHub release body in sync. The build generates static pages, a sitemap and a search index. Search loads the index on demand. The local default uses the newest stable tag merged into the checkout. Set `ROUTR_SITE_RELEASE` to build against a specific stable tag.
- Pull requests build without publishing. Merging site changes to main publishes them immediately. After the Release workflow succeeds, Pages rebuilds from main against GitHub’s latest published stable release. A failed release, draft or prerelease cannot advance the reference version.
- The build also writes the list of published releases to `releases.json`, which a routr newer than 1.0.2 reads to find its update, when `ROUTR_SITE_RELEASES` names a file of GitHub's release list, one release a line, as the workflow makes it. A release is on the list once it is published with its checksum file and every binary. The build stops when the highest stable release on the list is not the latest stable release. Without the variable, as in a local build, no list is written. The site is rebuilt every day and after each release, and each publishing run waits until routr.build serves the list it built.

Check both themes and System, a narrow viewport, reduced motion, the routing controls, both directions of a worker exchange, replay, copy buttons, search, Markdown source and a direct link to a guide heading.
