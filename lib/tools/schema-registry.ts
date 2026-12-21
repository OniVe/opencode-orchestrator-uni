/**
 * tools/schema-registry — loading and validating the shipped SGR report schemas.
 */
import { readdir, readFile } from "node:fs/promises"
import path from "node:path"
import type { JsonSchemaNode } from "../report-schema"
import { asRecord, errorMessage } from "../util"
import { SCHEMAS_DIRECTORY } from "./catalog"

/** `{ id, schema, example? }` document shipped in `schemas/*.json`. */
export interface SchemaDocument {
  readonly id: string
  readonly schema: JsonSchemaNode
  readonly example?: unknown
}

/** One loaded schema: the validator node and its optional minimal example. */
export interface SchemaEntry {
  readonly schema: JsonSchemaNode
  readonly example?: unknown
}

/**
 * Typed failure of the schema registry (`schemas/*.json`): an unreadable
 * directory, an unreadable file, malformed JSON or a document of the wrong
 * shape. `loadSchemas` throws it on purpose — otherwise the plugin would
 * validate against a silently smaller registry — and the `validate_report`
 * executor converts it into an `E_SCHEMA_IO` refusal, so a caller always gets a
 * structured code plus the directory/file instead of a raw IO/parse exception.
 */
export class SchemaIoError extends Error {
  readonly code = "E_SCHEMA_IO"
  readonly directory: string
  readonly file: string | undefined

  constructor(message: string, directory: string, file?: string) {
    super(message)
    this.name = "SchemaIoError"
    this.directory = directory
    this.file = file
  }
}

/**
 * Read every `schemas/*.json` file into an id → `{schema, example}` map. Files
 * are read in sorted order; a malformed document throws a `SchemaIoError`
 * (fail-closed, typed). The example is optional at the loader level and checked
 * by the test suite (every shipped example must validate against its schema).
 */
export async function loadSchemaRegistry(directory: string = SCHEMAS_DIRECTORY): Promise<Map<string, SchemaEntry>> {
  let names: string[]
  try {
    const entries = await readdir(directory, { withFileTypes: true })
    names = entries
      .filter((entry) => entry.isFile() && entry.name.endsWith(".json"))
      .map((entry) => entry.name)
      .sort()
  } catch (error) {
    throw new SchemaIoError(`cannot read schemas directory ${directory}: ${errorMessage(error)}`, directory)
  }
  const schemas = new Map<string, SchemaEntry>()
  for (const file of names) {
    const absolute = path.join(directory, file)
    let source: string
    try {
      source = await readFile(absolute, "utf8")
    } catch (error) {
      throw new SchemaIoError(`cannot read schemas/${file} (${absolute}): ${errorMessage(error)}`, directory, absolute)
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(source)
    } catch (error) {
      throw new SchemaIoError(
        `schemas/${file} (${absolute}) is not valid JSON: ${errorMessage(error)}`,
        directory,
        absolute,
      )
    }
    const document = asRecord(parsed) as Partial<SchemaDocument> | undefined
    const id = document?.id
    const schema = document?.schema
    if (typeof id !== "string" || typeof schema !== "object" || schema === null) {
      throw new SchemaIoError(
        `schemas/${file} (${absolute}): expected { id: string, schema: object, example?: any }`,
        directory,
        absolute,
      )
    }
    schemas.set(id, {
      schema: schema as JsonSchemaNode,
      ...(document?.example === undefined ? {} : { example: document.example }),
    })
  }
  return schemas
}

/** Validator-facing view of the registry; the examples stay in `loadSchemaRegistry`. */
export async function loadSchemas(directory: string = SCHEMAS_DIRECTORY): Promise<Map<string, JsonSchemaNode>> {
  const registry = await loadSchemaRegistry(directory)
  return new Map([...registry].map(([id, entry]) => [id, entry.schema]))
}
