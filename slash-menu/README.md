# Slash menu

Typing `/` at the start of a message lists, below Pi Roam's own `/compact` and prompt templates:

- **Skills** found where the conversation works. A pick puts in the skill's chip, the same one `@` gives, so the agent
  reads the whole skill when you send.
- **Tools** the conversation's agent has now. A pick writes ``Use `WebSearch` ``, and you write on.

Typing on filters both by name and description: `/spawn` finds `pi__subagents__tools__spawn`, `/sub` its namespace
`pi__subagents__tools` too. Pi Roam shows five entries of a group, three on a phone, so a bare `/` has only the first
tools the agent calls itself. There is nothing to set up.

## How it works

Both are `suggestions` parts of the composer with Pi Roam's own `/` trigger, so they join its one list.

Skills are Pi Roam's skill mentions; this plugin only names their type. Tools come from the session's worker: each time
the list opens, the page asks it for the conversation's agent as its next request would have it, so a tool switched off,
a subagent's allowlist and a changed MCP server all count. Only people who may see the session get an answer.

Pi Roam orders the list's groups by plugin name, which would put this plugin's tools first. They answer 10 ms after the
others instead, and a group that answers late goes below: Enter keeps picking `/compact` or a template.

## Limits

- No tools on the start screen: a session's agent has its tools once the session exists. Skills are there.
- A skill's name typed out in full becomes its chip when you send, as it does after `@`. That goes before a prompt
  template or `/compact` if a skill has the very same name; picking the entry from the list avoids it.

## Develop

`npm test` in the repository. The page test needs Chromium: `PI_ROAM_BROWSER_TESTS=1 CHROMIUM_BIN=<path> npm test`.
