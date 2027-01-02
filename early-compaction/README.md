# Early compaction

Compacts every conversation at 200K tokens, or the limit you set, however large its model's context window is. Or it has
the agent hand off to a fresh context there.

Pi Roam compacts when a model's window is nearly full. With a 1M window that is at 984K tokens, so a long chat sends
almost 1M tokens again on every step. With this plugin, a conversation does one of two things at its limit:

- **Compact** (the default): from about 167K tokens, the summary is made in the background while the agent goes on; above
  200K, the next request waits for it. The newest messages stay as they are.
- **Hand off**: from 200K on, each request asks the agent to finish its step and call its `handoff` tool with a note. The
  conversation goes on in a fresh context that has only the note; the transcript stays whole.

Models with a window up to 216K keep Pi Roam's own compaction limits, which are lower. There is nothing to set up: it
covers every session and subagent, old and new.

## This Pi's defaults

Settings → This Pi → **Long conversations** (owners only), for every conversation without settings of its own:

- **Compact** or **Hand off**;
- the **limit**, from 100K to 10M tokens (`200K`, `1.5M` and `200000` all work). Below 100K, the system prompt, the
  summary and the newest messages kept could fill the context again at once, so every turn would compact;
- with Hand off, **what the note should hold**, up to 4,000 characters. Everyone signed in to this Pi can read it.

A change counts in running sessions from their next request on.

## The control in the composer

An icon right of the context's figures below the field, for the conversation shown (each subagent has its own): two
arrows pointing inwards for Compact, Pi Roam's handoff sign for Hand off.

- **normal**: it is on;
- **yellow**: it is on and due. The next turn compacts (the context is past the size the background compaction starts
  at) or asks for a handoff;
- **faded**: both are off. The context then grows to the model's whole window, and requests fail once it is full.

A press opens the conversation's settings in a popover: this Pi's default, Compact, Hand off or Off, and a limit and instructions of
its own. Empty fields follow the defaults. It takes Configure on the session's agent; others only see the state.

Off is the conversation's own compaction setting in Pi Roam (the session agent's `setCompaction`), so the control also
shows a change made elsewhere. The plugin stores the rest, and removes it with the session.

## How a handoff is asked for

The agent's `handoff` tool says to use it only when a person asks. So the request says that the user switched automatic
handoff on, how large the context is, what to do, and your instructions for the note. It is a message at the very end of
that one request, from the plugin and not from you, and is never stored: everything before it stays as the provider
cached it. Messages other plugins keep at the very end for themselves (a provider's marker) stay there.

Compaction stays on as the safety net, at Pi Roam's own limit: from 49K tokens below the end of the window the summary is
made in the background, and 16K below it a request waits. For a small window the handoff is asked for at least 16K tokens
before that, so at 62K for a window of 128K, whatever the limit says.

A conversation in this mode is compacted at its limit all the same:

- when its agent has no `handoff` tool (switched off in the context tools, or not given to a subagent);
- when its model's window is below about 116K: the system prompt, the tools and the note could fill what is left at once,
  and the agent would hand off over and over.

## How it works

For compaction it only gives Pi Roam's harness (Durable) a limit, as `compaction.modelOverrides` with `reserveTokens` =
window − limit, through `HarnessSettings`. Durable compacts as a step of the run, so the task goes on afterwards, also
when the server or the session's worker stops in the middle. A handoff is such a step too. The plugin never asks for a
compaction itself.

The harness has one limit per model for all conversations of a session. It gets the lowest one its running conversations
need, and a `beforeCompact` hook declines a compaction that is too early for the conversation it is in. It never declines
one asked for by hand, or after a request that didn't fit.

A session's worker stops after 5 idle minutes, and a new one knows no model. Durable checks the limit before any hook
runs, so a plugin that learns the models in `beforeRequest` misses the first request of every new worker: a chat with
long pauses would never compact early. Prompt sections run before the check, so a section without text asks the server
for the model's window and the conversation's settings.

## Limits

- A handoff depends on the agent: it may take a few steps to do it, or ignore the request until the safety net compacts.
- While it is asked for, a provider that caches up to the last message (Anthropic) doesn't find the newest steps in its
  cache: what was added since the limit is read anew on each request.
- A conversation's own compaction settings (`setCompaction`, for example from the `composer` or `stats` plugins) count
  only when they turn compaction off or name the model in `modelOverrides`. Durable puts a plugin's limit for a model
  above a conversation's general one.
- Only one plugin can give the harness its `compaction` setting. The first by name wins and Pi Roam reports the other.
- If the model's window or the settings can't be read, that one request keeps the limit the harness has, and the error is
  reported.
- The control knows this plugin's settings and the conversation's own. Limits another plugin gives the harness, and
  whether the agent has the `handoff` tool, don't reach the page: yellow could then come early or late.

## Develop

`npm test` in the repository. The end-to-end test runs real session workers against a stand-in endpoint with a 1M model.
The control's page test needs Chromium: `PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=<path> npm test`.
