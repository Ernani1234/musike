# Contributing to Musike

Thanks for helping. Bug reports, ideas, translations and code are all welcome. This page explains how to get the project
running and what makes a pull request easy to accept.

- [Reporting a bug or suggesting an idea](#reporting-a-bug-or-suggesting-an-idea)
- [Setting up](#setting-up)
- [Pull requests](#pull-requests)
- [Adding a language](#adding-a-language)
- [Where things are](#where-things-are)

## Reporting a bug or suggesting an idea

Open an [issue](https://github.com/Ernani1234/musike/issues/new/choose) and pick a template. For a bug, say which app
you use (Windows, macOS, Linux, Android, iPhone, Docker or the browser), the version you installed (the release
name, such as 1.6.0) and the steps that make it happen. A link to the song or video that fails helps a lot.

Search the existing issues first: if yours is already there, add a 👍 or a comment instead of opening a new one.

## Setting up

You need [Node.js 22](https://nodejs.org) and [pnpm](https://pnpm.io) 10 (`corepack enable` installs the right
version), plus [yt-dlp](https://github.com/yt-dlp/yt-dlp) on the PATH for playback.

```bash
pnpm install
pnpm dev        # server on 4180 + the web app with hot reload on 5173
pnpm desktop    # the Electron app
pnpm typecheck  # checks types in every package
pnpm build      # builds the web app
```

The Android and iOS apps are built from `mobile/` (see its scripts in `mobile/package.json`); you only need Android
Studio or Xcode if your change touches them.

## Pull requests

Every pull request is checked automatically (types, the web build, the Android/iOS web build, and the server and
desktop bundles). A pull request is merged when the check is green and the change is reviewed.

To make yours quick to review:

- **One change per pull request.** A bug fix and a new feature are two pull requests. Small ones are reviewed sooner.
- **Open an issue first for a big change** (a new screen, a new dependency, a change in how something works), so we
  agree on the approach before you spend time on it.
- **Don't reformat or rename code you aren't changing.** Unrelated changes hide the real one and cause conflicts with
  other pull requests.
- **Run `pnpm typecheck` and `pnpm build` before pushing.** The check runs the same commands.
- **Every text the user sees goes through the translations** (`t.something` in the web app, `msg("key")` on the
  server), in English and in every language that has the file. If you can't translate it, put the English text in the
  other languages and say so in the pull request.
- **Say how you tested it** in the description: which app, and what you did. A screenshot or a short video helps for
  anything visible.
- **Follow the design** in [docs/design-system.md](docs/design-system.md) for anything visible.
- **Don't bump the version or edit the changelog**: that's done when a release is made.

By opening a pull request you agree that your contribution is released under the project's
[license](LICENSE).

## Adding a language

A language is **one file**. The app finds it on its own and adds it to **Settings → Language**.

1. Copy `web/src/i18n/pt.ts` to a new file named after the language, for example `web/src/i18n/it.ts`.
2. At the top, set the language's code and its name written in that language:

   ```ts
   export const language: Language = { id: "it", name: "Italiano" };
   ```

   The code is a [BCP 47](https://en.wikipedia.org/wiki/IETF_language_tag) tag: the language alone (`it`, `de`,
   `fr`), or with the country when it matters (`pt-BR`, `es-MX`). YouTube receives the language part, so search
   results and titles come in that language too.
3. Rename the object (`export const it: Messages = {`, and `export default it;` at the end) and set
   `locale: "it"`, which formats dates and numbers.
4. Translate every text. Keep the `${...}` parts as they are: they're the values filled in, such as a song title or a
   count. Some texts are small functions, for plurals:

   ```ts
   songs: (n) => count(n, "brano", "brani"),
   ```

5. Run `pnpm typecheck`. It fails if a text is missing or has the wrong shape, and says which one.
6. Run `pnpm dev`, pick the language in **Settings**, and look through the app.

That's all a pull request needs. Your file is the only one it touches, so it doesn't conflict with other translations.

**Optional extras**, in the same pull request or a later one (English is shown until they exist):

| What | Where |
|---|---|
| Server messages (errors such as "Album not found") | `server/src/i18n.ts`: add an object like `pt` and list it in `CATALOG` |
| The desktop app's first-launch screen | `TEXTS` in `desktop/src/splash.html` |
| The Android notification buttons | a `values-<code>` folder next to `mobile/android/app/src/main/res/values-pt` |
| The Windows installer's language | `installerLanguages` in `desktop/package.json` |

**Improving a translation** is welcome too: edit the language's file and open a pull request.

## Where things are

The [Project structure](README.md#project-structure) section of the README describes every folder. In short:

- `server/`: the Fastify server (search, streams, library, lyrics). The Android app runs the same code.
- `web/`: the React app, used by every platform.
- `desktop/`: the Electron shell and the installers.
- `mobile/`: the Android and iOS apps (Capacitor).
