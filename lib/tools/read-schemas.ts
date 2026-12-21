/**
 * tools/read-schemas — the per-call schema loader of validate_report/list_tools (re-reads on every call).
 */
import type { JsonSchemaNode } from "../report-schema"
import { errorMessage } from "../util"
import { failure } from "./catalog"
import { loadSchemas, SchemaIoError } from "./schema-registry"

export type ReadSchemas = () => Promise<Map<string, JsonSchemaNode> | { readonly content: string }>

export function createReadSchemas({ schemasDirectory }: { readonly schemasDirectory: string }): ReadSchemas {
  return async (): Promise<Map<string, JsonSchemaNode> | { readonly content: string }> => {
    try {
      return await loadSchemas(schemasDirectory)
    } catch (error) {
      if (error instanceof SchemaIoError) {
        return failure(error.code, error.message, {
          directory: error.directory,
          ...(error.file === undefined ? {} : { file: error.file }),
        })
      }
      return failure("E_SCHEMA_IO", `cannot load schemas from ${schemasDirectory}: ${errorMessage(error)}`, {
        directory: schemasDirectory,
      })
    }
  }
}
