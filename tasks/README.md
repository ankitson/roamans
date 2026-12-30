# Tasks

One Kanban board for the whole Pi: Idea, Backlog, In progress, Blocked, Review, Done. Open **Tasks** in the app
switcher, or **+ → Tasks** beside a chat.

## Where a task starts

▶ on a card gives the task to a session, as your message: its title, its description and its id on the board.

- **Start tasks in**, above the board, is the default. It is **Creator** until you change it: the session the task was
  made in, by an agent there or by you beside its chat. A task made in no session starts in a new one. Or choose
  **New session**, or one you already have.
- The picker beside a card's ▶ chooses for that task alone. "Default: …" follows the board again.

Several tasks may go to one session. One that is working takes a task when its run ends. If the chosen session was
archived or removed, ▶ says so and starts nothing. The pickers list the 50 last active sessions.

## Agents

By default the agents of every session can list, add, move, change and delete tasks; limit that under
**Settings → Agent tools → Tasks**. Only a person starts a task or chooses where tasks start. Only owners open the board.

## Origin

A fork of [Tasks by Edikabe](https://github.com/edikabe/pi-roam-tasks) 0.2.0 (commit `0c53de1`), itself adapted from
[Tasks by Oleg Mayhopar](https://github.com/Mayhopar/i-need-to-pi). Its own board and storage: it doesn't share tasks
with either. [MIT license](LICENSE) · [Third-party notices](THIRD-PARTY-NOTICES.md).
