import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
export const REPORTS_DIR = resolve(REPO_ROOT, "reports");
export const CAPTURE_PORT = Number(process.env["ECHO_CAPTURE_PORT"] ?? 4173);
export const DEFAULT_URL = `http://127.0.0.1:${CAPTURE_PORT}/`;
export const CHROME_PATH = process.env["ECHO_CHROME_PATH"] ?? "/usr/bin/google-chrome";
