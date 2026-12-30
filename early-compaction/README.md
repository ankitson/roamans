# Early compaction

Compacts every conversation at 200K tokens, or the limit you set, however large its model's context window is.

Pi Roam compacts when a model's window is nearly full. With a 1M window that is at 984K tokens, so a long chat sends
almost 1M tokens again on every step. With this plugin:

- from about 167K tokens, the summary is made in the background while the agent goes on;
- above 200K, the next request waits for the summary.

Models with a window up to 216K keep Pi Roam's own limits, which are lower. There is nothing to set up: it covers every
session and subagent, old and new.

## The limit

Settings → This Pi → **Auto-compaction limit** (owners only) sets it for every session, from 100K to 10M tokens (`200K`,
`1.5M` and `200000` all work). A change counts in running sessions from their next request on, and for the switch's
yellow. The background summary always starts 32,768 tokens below the limit. Below 100K, the system prompt, the summary
and the newest messages kept could fill the context again at once, so every turn would compact.

## The switch in the composer

Two arrows pointing inwards, right of the context's figures below the field, for the conversation shown (each subagent
has its own):

- **normal**: auto-compaction is on;
- **yellow**: it is on, and the next turn compacts (the context is past the size the background compaction starts at);
- **faded**: it is off. The context then grows to the model's whole window, and requests fail once it is full.

A press writes the conversation's stored settings (the session agent's `setCompaction`, for those with Configure; others
only see the state) and keeps their other fields, so this plugin's limit counts again when it is back on. The switch
reads the same settings, so it also shows a change made elsewhere, and after a reload.

## How it works

It only gives Pi Roam's harness (Durable) a limit, as `compaction.modelOverrides` with `reserveTokens` = window − limit,
through `HarnessSettings`. Durable compacts as a step of the run, so the task goes on afterwards, also when the server
or the session's worker stops in the middle. The plugin stores only the limit and never asks for a compaction itself.

A session's worker stops after 5 idle minutes, and a new one knows no model. Durable checks the limit before any hook
runs, so a plugin that learns the models in `beforeRequest` misses the first request of every new worker: a chat with
long pauses would never compact early. Prompt sections run before the check, so a section without text asks the server
for the model's window and the limit.

## Limits

- A conversation's own compaction settings (`setCompaction`, for example from the `composer` or `stats` plugins) count
  only when they turn compaction off or name the model in `modelOverrides`. Durable puts a plugin's limit for a model
  above a conversation's general one.
- Only one plugin can give the harness its `compaction` setting. The first by name wins and Pi Roam reports the other.
- If the model's window or the limit can't be read, that one request keeps Durable's own limit, and the error is reported.
- The switch knows this plugin's limit and the conversation's own settings. Limits another plugin gives the harness don't
  reach the page: yellow could then come early or late.

## Develop

`npm test` in the repository. The end-to-end test runs real session workers against a stand-in endpoint with a 1M model. The
switch's page test needs Chromium: `PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=<path> npm test`.
