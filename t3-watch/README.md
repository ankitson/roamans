# T3 Code watch

Wakes a Pi Roam session when a T3 Code thread it started finishes or needs input, so its agent hands work to T3 Code
and ends its turn instead of polling.

## How an agent uses it

The tools' descriptions tell the agent all of this; nothing needs to be prompted.

1. It starts a thread with T3's own MCP tool, `mcp__t3__t3_thread_launch`, or sends one more work with
   `mcp__t3__t3_thread_send`.
2. It calls `t3_watch({ threadId, label? })` and ends its turn.
3. A message from "T3 Code" starts its next turn when the thread completes, fails or is stopped, or when it waits for an
   answer. The message has the thread's link and names the tool to read the result with.

| Tool | What it does |
| --- | --- |
| `t3_watch({ threadId, environmentId?, label? })` | Watches a thread. Answers at once, with `watching: false`, when the thread finished already. |
| `t3_unwatch({ threadId })` | Ends a watch. The thread goes on. |
| `t3_list_watches({})` | The session's watches: last seen status, link, and why T3 couldn't be read, if so. |

They go to the main agent only, and wake-ups go to the main conversation. They only read T3; starting threads and
reading answers needs the `t3` MCP server, signed in.

## Rules

- **Finished** is T3's run status `completed`, `failed`, `interrupted`, `cancelled` or `rolled_back`, with no other run
  active or queued. A completed run whose subagents still work counts once they are done (after 30 minutes at the
  latest). A finish that T3 may follow with another run by itself is confirmed for 10 seconds.
- **Needs input** is a pending question or approval, or a secret, link or sign-in card. Each request wakes the agent
  once, and the thread stays watched.
- Watched threads are read every 5 seconds, one request per thread. With no watch there is no timer.
- Watches are kept in Pi Roam's store and survive restarts. A wake-up cut off by a crash is sent again and placed once.
- While T3 can't be read, the watch stays and is tried again after up to a minute. When T3 refuses the token three
  times in a row, the agent is told once.
- Only ids, statuses and times are taken from T3's answers. No title, message or answer is kept, logged or passed on.
- Only threads of the T3 environment at `apiUrl` can be watched, not those of environments linked to it.

## Settings

In `ankit.t3-watch.json` in the Pi's config folder (`pi-roam paths` names it; usually `~/.config/pi/server/default/`). Every
key may be left out, and an edit counts as soon as it is saved. `pi-roam config` shows what was read.

```jsonc
{
	// Where people open T3: the links in wake-ups start with it. Left out: the same as apiUrl.
	"webUrl": "https://t3.example.com",
	// Where this server reaches T3.
	"apiUrl": "http://127.0.0.1:3773",
	// The file with the token below.
	"tokenFile": "~/.config/pi/t3-watch-token"
}
```

## The token

A T3 session token with the scope `orchestration:read`, in a file only you can read (`chmod 600`). It is read for every
request, so a new one needs no restart. T3 ends such a token after a while; the agent is told when T3 refuses it.

## Develop

It lives in the `roamans` repository; `pi-roam apply` brings an edit to the running Pi Roam. That needs no restart of the server, but it restarts the plugins of open sessions.

The tests need Pi Roam 1.10 and its Node (26.15.1 or later) in `node_modules`:

```sh
# in the repository's root
npm install --ignore-scripts
npm run check
npm test
```

`test/e2e.test.ts` runs a real Pi Roam server and session workers with a scripted model and a stand-in T3.
