# Model slugs

Shows each model's slug beside its name in Pi's model picker, and lets you use a slug that isn't listed.

## Use a slug

Type it in the picker's search and press **Use …**. The part before a suffix may be the end of a listed slug:
`openai/gpt-oss-20b:nitro` offers `openrouter/openai/gpt-oss-20b:nitro` where `openrouter/openai/gpt-oss-20b` is listed.
Enter takes the first listed match; it takes an offered slug only when nothing listed matches.

The slug becomes a model of the provider you pick, for everyone who may use that provider. A variant copies its listed
model's settings (context window, reasoning, thinking levels, price; `:free` has no price). Any other slug starts with a
128K context window, 16K output, text only and no reasoning. Whether the provider knows the slug shows at the first
message.

## Which providers

- **From this Pi's `models.json`**: owners only. The slug is written to the file; its other entries stay. If a script
  replaces the file, the slug is put back within seconds. A file with comments isn't changed.
- **Made in the app, with models you can edit**: anyone who may configure the provider.
- Others, such as a `models.json` provider of a machine or project, aren't offered.

## Remove a slug

Settings → This Pi → Typed model slugs (owners only). A session that uses it then needs another model.

## Limits

It replaces Pi's own model picker, written against Pi Roam 1.12.0: changes to that picker in later versions don't appear
here until this plugin follows them. Only one plugin can replace the picker.

The picker's structure, styles and `data-providers-*` marks follow Pi Roam's own (`plugins/providers/model-picker.tsx`,
by Earendil Inc., MIT: `THIRD-PARTY-LICENSE`). The way of replacing it is from andornaut's
[pi-roam-model-filter](https://github.com/andornaut/pi-roam-model-filter) (MIT).
