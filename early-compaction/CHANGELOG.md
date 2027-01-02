# Changelog

## [0.4.1]

- The composer's control opens its settings in a popover above it instead of a sheet over the page.

## [0.4.0]

- Handoff mode: at the limit, the agent is asked to write a note and go on in a fresh context, instead of the
  conversation being compacted. Compaction stays on near the end of the model's window. The default mode is still compact.
- Settings → This Pi → Long conversations (before: Auto-compaction limit) also has the default mode, and what a handoff's
  note should hold.
- The composer's switch is now a control: it shows the conversation's mode, and a press opens its settings. There each
  conversation can have its own mode, limit and instructions, or be switched off.
- Limits set before stay as they are.

## [0.3.0]

- The limit is a setting: Settings → This Pi → Auto-compaction limit, for this Pi's owners. The default stays 200K.
  Running sessions follow a change from their next request on.

## [0.2.0]

- A switch in the composer, right of the context's figures, turns auto-compaction off and on for its conversation. It is
  yellow while the next turn would compact.

## [0.1.0]

- Compacts every conversation at 200K tokens on models with a larger window.
