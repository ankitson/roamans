# Early compaction

Compacts every conversation at 200K tokens, however large its model's context window is.

Pi Roam compacts when a model's window is nearly full. With a 1M window that is at 984K tokens, so a long chat sends
almost 1M tokens again on every step. With this plugin:

- from about 167K tokens, the summary is made in the background while the agent goes on;
- above 200K, the next request waits for the summary.

Models with a window up to 216K keep Pi Roam's own limits, which are lower. There is nothing to set up: it covers every
session and subagent, old and new. The number is `COMPACT_AT_TOKENS` in `compaction-limits.ts`.

## How it works

It only gives Pi Roam's harness (Durable) a limit, as `compaction.modelOverrides` with `reserveTokens` = window − 200K,
through `HarnessSettings`. Durable compacts as a step of the run, so the task goes on afterwards, also when the server
or the session's worker stops in the middle. The plugin stores nothing and never asks for a compaction itself.

A session's worker stops after 5 idle minutes, and a new one knows no model. Durable checks the limit before any hook
runs, so a plugin that learns the models in `beforeRequest` misses the first request of every new worker: a chat with
long pauses would never compact early. Prompt sections run before the check, so a section without text asks the server
for the model's window.

## Limits

- A conversation's own compaction settings (`setCompaction`, for example from the `composer` or `stats` plugins) count
  only when they turn compaction off or name the model in `modelOverrides`. Durable puts a plugin's limit for a model
  above a conversation's general one.
- Only one plugin can give the harness its `compaction` setting. The first by name wins and Pi Roam reports the other.
- If the model's window can't be read, that one request keeps Durable's own limit, and the error is reported.

## Develop

`npm test` in the repository. The end-to-end test runs real session workers against a stand-in endpoint with a 1M model.
