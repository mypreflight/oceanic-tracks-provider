# oceanic-tracks-provider

The oceanic tracks function: today's Pacific tracks (PACOTS) from the FAA NOTAM Management Service and North Atlantic tracks (NAT) from the FAA's public NAT feed, with every fix placed on the map, and the NOTAMs at our airports, for the MyPreflight API.

Last reviewed: 2026-12-23

This repo is part of MyPreflight. The knowledge base lives in the product repo, [mypreflight/product](https://github.com/mypreflight/product). It is the primary source of truth for product decisions. Read it by URL before working here:

- Start: https://raw.githubusercontent.com/mypreflight/product/main/CLAUDE.md
- Data sources: https://raw.githubusercontent.com/mypreflight/product/main/product/data-sources.md

If this file or the code contradicts the knowledge base, the knowledge base takes precedence. Flag the conflict; don't silently change either side.

## Repo-specific notes

Keep this short. Anything shared between repos belongs in the knowledge base.

- Run locally: `cp .env.dist .env`, then `docker compose up -d --build`. Compose also starts `upstream-mock`, which stands in for the FAA NOTAM service, the FAA NAT feed and the FAA fix directory, so nothing touches the FAA. An `.env` copied before the NAT feed existed lacks `NAT_FEED_HOST` and reaches the real FAA feed; add the line from `.env.dist`.
- Test: `docker compose exec app npm run lint`, `npm run typecheck`, `npm test` and `npm run test:functional`.
- Layers, under `src`: `domain` holds the track model, coordinates, the Pacific and North Atlantic message parsers and fix placement, and does no I/O. `application` holds the list-current-tracks use case and its 5-minute cache, the three NOTAM use cases, the PACOTS issuers, the North Atlantic message assembly, the ports `TrackMessageSource`, `NotamSource`, `NatMessageSource` and `FixDirectory`, and errors that carry no HTTP status. `infra` holds the NMS, NAT feed and fix directory clients that implement the ports, and the HTTP handler that maps each error to its status and code. `shared` holds the logger, and `lambda.ts` wires everything together and answers the Function URL. Dependencies point inwards only; `architecture.spec.ts` fails when `domain` imports anything outside itself, `application` imports `infra`, or any layer imports `lambda.ts`.
- Versions: title every PR as a [Conventional Commit](https://www.conventionalcommits.org/en/v1.0.0/) (`feat: …`, `fix(scope): …`, `feat!: …`) and never edit `version` in `package.json`. The `version` check sets it on the PR from `main` and the title: `feat` raises the minor version, a `!` before the colon the major version, and every other type (`build`, `chore`, `ci`, `docs`, `fix`, `perf`, `refactor`, `revert`, `style`, `test`) the patch version. Any other title fails the check. It commits to the PR branch, and after each merge to `main` the `update-pull-requests` workflow merges `main` into every open PR, so pull before you push. PRs are squashed under their title.
- Deploy: merging to `main` tags the version and applies the OpenTofu stack in `infra/`, which uploads the bundle `./zip.sh` builds to AWS Lambda. Details: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).
- The API vendors `openapi.json` and mirrors it in hand-written types. Change the contract here and in the API together.
- The FAA key belongs to MyPreflight. It comes from the `NMS_CLIENT_ID` and `NMS_CLIENT_SECRET` secrets of this repository's `production` environment, which the deploy writes to SSM as write-only values and the function reads from its environment. Never commit it, log it or put it in a fixture. The FAA's onboarding documents are marked internal, so they stay out of this repo too.
- The FAA allows one data pull every 3 minutes in production. The function makes two NOTAM requests per refresh, 1.1 seconds apart, and caches the result for 5 minutes. The NOTAM routes make one pull each and cache nothing, so the API paces them. Don't shorten that cache or add requests without checking the limit.
- NOTAMs come three ways, and the API needs all three. `/notams` reads one airport in one request, because the FAA refuses a list of locations. `/notams/all` streams the full download of one class (17 to 28 MB of gzipped AIXM, about 180 MB unpacked) and keeps only the airports asked for, so it never holds the file; a download that ends early is an error, never a shorter answer. `/notams/changes` reads every class changed since a time.
- `src/domain/read-notams.ts` holds the rules for all three. A NOTAM ends when the FAA stamps it with `cancelationDate` or when a later NOTAMC or NOTAMR names it, because about a fifth are only named. A cancellation is never served: its text still says what was closed, and its end is days ahead. US military (`MIL`) NOTAMs are left out.
- The download writes numbers its own way: `A` and `428` for `A0428/26`, and `491` for `07/491`. Only the message holds a US NOTAM's full number, and without it two NOTAMs of one airport share a number. A snow report arrives as `SWEF1428/26`, `SWEF1428` and `1428`, and is served as the first.
- North Atlantic tracks come from `nms.aim.faa.gov/datanat/nat.json`, the undocumented JSON behind the FAA NMS NAT page. It needs no key and is read once per refresh beside the NOTAM requests. The North Atlantic message comes in parts that are joined by their number; a track's direction is the one its levels are published for, else Gander east and Shanwick west, and the message's remarks go on every track. A failing NAT feed never fails the request: the Pacific tracks are served alone and that answer is not cached. The NAT feed is not in the NMS-API.
- Fix positions come from three FAA layers, queried together: current designated points, current navaids, and the 2016 designated point archive. The current layers only cover US airspace, so Japanese fixes and most North Atlantic entry and exit fixes come from the archive, which writes some seconds as `60.000`; read them as the next minute. Newer North Atlantic fixes the archive predates stay unplaced. When a name exists in more than one place, the one nearest its neighbours on the track wins.

When your change alters product behaviour, also open a PR to the knowledge base updating the matching file.
