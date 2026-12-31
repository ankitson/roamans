# T3 thread import

Makes conversations from other coding agents sessions of this Pi, with their full history: messages, answers, stored
thinking, tool calls with their arguments and results, images, and their original times. They look like any session, and
going on in one sends its history to the model.

It reads **T3 Code** threads. Where a T3 thread ran on Pi or Claude Code, that agent's own session files fill in what T3
didn't keep (edit arguments, images, full output).

## Use

1. Copy T3's database with sqlite's backup, never the live file:
   `sqlite3 "file:<userdata>/statev2.sqlite?mode=ro" ".backup t3.sqlite"`
2. Make the bundle, on this Pi's machine. Without `--out` it is a dry run that only counts:

   ```sh
   umask 077
   node t3-thread-import/export-t3.ts --db t3.sqlite --attachments <userdata>/attachments \
     --pi ~/.pi/agent/sessions --claude ~/.claude/projects --out bundle
   ```

   `--skip-project <title>` leaves a project out, `--thread <id>` takes only some threads.
3. Settings → This Pi → **Import conversations** (owners only): enter the bundle's whole path, press **Check** for the
   counts, then **Import**. Closing the page doesn't stop it, and after a restart of Pi Roam it goes on.
4. Delete the bundle and the copy. They hold whole conversations.

Importing again adds only threads that aren't here yet. A thread imported before stays as it is, also when it went on in
T3 since. A thread that failed is listed with its reason and tried again by the next import.

## What a thread becomes

| In T3 | Here |
| --- | --- |
| project | the project of that name directly below this Pi, else a new one on the same folder; without a folder on this machine, directly below this Pi |
| title, dates | the session's title, each entry's time |
| settled or archived thread, subagent's thread | a session in the Archive (settled ones only with "Archive settled threads") |
| tool that doesn't exist here | shown under its old name; it can't run again, and nothing tries to |
| call without a result | a failed result saying so, since models refuse a call without one |
| thinking | shown, but not sent to a model: its signature is missing |
| notes on errors, plans and the like | a small line in the transcript that no model gets |

A long thread stays whole to read. The model gets about its last 100K tokens: the import puts a "Context compacted" mark
there, whose text says that the earlier part was left out. No model writes it, and the import starts no model.

## Limits

- T3's checkpoints aren't carried over, nor files that aren't images (a line names them), nor usage and cost.
- History that T3 had itself imported has only texts, unless the original Pi or Claude Code session is found.
- T3 keeps one row per call id: where two threads used the same id, the earlier thread's call is gone from T3. It comes
  back only from that thread's own session files.
- Threads on other providers (Codex, Antigravity) have what T3 kept and no more.

## Another source

A source writes the files of `format.ts`: one JSON file per thread, in a folder. `parseThread` says what is wrong with
one. The import knows nothing of where they came from. `read-native.ts` reads Pi's and Claude Code's sessions already,
but only for T3's threads: a bundle straight from them has no command yet.

## How it writes

A session's own worker submits the history to its conversation as entries (`worker.ts`), each batch under a fixed request
id, so one sent twice is written once. After each thread the server compares the counts of the session with the file's.
Nothing touches Pi Roam's database.
