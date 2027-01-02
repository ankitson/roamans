# Roamans

Plugins for [Pi Roam](https://pi.dev), one folder each:

| Plugin | What it does |
| --- | --- |
| [`doom-roam`](doom-roam/README.md) | Doom, Doom II and Doom 3: BFG Edition beside a chat, in modern engines, from your own copies. Freedoom comes along. Thanks to [UZDoom](https://github.com/UZDoom/UZDoom) ([uzdoom-wasm](https://github.com/abootnet/uzdoom-wasm)), [D3BFG.js](https://github.com/Hiten-dev-ai/D3BFG.js) and [Freedoom](https://github.com/freedoom/freedoom). |
| [`orbit`](orbit/README.md) | Your sessions as a live solar system. |
| [`t3-watch`](t3-watch/README.md) | Wakes a session when a T3 Code thread it started finishes or needs input. |
| [`early-compaction`](early-compaction/README.md) | Compacts every conversation at 200K tokens or the limit you set, however large its model's window, or has the agent hand off to a fresh context there. |
| [`tasks`](tasks/README.md) | A Kanban board whose tasks start in a new session or one you choose, with tools for agents. A fork of [Tasks by Edikabe](https://github.com/edikabe/pi-roam-tasks). |
| [`familiar`](familiar/README.md) | A companion agent's own app beside a chat, and a wake-up for the session that relays it. |
| [`t3-thread-import`](t3-thread-import/README.md) | Imports conversations from T3 Code as sessions with their full history. |
| [`model-slugs`](model-slugs/README.md) | Shows each model's slug in the model picker, and takes one that isn't listed, such as `openai/gpt-oss-20b:nitro`. |
| [`web-search`](web-search/README.md) | `WebSearch` and `WebFetch` for every agent, through your own SearXNG with Exa as its backup. Page reading adapted from [pi-roam-web](https://github.com/codecorsair/pi-roam-web). |
| [`slash-menu`](slash-menu/README.md) | Lists available skills and the session's live tools in the composer's `/` menu alongside `/compact` and prompt templates. |
| [`side-chat`](side-chat/README.md) | Fork a chat into a side tab (`Mod+Shift+S`, ⌘K, or composer fork button) with no turn spent on main and no report sent back. |

## Install

```sh
pi-roam plugin install git:github.com/ankitson/roamans
```

They come together; turn off the ones you don't want on Pi's Plugins page, or with `pi-roam plugin off <name>`.

## Work on them

`npm install --ignore-scripts`, then `npm run check` and `npm test`. A clone runs in your Pi with
`pi-roam plugin install <folder>`; after an edit, `pi-roam apply`.
