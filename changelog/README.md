# Changelog updates

Bipe follows the house changelog standard:
[standards/changelog.md](https://github.com/michellzappa/factory/blob/main/standards/changelog.md)
in michellzappa/factory. Read it for the file format, the words and the gates.
The tool is `vendor/factory/changelog.mjs` (synced from the factory repo; never
edit it here). The rules for this repo are in `changelog/config.json`. This
file holds only what is different in Bipe.

## Bipe facts

- Platforms: `ios`, `android`, `mac`. `web/` and `windows/` are spikes and
  stay out of the changelog.
- Refs: `bipe#1582` for an issue in bipe-chat/bipe, `bipe-app#360` for a PR
  here, `adr-0227` for an ADR.
- The update files are in English. The page is public: no internal paths, no
  people's names.
- Leave `build` out. The build is the one CI makes of the commit that adds
  the file (`tools/version.mjs`: version.json build plus the commit count).
  The changelog groups the builds by version: a version is released when
  `release.yml` tags `releases/<version>` (ADR 0227). The builds after the
  last release show under the next version, "not released yet". No file
  carries `version` (`"version": "none"` in the config).
- Coverage counts code a tester sees: `ios/`, `android/` and `macos/` source,
  strings and images. Tests, generated code and build files do not count
  (`appPaths`, `ignorePaths`). Generated and tooling PR titles need no update
  (`skipTitle`).

## Where it shows

- The site: `bipe.chat/versoes/` (`/en/versions/`). bipe-web runs
  `node tools/changelog.mjs --json --ref origin/main` at build time.
- The apps: Configurações › Ajuda › Histórico de versões on iOS and Android
  reads the JSON that bipe-web publishes (`versionsData` in bipe-shared
  `registries/settings.json`). Each app shows the changes for its platform.
  The Mac app is a feasibility spike that does not ship (ADR 0288), so it has
  no Version history row yet.
- The stores: `release.yml` writes the release notes into its job summary
  from `node tools/changelog.mjs --notes <version> --plain`, and fails when
  the release has no update.

## Commands

```sh
node tools/changelog.mjs                          # the changelog, newest build first
node tools/changelog.mjs --since 330              # the builds after 330, for tester notes
node tools/changelog.mjs --check                  # the house check plus the build rule (CI)
node tools/changelog.mjs --json --ref origin/main # what bipe-web renders
node tools/changelog.mjs --notes 1.0.1 --plain    # store notes of one version ("next": not released yet)
node tools/changelog.mjs --backfill <range>       # draft files from commits, then edit them
node vendor/factory/changelog.mjs --require origin/main  # coverage gate (CI)
node vendor/factory/changelog.mjs --behind        # app commits after the newest update
```

## Backfill

The 223 updates up to build 344 (2 November 2026) were drafted from the PR
titles by `--backfill` and carry `build` and `commit`. A change belongs to the
first build at or after its commit: before `tools/version.mjs` that is the
next `builds/next/<number>` tag.
