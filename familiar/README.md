# Familiar

Shows Familiar, a companion agent with a web app of its own, inside Pi Roam:

- its app beside any chat (the **Familiar** tab) and as a full page;
- a wake-up, so the session that relays Familiar speaks when it has something to say.

Familiar keeps its own service, database and sign-in. The plugin reads none of its data.

## Settings

`ankit.familiar.json` in the Pi's config folder (`pi-roam paths` says where). An edit counts as it is saved.

| Key | What it is |
| --- | --- |
| `appUrl` | Familiar's https address, an origin without a path. The Pi's page may frame it, and nothing else new. |
| `session` | The id of the session that relays Familiar. |
| `tokenFile` | The file with the token its wake-ups carry, 32 characters or more. `fam reach` makes it. |

On Familiar's side:

```sh
fam frame https://<this Pi's address>
fam reach roam http://127.0.0.1:<this Pi's port>/x/ankit.familiar/wake
```

## The wake-up

`POST /x/ankit.familiar/wake` with `Authorization: Bearer <token>` and `x-familiar-wake: <uuid>`. The request's body is
never read: the session's agent gets one fixed line, telling it to run `fam inbox --via roam`. A wake-up sent twice is
placed once; one that finds the agent busy waits for its turn. Without the right token, or with no session set, the
answer is 404 or 401 and nothing starts.

Frames need both addresses below one domain (`roam.example.com`, `familiar.example.com`): Familiar's sign-in cookie does
not reach a frame on another site.
