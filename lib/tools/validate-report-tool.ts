import { checkReport, type JsonSchemaNode } from "../report-schema"
import { asRecord, errorMessage } from "../util"
import { failure, json } from "./catalog"
import { DEFAULT_REPORT_MAX_BYTES, escapesRoot, outOfRoot, readReportFile, resolveRoot } from "./files"
import type { ReadSchemas } from "./read-schemas"
import type { RegisterAuditToolsOptions } from "./types"

export function createValidateReport({
  directory,
  readSchemas,
  options,
}: {
  readonly directory: string
  readonly readSchemas: ReadSchemas
  readonly options: RegisterAuditToolsOptions
}): (
  input: unknown,
  toolContext: { readonly signal: AbortSignal; readonly sessionID?: string },
) => Promise<{ content: string }> {
  const validateReport = async (
    input: unknown,
    toolContext: { readonly signal: AbortSignal; readonly sessionID?: string },
  ): Promise<{ content: string }> => {
    const record = asRecord(input)
    if (record === undefined) return failure("E_INPUT", "input must be an object ({text?} or {path?})")
    const { text, path: reportPath, schema: expectedSchema, allowOutside, max_bytes } = record
    if (text !== undefined && typeof text !== "string") return failure("E_INPUT", '"text" must be a string')
    if (reportPath !== undefined && typeof reportPath !== "string") return failure("E_INPUT", '"path" must be a string')
    if (expectedSchema !== undefined && typeof expectedSchema !== "string") {
      return failure("E_INPUT", '"schema" must be a string')
    }
    if (allowOutside !== undefined && typeof allowOutside !== "boolean") {
      return failure("E_INPUT", '"allowOutside" must be a boolean')
    }
    if (max_bytes !== undefined && (typeof max_bytes !== "number" || !Number.isFinite(max_bytes) || max_bytes <= 0)) {
      return failure("E_INPUT", '"max_bytes" must be a positive number')
    }
    if ((text === undefined) === (reportPath === undefined)) {
      return failure("E_INPUT", 'provide exactly one of "text" or "path"')
    }
    let schemas: Map<string, JsonSchemaNode> | undefined
    // One journal fact per validator answer; never the report text or a path.
    const recordValidation = async (
      schema: string,
      valid: boolean,
      code: string | undefined,
      errorCount: number,
      warningCount: number,
    ): Promise<void> => {
      if (options.journal === undefined) return
      if (typeof toolContext.sessionID !== "string" || toolContext.sessionID === "") return
      await options.journal.append(toolContext.sessionID, {
        kind: "validation",
        schema,
        valid,
        ...(code === undefined ? {} : { code }),
        errorCount,
        warningCount,
      })
    }
    // Preflight: an expected schema id is checked before the report file is read,
    // so a typo in the call is E_UNKNOWN_SCHEMA with the available ids, not a
    // misleading "cannot read" when the path is wrong too.
    if (expectedSchema !== undefined) {
      const loaded = await readSchemas()
      if (!(loaded instanceof Map)) return loaded
      schemas = loaded
      if (!schemas.has(expectedSchema)) {
        const refusal = checkReport("", { schemas, expectedSchema })
        await recordValidation(expectedSchema, false, refusal.code, 0, 0)
        return failure(refusal.code ?? "E_UNKNOWN_SCHEMA", refusal.message ?? "unknown schema", {
          schema: expectedSchema,
          available: refusal.available,
          hint: refusal.hint,
        })
      }
    }
    let source = text as string
    const maxBytes = (max_bytes as number | undefined) ?? DEFAULT_REPORT_MAX_BYTES
    if (reportPath !== undefined) {
      const absolute = resolveRoot(directory, reportPath)
      if (allowOutside !== true && (await escapesRoot(directory, absolute))) {
        return outOfRoot(reportPath, absolute, directory)
      }
      const read = await readReportFile(absolute, maxBytes)
      if (!read.ok) return read.refusal
      source = read.source
    } else {
      // The byte cap applies to inline text too, not only to a file: an agent can
      // paste an arbitrarily large report body and the validator must refuse it
      // with the same typed code instead of parsing it.
      const bytes = Buffer.byteLength(source, "utf8")
      if (bytes > maxBytes) {
        return failure("E_LIMIT_BYTES", `report text is ${bytes} bytes; limit ${maxBytes}`, { bytes, max: maxBytes })
      }
    }
    if (toolContext.signal.aborted) return failure("E_ABORTED", "validation aborted")
    if (schemas === undefined) {
      const loaded = await readSchemas()
      if (!(loaded instanceof Map)) return loaded
      schemas = loaded
    }
    let report: ReturnType<typeof checkReport>
    try {
      report = checkReport(source, { ...(expectedSchema === undefined ? {} : { expectedSchema }), schemas })
    } catch (error) {
      // `checkReport` is total by contract (it returns typed answers), but a
      // future validator defect must still surface as a typed refusal: the
      // public tool never throws.
      return failure("E_INTERNAL", `validate_report could not validate the report: ${errorMessage(error)}`)
    }
    await recordValidation(
      report.schema ?? expectedSchema ?? "unknown",
      report.valid,
      report.code,
      report.errors.length,
      report.warnings.length,
    )
    return json(report)
  }
  return validateReport
}
