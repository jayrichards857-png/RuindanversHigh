// Lets plain `node` load the app's TypeScript modules (Node 22.18+ strips the
// types itself; the hook adds ".ts" extensions and resolves the "@/" alias).
import { register } from "node:module";
register("./ts-hooks.mjs", import.meta.url);
