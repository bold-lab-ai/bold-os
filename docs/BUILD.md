# Build this

A card on BOLD.OS's own board, built by an AI agent in the card's conversation. Anyone who can edit Projects and sees the project can press **Build this**, stop it, change its AI, and mark its pull request ready for review. From then on the agent reads and answers every message in the card's conversation, so anyone who can write in Conversations takes part (one that needs nothing of it, it answers with "—", which isn't posted). It's told who wrote each reply from their sign-in, not from the name on it. A person reviews and merges it: the agent never does.

It also starts from any page: select some text, **Ask Sofya to change it** (`change-request.js`), which adds the card and presses Build this.

## How it works

1. `buildSession` (`functions/build.js`) keeps the session (`projectWorkspaces/{pid}/work/{card}/build/session`, the turn it's working on in `messages/`, shown live under the conversation; read by whoever sees the project, written only by the server), and has GitHub start `.github/workflows/build.yml` (`repository_dispatch`, as the BOLD.OS GitHub App).
2. There, `scripts/build/runner.mjs` runs [OpenCode](https://opencode.ai) on a copy of the code, told what to do by the prompt Building a card (Agents › Prompts; `buildRunner` sends it). It asks `buildRunner` for the conversation's new replies (`conversations/cm-card-<project>-<card>`), and sends what the agent says and does. Each finished turn is a reply in the conversation (`source: 'build'`, with its steps), so its people are told once, when it has answered.
3. Each time the agent finishes with files changed, `buildRunner` commits them on `build/…` and opens, or updates, a draft pull request, whose preview follows (`docs/PREVIEWS.md`).
4. After 30 minutes without a message it goes to sleep. The next message starts it again (`onBuildTalk`), with the conversation so far and its pull request's code.

## What keeps it safe

- **The agent has no keys and can't write to GitHub.** It runs as a user of its own, in a machine thrown away after. It reaches the models through `buildModel`, which adds the key, and only `buildRunner` commits, never to `.github/` nor anything that looks like a key.
- **A run's token works for its own session only**: GitHub is given a one-time start code, swapped for it; another run of the same session ends it.
- **The conversation is internal, the result is public**: the pull request is, as the repository is, so the agent is told to name nobody, and email addresses are taken out of its description. The workflow's logs are public too: never print the conversation or the event in it. The agent has the internet, though, so the conversation shouldn't hold anything confidential.

## Settings

- The AIs: `MODELS` in `functions/build.js`, `scripts/build/runner.mjs` and `src/assets/js/build-session.js`. Sofya is the default. Keys: the secrets `BOLD_LLM_KEY` and `ANTHROPIC_API_KEY`. Claude is off until that key works: then take its `off` out of `functions/build.js` and `build-session.js`. GPT needs a `GPT_BOLD` secret and its model's name, in all three.
- `settings/build` (Firestore) changes the lab's daily limits: `startsADay` (10 cards), `runsADay` (60 starts and wakes), `paidTokensADay` (4,000,000).
- The repository variable `BUILD_RUNNER` runs it on a machine of ours instead of GitHub's. It needs `sudo`, and GitHub's default runner group doesn't take public repositories.

## To deploy

```
firebase deploy --only functions:buildSession,functions:buildRunner,functions:buildModel,functions:onBuildTalk,firestore:rules
```
