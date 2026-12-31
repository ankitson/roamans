# Doom Roam

Doom, Doom II and Doom 3: BFG Edition in [Pi Roam](https://pi.dev): a full-page app, a tab beside any chat, or a browser
tab of its own. The games run in your browser, from **your own copies**; none comes with the plugin. Without one, play
[Freedoom](https://freedoom.github.io), a free game downloaded from its makers the first time.

Not affiliated with or endorsed by id Software, Bethesda or ZeniMax. DOOM is their trademark.

## Play

1. Copy your games into this plugin's [`games`](games/README.md) folder, or link to them there. Installed from GitHub or
   npm, name a folder of your own in the app instead: an update replaces the plugin's.
   - **UZDoom** plays whole games (`IWAD`s): `DOOM.WAD`, `DOOM2.WAD`, Heretic, Hexen, Strife…
   - **Doom 3** needs the `base` folder of a *Doom 3: BFG Edition* installation. The 2004 Doom 3 won't do.
   - An `.sf2` file there is used for UZDoom's music instead of the sound bank that comes along.
2. Open **Doom Roam** (⌘K, *Switch app*; or **+** beside a chat's tabs) and choose **Play here**.

**Keys**, so the mouse can stay in the game:

| Key | What it does |
| --- | --- |
| `.` | Escape: the game's menu, and back. |
| Esc | Gives you the mouse back. The game doesn't get the key: it plays on. Also leaves full screen; in Doom 3 hold it for that. Click the game to go on. |
| `;` | Quick save (one per game, without a name) |
| `'` | Quick load |
| `/` | Full screen, and back |

`;` and `'` work while you play; in a menu they are typed. *Quit Game* in a game's own menu leads back to the list.

UZDoom loads about 40 MB the first time. Doom 3 loads about 800 MB, and about 100 MB for each new level. The browser keeps
all of it, and the saved games too: clearing the site's data removes both.

**Doom's saves in The Ultimate Doom:** UZDoom keeps each edition's saves apart. *Copy saves from Doom* beside The Ultimate Doom
copies them over. Those made in the first level don't load in the BFG Edition's copy, whose first level differs.

**Doom's saves on your computer:** *Download saves* gives all of UZDoom's saves in this browser as one zip, a folder per game.
Put the folders in UZDoom's folder for saves (on a Mac `~/Documents/UZDoom/Savegames`) and play the same WAD there.

**Browsers:** the engines use threads. Chrome and Edge allow them in a part of a page. Firefox allows them only when Pi's
whole page is isolated from other sites; the app offers to turn that on for your browser. While it is on, frames of other
sites inside Pi may stay empty. A browser tab of its own needs none of this.

**Limits:** only the Pi's owner can play. Doom 3 speaks English only and has no multiplayer. Its engine is experimental: save
often.

## Security

- The games' addresses contain a secret key that only the owner gets. **Whoever has such an address can download your
  games:** don't share it.
- The engines are other projects' prebuilt code, not audited, and run on your Pi's own origin, because their saves need one.
  A content security policy lets them load and call only their own folder. It is no full sandbox: code there could still
  reach what your browser keeps for the Pi. Install the plugin only if you trust the projects below.

## What is in it

| Folder | What | From | Licence |
| --- | --- | --- | --- |
| `engines/uzdoom` | UZDoom for the web | [abootnet/uzdoom-wasm](https://github.com/abootnet/uzdoom-wasm) at `5c2f1e1`, image `sha256:b5eb19d0d4ac7f86259f5fcf431c8183c6ba6743630eb02e5759565f52677de1` | GPL-3.0, parts others: `licenses/uzdoom-*` |
| `engines/uzdoom/game_widescreen_gfx.pk3` | WidePix, by Nash Muhandes | with UZDoom | its own; **not to be sold**: `licenses/WidePix.txt` |
| `engines/uzdoom/soundfonts` | TimGM6mb, by Tim Brechbill | Debian's `timgm6mb-soundfont` 1.3 | GPL-2.0: `licenses/TimGM6mb.txt` |
| `engines/doom3`, `engines/doom3-shaders` | Doom 3 for the web | [Hiten-dev-ai/D3BFG.js](https://github.com/Hiten-dev-ai/D3BFG.js) 0.2.1 (`a38911b`), `d3bfg-js-0.2.1-linux-x64.tar.gz` `sha256:7487c93a6b725a0528d79ab1ccd6630d7c5f08059411bcf43dd64a8b29c9ca26` | GPL-3.0: `licenses/D3BFG.js-NOTICES.md` |
| `doom3-page` | the source of D3BFG.js's page, changed | the same | GPL-3.0 |
| the rest | the plugin | here | GPL-3.0-or-later: `LICENSE` |

The engines' source is at those revisions. Changed here (each place says `Pi:`):

- **UZDoom:** `uzdoom-loader.js` gets the owner's WADs and sound bank from the plugin and keeps the WADs in the browser, loads its files at once, and has the
  Quick save and Quick load buttons; Freedoom is no longer inside `uzdoom.js`'s package; `index.html` says whether it got
  its threads.
- **Doom 3:** the page has no accounts, multiplayer, service worker or artwork; the engine's script sends no error reports.
- **Not taken along:** UZDoom's own sound bank, whose file claims a copyright of Roland's.

## Work on it

In the repository's root: `npm install`, then `npm run check` and `npm test`. `npm run build:doom3-page` builds `doom3-page/` into `engines/doom3/`.
Browsers keep an engine's
files for good: after a change to a script or style, raise the number behind its name in that `index.html`; after one to a big
file, the engine's version in `contract.ts`.
