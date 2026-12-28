/**
 * One Ajv instance for every contract schema. Compilation happens once at
 * module load; a schema that fails to compile is a build error, not a runtime
 * surprise.
 */
import Ajv2020, { type ErrorObject, type ValidateFunction } from "ajv/dist/2020.js";
import addFormats from "ajv-formats";

import levelManifestSchema from "@echo/shared-contracts/schemas/level-manifest.schema.json" with { type: "json" };
import assetRegistrySchema from "@echo/shared-contracts/schemas/asset-registry.schema.json" with { type: "json" };
import dialogueSchema from "@echo/shared-contracts/schemas/dialogue.schema.json" with { type: "json" };
import storyStateSchema from "@echo/shared-contracts/schemas/story-state.schema.json" with { type: "json" };
import saveGameSchema from "@echo/shared-contracts/schemas/save-game.schema.json" with { type: "json" };

import { issue, joinPath, type ContractIssue } from "@echo/shared-contracts";

const ajv = new Ajv2020({ allErrors: true, strict: true, allowUnionTypes: true });
addFormats(ajv);

const validators = {
  levelManifest: ajv.compile(levelManifestSchema),
  assetRegistry: ajv.compile(assetRegistrySchema),
  dialogue: ajv.compile(dialogueSchema),
  storyState: ajv.compile(storyStateSchema),
  saveGame: ajv.compile(saveGameSchema),
} as const;

export type SchemaName = keyof typeof validators;

export const getValidator = (name: SchemaName): ValidateFunction => validators[name];

/** JSON Pointer instancePath ("/entities/2/asset") to dotted path ("entities[2].asset"). */
const toDottedPath = (instancePath: string): string =>
  instancePath
    .split("/")
    .filter((segment) => segment.length > 0)
    .reduce<string>((acc, segment) => {
      const decoded = segment.replace(/~1/g, "/").replace(/~0/g, "~");
      return /^\d+$/.test(decoded) ? joinPath(acc, Number(decoded)) : joinPath(acc, decoded);
    }, "");

const describeError = (error: ErrorObject): string => {
  switch (error.keyword) {
    case "required":
      return `missing required field "${String(error.params["missingProperty"])}"`;
    case "additionalProperties":
      return `unknown field "${String(error.params["additionalProperty"])}" is not allowed here`;
    case "enum":
      return `must be one of: ${(error.params["allowedValues"] as unknown[]).join(", ")}`;
    case "const":
      return `must equal ${JSON.stringify(error.params["allowedValue"])}`;
    case "pattern":
      return `does not match pattern ${String(error.params["pattern"])}`;
    case "type":
      return `must be of type ${String(error.params["type"])}`;
    case "if":
      return "does not satisfy the conditional rules for this object";
    case "not":
      return "contains a field that is not allowed in this case";
    default:
      return error.message ?? error.keyword;
  }
};

export const toContractIssues = (errors: readonly ErrorObject[] | null | undefined): ContractIssue[] =>
  (errors ?? []).map((error) => {
    const path = toDottedPath(error.instancePath);
    const extra =
      error.keyword === "required"
        ? String(error.params["missingProperty"])
        : error.keyword === "additionalProperties"
          ? String(error.params["additionalProperty"])
          : "";
    const fullPath = extra.length > 0 ? joinPath(path, extra) : path;
    return issue(fullPath, `schema.${error.keyword}`, describeError(error));
  });

export const validateAgainstSchema = (name: SchemaName, data: unknown): ContractIssue[] => {
  const validate = getValidator(name);
  return validate(data) ? [] : toContractIssues(validate.errors);
};
