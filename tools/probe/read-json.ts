/** Read a repository JSON file by path, from the repository root. */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export const readJson = <T>(path: string): T =>
  JSON.parse(readFileSync(resolve(process.cwd(), path), "utf8")) as T;
