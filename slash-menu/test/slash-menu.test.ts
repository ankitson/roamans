// The `/` list on the real page, with a real session worker. Runs with PI_ROAM_BROWSER_TESTS=1; PI_ROAM_SHOTS names a
// folder for its pictures.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, idOf, sessionOf, ThingsList, until } from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { BROWSER_SKIP, DESKTOP, openPage, owner, PHONE, within } from "@earendil-works/pi-roam/v1/testing";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const FIELD = "[data-composer-field] [contenteditable]";

it(
	"lists skills and tools behind Pi Roam's own entries, and puts in what is picked",
	{ skip: BROWSER_SKIP },
	async () => {
		const page = await openPage({ plugins: [ROOT], as: owner, viewport: DESKTOP }, context);
		const { browser, server } = page;
		const shot = async (name: string) => {
			if (process.env.PI_ROAM_SHOTS) await browser.screenshot(join(process.env.PI_ROAM_SHOTS, `slash-${name}.png`));
		};
		const groups = () =>
			browser.evaluate<string[]>(
				`[...document.querySelectorAll("[data-suggestion-group]")].map((each) => each.dataset.suggestionGroup)`,
			);
		const shows = (label: string) => browser.wait(`document.querySelector('[data-suggestion="${label}"]') !== null`);
		const field = (text: string) =>
			browser.wait(
				`document.querySelector("${FIELD}").textContent.replace(/[\\s\\u200b\\ufeff]+/g, " ").trim() === ${JSON.stringify(text)}`,
			);
		/** Types `text` into the emptied field. */
		const type = async (text: string) => {
			await browser.click(FIELD);
			await browser.evaluate(`document.execCommand("selectAll")`);
			await browser.evaluate(`document.execCommand("delete")`);
			await browser.type(FIELD, text);
		};
		try {
			const { pi, session } = await server.host.root(async (ctx) => {
				const things = await ctx.get(Things, {});
				const pi = await things.pi({}, ctx);
				const by = { kind: "person", person: page.as.person } as const;
				const made = await makeWorkspace(
					things,
					SessionWorkspace,
					{ workspace: pi, name: "Chat", input: {}, by },
					ctx,
				);
				const list = await ctx.get(ThingsList, { workspace: made.workspace, kind: AgentKind.name, from: "" });
				const [row] = (await until(list.list, ({ rows }) => rows.length > 0, within("the agent's row", ctx))).rows;
				const agent = await ctx.get(AgentKind.contract, {
					workspace: made.workspace,
					thing: idOf(AgentKind, row!)!,
				});
				const at = await until(
					agent.location!,
					(location) => location !== null,
					within("the session's folder", ctx),
				);
				await mkdir(join(at!.folder, ".agents/skills/tidy-notes"), { recursive: true });
				await writeFile(
					join(at!.folder, ".agents/skills/tidy-notes/SKILL.md"),
					"---\nname: tidy-notes\ndescription: Tidies the notes of a meeting.\n---\nTidy them.\n",
				);
				await mkdir(join(at!.folder, ".pi/prompts"), { recursive: true });
				await writeFile(join(at!.folder, ".pi/prompts/recap.md"), "---\ndescription: Sums up.\n---\nSum it up.\n");
				return { pi, session: sessionOf(made.workspace) };
			}, context);
			await page.open(`/w/${pi}/${session}`);

			await type("/");
			for (const label of ["recap", "tidy-notes", "codemode"]) await shows(label);
			await browser.settled("[data-suggestions]");
			await shot("bare");
			assert.equal((await groups()).at(-1), "ankit.slash-menu.tools", "below Pi Roam's own groups");

			// A tool matches too, but the command stays what Enter picks.
			await type("/comp");
			await shows("compact");
			await browser.wait(`document.querySelector('[data-suggestion-group="ankit.slash-menu.tools"]') !== null`);
			await shot("compact");
			assert.equal(
				await browser.evaluate(`document.querySelector("[data-suggestion]").dataset.suggestion`),
				"compact",
			);

			await type("/tidy");
			await shows("tidy-notes");
			await shot("skill");
			await browser.enter();
			await browser.wait(`document.querySelector("[data-suggestions]") === null`);
			await shot("skill-picked");
			await browser.wait(
				`document.querySelector('${FIELD} [data-mention-type="pi.prompt.skill"]')?.textContent === "@tidy-notes"`,
			);

			await type("/spawn");
			await browser.click('[data-suggestion="pi__subagents__tools__spawn"]');
			await field("Use `pi__subagents__tools__spawn`");
			await shot("tool-picked");

			await browser.size(PHONE);
			await type("/sub");
			await shows("pi__subagents__tools");
			await browser.settled("[data-suggestions]");
			await shot("phone");
			assert.equal(await browser.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
			assert.deepEqual(browser.errors, []);
			assert.deepEqual(server.errors, []);
		} finally {
			await page.close(context);
		}
	},
);
