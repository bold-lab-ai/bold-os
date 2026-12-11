# Previews of pull requests

Each pull request from a branch of this repository gets a working copy of the site at
`https://bold-lab-ai.github.io/bold-os/pr-<number>/`. Its link is in a comment on the pull request.

| The pull request changes | Data | Rules | Functions |
|---|---|---|---|
| Pages only | The real data | The live site's | The live site's |
| `functions/`, Firestore rules or indexes (or it says `copy: yes`) | Its own copy, `pr-<number>`, from when it was opened | Its own | The ones it lists: its own. The rest: shared by every preview |

A copy takes about 11 minutes, the first time. It's all removed within an hour or so of merging or closing.

It's made from the pull request merged into main, when it's opened, pushed to or its description is edited. For one
opened before previews, add the label `preview`. It needs no conflicts with main.

## What to write in the description

The template's `preview` block (`.github/pull_request_template.md`). `functions:` must list every function the
pull request changes **and every function that uses code it changes**: only those are deployed, and a missing one
runs as it is on main.

## What a preview doesn't do

- Database triggers run only if listed (`functions` or `extra_triggers`): a trigger watches one database.
- Scheduled functions, HTTP endpoints (Slack, the MCP) and sign-up checks don't run.
- File storage has one set of rules and one place for files: rule changes have no effect, uploads are refused.
- Data migrations aren't run.

If the live site ever has a page or folder of its own called `pr-<number>`, that preview isn't put up.

## How it works

1. `preview-build.yml` builds the site and lists what the functions are. It runs the pull request's code, so it has
   no credentials.
2. `preview-publish.yml`, as it is on main, makes the copy, deploys the rules and functions
   (`scripts/preview/deploy.cjs`) and keeps the pages in the `previews` branch, which `pages.yml` puts up with the
   live site. It has the credentials, so it never runs the pull request's
   code. Keep it that way: no `npm ci`, build or `require` of anything in `theirs/` or `made/`.
3. `preview-close.yml`, every hour, removes those of closed pull requests.

In the functions, `functions/preview-db.js` picks the database: the default one on the live site, always; in a preview
its copy, or it refuses to start. `preview-runtime.js` loads the code once per copy, since the functions keep things in
memory. `preview-outbox.js` keeps what would have been sent in the copy's `outbox` (Slack's in `slackOutbox`).
In the pages, `src/assets/js/preview.js`, only in a preview's build.

Three accounts, none able to reach the live data while running a pull request's code: `preview-deployer` (the
workflow), `preview-build` (builds functions) and `preview-runtime` (runs them). `preview-deployer` can also set who may
call any function, the live site's included: Cloud Run can't limit that by name.

**Who to trust:** a preview's pages run with the sign-in of whoever opens them, as the live site's do, so they can do
what that person can. That's why only branches of this repository get one. Don't open one from someone you wouldn't let
push to main.

## The shared functions

Deployed by hand when main's functions change: `scripts/preview/base.sh --deploy` (without it, it only packs them).

## Changing the Firebase SDK's version

`preview.js` relies on the SDK's insides to open a copy. First, in an empty folder, `npm i firebase@<version>`, then
`node scripts/preview/check-sdk.cjs <folder>`.

## Turning it on

Off until the repository variable `PREVIEWS` is `on`. Before that, once:

1. `scripts/preview/setup.sh --do`: the three accounts, what each may do, and GitHub's sign-in, without a key. Only
   `preview-publish.yml` and `preview-close.yml`, as they are on main, can use it.
2. `scripts/preview/base.sh --deploy`.
