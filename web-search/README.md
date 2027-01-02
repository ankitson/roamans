# Web search

Every agent can search the web and read pages: `WebSearch` through your own [SearXNG](https://docs.searxng.org/), with
[Exa](https://exa.ai) as its backup, and `WebFetch`, which gives a page as Markdown.

They have the names of Claude Code's tools. Models know those, and a conversation imported from Claude Code (see
[`t3-thread-import`](../t3-thread-import/README.md)) goes on calling them.

## Set up

`ankit.web-search.json` in the Pi's config folder (`pi-roam paths` says where), an edit counts as it is saved:

```json
{ "searxng": "http://127.0.0.1:8081", "exa": true }
```

- **`searxng`**: your instance's address. It must answer JSON: in its `settings.yml`, `search.formats` lists `html` and
  `json`. Without an address Exa alone searches.
- **`exa`**: whether Exa is asked at all, on unless it says `false`. It takes requests without a key, up to a limit of
  its own.

A place's Settings, under Agent tools, **Web search**, has a switch per tool for the agents there and below.

## The tools

- **`WebSearch`** `{ query, allowed_domains?, blocked_domains?, recency?, category? }`: up to eight results, each a title,
  address and at most 300 characters. `recency` is `day`, `week`, `month` or `year`; `category: "news"` asks the news
  engines. Exa is asked when SearXNG fails or finds nothing; it doesn't know `recency`.
- **`WebFetch`** `{ url, offset? }`: 20,000 characters of a page's main content, and the `offset` to go on from. A page is
  kept for 15 minutes, so its parts don't ask the site again. Claude Code's `prompt` is taken and not used: no second
  model stands between the agent and the page.

Both are direct tools: their definitions, about 500 tokens, are in every request. Scripts in code mode call them too
(`tools.WebSearch`).

## What leaves your machine

- SearXNG asks its search engines. Exa gets a query only as the backup.
- Exa gets a page's address when this server can't read the page: it was refused, it is a PDF, or it has hardly any text.
  Never an address with a query (`?…`), which may hold a secret; of a YouTube link it gets the video's id alone.
- [FxTwitter](https://github.com/FxEmbed/FxEmbed) gets the id of a post on X.
- Only public addresses are read, checked at every redirect and as the connection is made: an agent can't reach this
  server's own services or your private network with it.

Reddit shows its pages to signed-in people only: they can't be read.

What a page says is a stranger's text. The tools say so to the model, which is no protection against a page that gives
it orders.

## Thanks

The guarded request (`public-get.ts`) and the page reading (`page-text.ts`) are adapted from
[pi-roam-web](https://github.com/codecorsair/pi-roam-web), MIT, Copyright (c) 2026 JB: `LICENSE-pi-roam-web`. It does
more: a headless browser, videos and repositories.

`libraries/page-libraries.js` is a build of [Defuddle](https://github.com/kepano/defuddle) 0.19.13 (MIT),
[linkedom](https://github.com/WebReflection/linkedom) 0.18.13 (ISC) and
[Turndown](https://github.com/mixmark-io/turndown) 7.2.5 (MIT) with what they bundle, made by
`npm run build:web-search-libraries`; their licences are in `libraries/LICENSES.txt`.
