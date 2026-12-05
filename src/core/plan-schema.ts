import schema from "./smile-plan.schema.json";

export const SMILE_PLAN_JSON_SCHEMA = schema;

export class SmilePlanError extends Error {
  constructor(readonly path: string, reason: string) {
    super(`${path || "/"} — ${reason}`);
    this.name = "SmilePlanError";
  }
}

// These are the JSON Schema keywords used by smile-plan.schema.json.
type Schema = {
  readonly $ref?: string;
  readonly type?: "object" | "array" | "string" | "number" | "integer" | "boolean" | "null";
  readonly const?: string;
  readonly enum?: readonly string[];
  readonly anyOf?: readonly Schema[];
  readonly required?: readonly string[];
  readonly properties?: Readonly<Record<string, Schema>>;
  readonly propertyNames?: Schema;
  readonly additionalProperties?: false | Schema;
  readonly items?: Schema;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly exclusiveMinimum?: number;
  readonly pattern?: string;
};

const root = schema as Schema & { readonly $defs: Readonly<Record<string, Schema>> & { readonly snapshot: Schema } };
const refPrefix = "#/$defs/";

export function isRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function at(path: string, key: string | number): string {
  return `${path}/${String(key).replaceAll("~", "~0").replaceAll("/", "~1")}`;
}

function typeMatches(type: Schema["type"], value: unknown): boolean {
  switch (type) {
    case "object": return isRecord(value);
    case "array": return Array.isArray(value);
    case "null": return value === null;
    case "number": return typeof value === "number" && Number.isFinite(value);
    case "integer": return Number.isInteger(value);
    case "string": return typeof value === "string";
    case "boolean": return typeof value === "boolean";
    case undefined: return true;
  }
}

function validate(node: Schema, value: unknown, path: string): void {
  if (node.$ref !== undefined) {
    const definition = root.$defs[node.$ref.slice(refPrefix.length)];
    if (!node.$ref.startsWith(refPrefix) || !definition) throw new Error(`Unknown plan schema reference ${node.$ref}`);
    validate(definition, value, path);
    return;
  }
  if (node.anyOf) {
    let firstIssue: SmilePlanError | undefined;
    for (const candidate of node.anyOf) {
      try {
        validate(candidate, value, path);
        return;
      } catch (error: unknown) {
        if (!(error instanceof SmilePlanError)) throw error;
        firstIssue ??= error;
      }
    }
    throw firstIssue ?? new SmilePlanError(path, "Does not match any allowed value");
  }
  if (!typeMatches(node.type, value)) throw new SmilePlanError(path, `Expected ${node.type}`);
  if (node.const !== undefined && value !== node.const) {
    throw new SmilePlanError(path, `Expected "${node.const}"`);
  }
  if (node.enum && !node.enum.some((option) => option === value)) {
    throw new SmilePlanError(path, `Expected one of ${node.enum.join(", ")}`);
  }
  if (node.pattern && (typeof value !== "string" || !new RegExp(node.pattern, "u").test(value))) {
    throw new SmilePlanError(path, "Unexpected text format");
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new SmilePlanError(path, "Expected a finite number");
    if (node.minimum !== undefined && value < node.minimum) {
      throw new SmilePlanError(path, `Expected at least ${node.minimum}`);
    }
    if (node.maximum !== undefined && value > node.maximum) {
      throw new SmilePlanError(path, `Expected at most ${node.maximum}`);
    }
    if (node.exclusiveMinimum !== undefined && value <= node.exclusiveMinimum) {
      throw new SmilePlanError(path, `Expected more than ${node.exclusiveMinimum}`);
    }
  }
  if (Array.isArray(value)) {
    if (node.minItems !== undefined && value.length < node.minItems) {
      throw new SmilePlanError(path, `Expected at least ${node.minItems} entries`);
    }
    if (node.maxItems !== undefined && value.length > node.maxItems) {
      throw new SmilePlanError(path, `Expected at most ${node.maxItems} entries`);
    }
    const items = node.items;
    if (items) {
      for (let index = 0; index < value.length; index++) validate(items, value[index], at(path, index));
    }
  }
  if (isRecord(value)) {
    for (const key of node.required ?? []) {
      if (!Object.hasOwn(value, key)) throw new SmilePlanError(at(path, key), "Missing required property");
    }
    for (const [key, entry] of Object.entries(value)) {
      const childPath = at(path, key);
      if (node.propertyNames) validate(node.propertyNames, key, childPath);
      if (node.properties && Object.hasOwn(node.properties, key)) {
        validate(node.properties[key]!, entry, childPath);
      } else if (node.additionalProperties === false) {
        throw new SmilePlanError(childPath, "Unexpected property");
      } else if (node.additionalProperties) {
        validate(node.additionalProperties, entry, childPath);
      }
    }
  }
}

export function validatePlanStructure(value: unknown): void {
  validate(root, value, "");
}

export function validateSnapshotStructure(value: unknown): void {
  validate(root.$defs.snapshot, value, "");
}

/** Editor patches and imported documents use the same numeric contract. */
export function validAestheticTargets(value: unknown): boolean {
  try {
    validate({ $ref: "#/$defs/aestheticTargets" }, value, "/aestheticTargets");
    return isRecord(value) && (value.widthProfile !== "measured" || isRecord(value.measuredWidthsPx));
  } catch (error) {
    if (error instanceof SmilePlanError) return false;
    throw error;
  }
}
