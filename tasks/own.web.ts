import { plugin } from "@earendil-works/pi-roam/v1/web";

const tasks = plugin("ankit.tasks");
export const TasksApp = tasks.app("app");
export const TasksPane = tasks.sidePart<undefined>("pane");
