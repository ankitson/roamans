// The mention type of Pi Roam's skills.

import type { MentionTypeName } from "@earendil-works/pi-roam/v1/mentions";

/** Pi Roam's prompt plugin names it so and doesn't export it; a test checks the name. */
export const SKILL_MENTION = "pi.prompt.skill" as MentionTypeName;
