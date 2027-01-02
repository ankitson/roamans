# Side chat

Ask something by the way, as `/btw` and `/side` do in T3 Code: a side chat is a fork of the chat you are in, in a tab
beside it. It knows everything said so far. The chat it came from goes on undisturbed: its agent takes no turn for the
side chat and never hears of it.

## Open one

- **The fork icon** at the end of the row below the composer.
- **⌘K**: type your question and pick **Side chat: …**, or pick **Side chat** first.
- **Cmd+Shift+S** (Ctrl+Shift+S off a Mac); Settings → Keyboard shortcuts changes it.

Type a question and press Enter: the side chat opens and answers. Press Enter without one: it opens and waits for your
first message there. It works from a side chat or a subagent's tab too, which is then what gets forked.

Side chats are named `side-1`, `side-2`, … and are listed with the session's subagents above the composer: open one
again there, or archive it when you are done. Whoever may write in the session may open one.

## What a side chat knows and may do

- It has the chat up to its last finished turn. While the agent works, the turn under way is left out, as it may be in
  the middle of a tool call. In a session where nothing was said yet, it starts fresh.
- It has the chat's model, folder and tools (a fork of a subagent: the subagent's). Both work in the same files.
- Pi Roam treats it as a subagent, so it has no tools kept to the main agent, such as starting subagents.

## How it works

The session's worker forks the conversation (Durable's `forkConversation`) under a background task of its own, then
registers it with the session's agents (`addAgent`), which is what gives it Pi Roam's subagent tab. Pi Roam's own spawn
also starts a "carrier" that reports the subagent's answer to the main agent; a side chat has none.

## Limits

- No `/btw` in the composer: a plugin can only complete text there. Only Pi Roam's own `/compact` runs as a command, and
  any other `/` text is sent to the agent.
- The command and its keys need a chat with a composer in the focused pane.
- The agents can still write to each other when told to: the main agent sees side chats in its list of subagents, and a
  side chat may send the main agent a message.

## Develop

`npm test` in the repository runs real session workers against a stand-in model. The page's test needs Chromium:
`PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=<path> npm test`.
