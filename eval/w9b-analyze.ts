#!/usr/bin/env bun
/**
 * eval/w9b-analyze.ts — воспроизводимый анализатор confirmatory-результатов W9b.
 *
 * Вход: `comparison.json` v2 из `eval/results/w9b-confirm-*` (или явные
 * `--results <dir...>`). Один файл = один case × N повторов. Анализатор
 * группирует строки по model × case, считает средние по повторам, paired
 * Δ kit−baseline по case, bootstrap 95% CI (10k resamples по case, seed
 * 20261211), Wilcoxon signed-rank и effect size. H1/H2/H3 проверяются по
 * замороженным порогам prereg; v4-pro — secondary.
 *
 * Выход: `eval/results/w9b-analysis-<ts>/analysis.json` + `analysis.md`
 * (или `--out` / рядом с `--results`). Живые модели не запускаются.
 *
 * Примеры:
 *   bun eval/w9b-analyze.ts --dry --tag-prefix w9b-confirm
 *   bun eval/w9b-analyze.ts --tag-prefix w9b-confirm
 *   bun eval/w9b-analyze.ts --results eval/results/w9b-confirm-a eval/results/w9b-confirm-b
 */

import { existsSync } from "node:fs"
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { mdTable } from "./report"
import type { ComparisonRow, ConditionMetrics } from "./w9b"

const EVAL_DIR = import.meta.dir
const RESULTS_DIR = path.join(EVAL_DIR, "results")
const DEFAULT_TAG_PREFIX = "w9b-confirm"
const DEFAULT_SEED = 20261211
const DEFAULT_RESAMPLES = 10000
const H1_THRESHOLD = 0.1
const H2_THRESHOLD = 10
const H3_THRESHOLD = 0.5

export type Side = "kit" | "baseline"
export type HStatus = "pass" | "fail" | "insufficient"

interface Options {
  tagPrefix: string
  results: string[]
  out: string | null
  dry: boolean
  allowDuplicateRepeats: boolean
}

function usage(): never {
  console.log(
    [
      "bun eval/w9b-analyze.ts [options]",
      "  --tag-prefix <prefix>   префикс каталогов в eval/results (по умолчанию w9b-confirm)",
      "  --results <dir...>      явные каталоги/файлы comparison.json (через пробел или запятую)",
      "  --out <dir>             каталог анализа (по умолчанию eval/results/w9b-analysis-<ts>)",
      "  --allow-duplicate-repeats  одинаковый repeat из разных файлов — независимые сэмплы",
      "  --dry                   найти файлы и показать план, ничего не писать",
    ].join("\n"),
  )
  process.exit(1)
}

function parseArgs(argv: string[]): Options {
  const options: Options = {
    tagPrefix: DEFAULT_TAG_PREFIX,
    results: [],
    out: null,
    dry: false,
    allowDuplicateRepeats: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!
    const next = (): string => {
      const value = argv[i + 1]
      if (value === undefined) {
        console.error(`eval/w9b-analyze.ts: ${arg} требует значение`)
        usage()
      }
      i += 1
      return value
    }
    switch (arg) {
      case "--tag-prefix":
        options.tagPrefix = next()
        break
      case "--results": {
        const values: string[] = []
        while (i + 1 < argv.length && !argv[i + 1]!.startsWith("--")) {
          i += 1
          values.push(argv[i]!)
        }
        if (values.length === 0) {
          console.error("eval/w9b-analyze.ts: --results требует хотя бы один каталог")
          usage()
        }
        options.results.push(
          ...values
            .flatMap((value) => value.split(","))
            .map((value) => value.trim())
            .filter(Boolean),
        )
        break
      }
      case "--out":
        options.out = next()
        break
      case "--allow-duplicate-repeats":
        options.allowDuplicateRepeats = true
        break
      case "--dry":
        options.dry = true
        break
      default:
        console.error(`eval/w9b-analyze.ts: неизвестный аргумент "${arg}"`)
        usage()
    }
  }
  return options
}

function timestamp(): string {
  const now = new Date()
  const pad = (n: number): string => String(n).padStart(2, "0")
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  )
}

// ---------------------------------------------------------------------------
// Входные документы
// ---------------------------------------------------------------------------

export interface AnalysisIssue {
  path: string | null
  model?: string
  case?: string
  repeat?: number
  side?: Side | "file"
  reason: string
}

export interface ComparisonDoc {
  path: string
  tag: string
  model: string
  cases: string[]
  cleanCases: string[]
  repeats: number
  conditions: string[]
  rows: ComparisonRow[]
  isolation: Record<string, unknown> | null
  budgetExceeded: boolean
  /** `kit.plannedRuns`/`kit.executedRuns` из comparison.json, если записаны. */
  plannedRuns: number | null
  executedRuns: number | null
}

export interface LoadedDocs {
  docs: ComparisonDoc[]
  issues: AnalysisIssue[]
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}

function isNumberOrNull(value: unknown): value is number | null {
  return value === null || isFiniteNumber(value)
}

function isConditionMetrics(value: unknown): value is ConditionMetrics {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false
  const metric = value as Record<string, unknown>
  return (
    isNumberOrNull(metric.recall) &&
    isNumberOrNull(metric.recallMajor) &&
    isNumberOrNull(metric.costUsd) &&
    (metric.costKnown === undefined || typeof metric.costKnown === "boolean") &&
    isFiniteNumber(metric.durationMs) &&
    typeof metric.valid === "boolean" &&
    isFiniteNumber(metric.findings) &&
    isNumberOrNull(metric.findingsMajor) &&
    isNumberOrNull(metric.falsePositives) &&
    typeof metric.filesModified === "boolean"
  )
}

function isComparisonRow(value: unknown): value is ComparisonRow {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false
  const row = value as Record<string, unknown>
  return (
    typeof row.case === "string" &&
    isFiniteNumber(row.repeat) &&
    typeof row.clean === "boolean" &&
    (row.kit === null || isConditionMetrics(row.kit)) &&
    (row.baseline === null || isConditionMetrics(row.baseline))
  )
}

function stringArray(value: unknown): string[] | null {
  return Array.isArray(value) && value.every((item) => typeof item === "string") ? [...value] : null
}

function parseComparisonDoc(text: string, file: string): { doc: ComparisonDoc } | { issue: AnalysisIssue } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (error) {
    return { issue: { path: file, side: "file", reason: `invalid JSON: ${(error as Error).message}` } }
  }
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return { issue: { path: file, side: "file", reason: "comparison.json is not an object" } }
  }
  const doc = raw as Record<string, unknown>
  if (doc.version !== 2) {
    return { issue: { path: file, side: "file", reason: `unsupported version ${String(doc.version)} (expected 2)` } }
  }
  if (typeof doc.model !== "string" || doc.model === "") {
    return { issue: { path: file, side: "file", reason: "missing model" } }
  }
  const cases = stringArray(doc.cases)
  if (cases === null || cases.length === 0) {
    return { issue: { path: file, side: "file", reason: "missing cases" } }
  }
  const comparison = doc.comparison
  if (
    comparison === null ||
    typeof comparison !== "object" ||
    !Array.isArray((comparison as Record<string, unknown>).rows)
  ) {
    return { issue: { path: file, side: "file", reason: "missing comparison.rows" } }
  }
  const rows: ComparisonRow[] = []
  for (const value of (comparison as Record<string, unknown>).rows as unknown[]) {
    if (!isComparisonRow(value)) {
      return { issue: { path: file, side: "file", reason: "malformed comparison row" } }
    }
    rows.push(value)
  }
  if (rows.length === 0) return { issue: { path: file, side: "file", reason: "empty comparison rows" } }
  const cleanCases = stringArray(doc.cleanCases) ?? rows.filter((row) => row.clean).map((row) => row.case)
  const kit =
    doc.kit !== null && typeof doc.kit === "object" && !Array.isArray(doc.kit)
      ? (doc.kit as Record<string, unknown>)
      : null
  return {
    doc: {
      path: file,
      tag: typeof doc.tag === "string" ? doc.tag : "",
      model: doc.model,
      cases: [...new Set([...cases, ...rows.map((row) => row.case)])],
      cleanCases: [...new Set(cleanCases)],
      repeats: isFiniteNumber(doc.repeats) ? doc.repeats : rows.length,
      conditions: stringArray(doc.conditions) ?? [],
      rows,
      isolation:
        doc.isolation !== null && typeof doc.isolation === "object" && !Array.isArray(doc.isolation)
          ? (doc.isolation as Record<string, unknown>)
          : null,
      budgetExceeded: doc.budgetExceeded === true,
      plannedRuns: isFiniteNumber(kit?.plannedRuns) ? kit.plannedRuns : null,
      executedRuns: isFiniteNumber(kit?.executedRuns) ? kit.executedRuns : null,
    },
  }
}

function candidateComparisonFile(target: string): string {
  const resolved = path.resolve(target)
  return resolved.toLowerCase().endsWith(".json") ? resolved : path.join(resolved, "comparison.json")
}

/** Найти comparison.json: по префиксу каталогов или по явным `--results`. */
export async function resolveComparisonPaths(input: {
  tagPrefix?: string
  results?: readonly string[]
}): Promise<string[]> {
  const files = new Set<string>()
  if (input.results !== undefined && input.results.length > 0) {
    for (const result of input.results) files.add(candidateComparisonFile(result))
  } else {
    const prefix = (input.tagPrefix ?? DEFAULT_TAG_PREFIX).replace(/\*+$/, "")
    for (const entry of await readdir(RESULTS_DIR, { withFileTypes: true })) {
      // Run-id фикс перенёс тег внутрь имени: `w9b-<ts>-<tag>-<case>`.
      // Поэтому ищем prefix в любом месте имени, но только там, где есть comparison.json.
      if (!entry.isDirectory() || !entry.name.includes(prefix)) continue
      const file = path.join(RESULTS_DIR, entry.name, "comparison.json")
      if (existsSync(file)) files.add(file)
    }
  }
  return [...files].sort()
}

/** Прочитать и провалидировать документы; битые файлы попадают в issues. */
export async function loadComparisonDocs(paths: readonly string[]): Promise<LoadedDocs> {
  const docs: ComparisonDoc[] = []
  const issues: AnalysisIssue[] = []
  for (const file of paths) {
    if (!existsSync(file)) {
      issues.push({ path: file, side: "file", reason: "comparison.json not found" })
      continue
    }
    const parsed = parseComparisonDoc(await readFile(file, "utf8"), file)
    if ("issue" in parsed) issues.push(parsed.issue)
    else docs.push(parsed.doc)
  }
  return { docs, issues }
}

// ---------------------------------------------------------------------------
// Статистика
// ---------------------------------------------------------------------------

export interface BootstrapCI {
  mean: number
  low: number
  high: number
  resamples: number
  seed: number
}

function mulberry32(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function mean(values: readonly number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length
}

export function sampleSd(values: readonly number[]): number | null {
  if (values.length < 2) return null
  const average = mean(values)
  return Math.sqrt(values.reduce((sum, value) => sum + (value - average) ** 2, 0) / (values.length - 1))
}

/** Cohen's dz: mean Δ / sd Δ; sd=0 или n<2 — undefined. */
export function effectSize(values: readonly number[]): number | null {
  const sd = sampleSd(values)
  return sd === null || sd === 0 ? null : mean(values) / sd
}

function quantile(sorted: readonly number[], q: number): number {
  if (sorted.length === 0) return Number.NaN
  const position = (sorted.length - 1) * q
  const low = Math.floor(position)
  const high = Math.ceil(position)
  return sorted[low]! + (sorted[high]! - sorted[low]!) * (position - low)
}

export interface SpreadStats {
  n: number
  min: number | null
  q1: number | null
  median: number | null
  q3: number | null
  max: number | null
  iqr: number | null
}

/** H4: разброс значений (min/Q1/median/Q3/max/IQR); пустой вход — null. */
export function spreadStats(values: readonly number[]): SpreadStats {
  const finite = values.filter((value) => Number.isFinite(value)).sort((left, right) => left - right)
  if (finite.length === 0) {
    return { n: 0, min: null, q1: null, median: null, q3: null, max: null, iqr: null }
  }
  const q1 = quantile(finite, 0.25)
  const q3 = quantile(finite, 0.75)
  return {
    n: finite.length,
    min: finite[0]!,
    q1,
    median: quantile(finite, 0.5),
    q3,
    max: finite[finite.length - 1]!,
    iqr: q3 - q1,
  }
}

/** Bootstrap 95% CI среднего по case; детерминированный mulberry32(seed). */
export function bootstrapMeanCI(
  values: readonly number[],
  options: { resamples?: number; seed?: number } = {},
): BootstrapCI | null {
  if (values.length === 0) return null
  const resamples = options.resamples ?? DEFAULT_RESAMPLES
  const seed = options.seed ?? DEFAULT_SEED
  const random = mulberry32(seed)
  const means: number[] = []
  for (let i = 0; i < resamples; i += 1) {
    let sum = 0
    for (let j = 0; j < values.length; j += 1) sum += values[Math.floor(random() * values.length)]!
    means.push(sum / values.length)
  }
  means.sort((left, right) => left - right)
  return {
    mean: mean(values),
    low: quantile(means, 0.025),
    high: quantile(means, 0.975),
    resamples,
    seed,
  }
}

export interface WilcoxonResult {
  n: number
  wPlus: number
  wMinus: number
  p: number
  method: "exact" | "normal"
}

function normalCdf(value: number): number {
  // Abramowitz & Stegun 7.1.26 для erf.
  const sign = value < 0 ? -1 : 1
  const x = Math.abs(value)
  const a1 = 0.254829592
  const a2 = -0.284496736
  const a3 = 1.421413741
  const a4 = -1.453152027
  const a5 = 1.061405429
  const p = 0.3275911
  const t = 1 / (1 + p * x)
  const erf = 1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-x * x)
  return 0.5 * (1 + erf * sign)
}

/**
 * Wilcoxon signed-rank, two-sided: exact перебор знаков для n ≤ 10, иначе
 * normal approximation с continuity correction. Нулевые Δ исключаются.
 */
export function wilcoxonSignedRank(values: readonly number[]): WilcoxonResult {
  const deltas = values.filter((value) => Number.isFinite(value) && value !== 0)
  const n = deltas.length
  if (n === 0) return { n: 0, wPlus: 0, wMinus: 0, p: 1, method: "exact" }
  const ranked = deltas
    .map((value) => ({ absolute: Math.abs(value), sign: Math.sign(value) }))
    .sort((left, right) => left.absolute - right.absolute)
  const ranks = new Array<number>(n).fill(0)
  for (let i = 0; i < n; ) {
    let j = i
    while (j + 1 < n && ranked[j + 1]!.absolute === ranked[i]!.absolute) j += 1
    const averageRank = (i + 1 + (j + 1)) / 2
    for (let k = i; k <= j; k += 1) ranks[k] = averageRank
    i = j + 1
  }
  let wPlus = 0
  let wMinus = 0
  for (let i = 0; i < n; i += 1) {
    if (ranked[i]!.sign > 0) wPlus += ranks[i]!
    else wMinus += ranks[i]!
  }
  if (n <= 10) {
    const total = 2 ** n
    let lessOrEqual = 0
    let greaterOrEqual = 0
    for (let mask = 0; mask < total; mask += 1) {
      let sum = 0
      for (let i = 0; i < n; i += 1) if (mask & (1 << i)) sum += ranks[i]!
      if (sum <= wPlus) lessOrEqual += 1
      if (sum >= wPlus) greaterOrEqual += 1
    }
    const p = Math.min(1, (2 * Math.min(lessOrEqual, greaterOrEqual)) / total)
    return { n, wPlus, wMinus, p, method: "exact" }
  }
  const expected = (n * (n + 1)) / 4
  const sd = Math.sqrt((n * (n + 1) * (2 * n + 1)) / 24)
  const z = Math.max(0, (Math.abs(wPlus - expected) - 0.5) / sd)
  const p = Math.min(1, 2 * (1 - normalCdf(z)))
  return { n, wPlus, wMinus, p, method: "normal" }
}

export interface H1Result {
  id: "H1"
  status: HStatus
  n: number
  threshold: number
  meanDelta: number | null
  ci: BootstrapCI | null
  wilcoxon: WilcoxonResult | null
  effectSize: number | null
  reason: string
}

export function h1Verdict(deltas: readonly number[]): H1Result {
  const values = deltas.filter((value) => Number.isFinite(value))
  if (values.length === 0) {
    return {
      id: "H1",
      status: "insufficient",
      n: 0,
      threshold: H1_THRESHOLD,
      meanDelta: null,
      ci: null,
      wilcoxon: null,
      effectSize: null,
      reason: "нет defect-кейсов с парным Δ recall",
    }
  }
  const average = mean(values)
  const ci = bootstrapMeanCI(values)
  const wilcoxon = wilcoxonSignedRank(values)
  const pass = average >= H1_THRESHOLD && ci !== null && ci.low > 0
  return {
    id: "H1",
    status: pass ? "pass" : "fail",
    n: values.length,
    threshold: H1_THRESHOLD,
    meanDelta: average,
    ci,
    wilcoxon,
    effectSize: effectSize(values),
    reason: pass
      ? `Δ recall ${average.toFixed(3)} ≥ ${H1_THRESHOLD} и CI low ${ci.low.toFixed(3)} > 0`
      : `Δ recall ${average.toFixed(3)} (нужно ≥ ${H1_THRESHOLD}) или CI включает 0`,
  }
}

export interface H2Result {
  id: "H2"
  status: HStatus
  n: number
  threshold: number
  kitMeanCost: number | null
  baselineMeanCost: number | null
  overhead: number | null
  reason: string
}

export function h2Verdict(kitCosts: readonly number[], baselineCosts: readonly number[]): H2Result {
  const n = Math.min(kitCosts.length, baselineCosts.length)
  if (n === 0) {
    return {
      id: "H2",
      status: "insufficient",
      n: 0,
      threshold: H2_THRESHOLD,
      kitMeanCost: null,
      baselineMeanCost: null,
      overhead: null,
      reason: "нет парных cost-кейсов",
    }
  }
  const kitMean = mean(kitCosts.slice(0, n))
  const baseMean = mean(baselineCosts.slice(0, n))
  if (baseMean <= 0) {
    return {
      id: "H2",
      status: "insufficient",
      n,
      threshold: H2_THRESHOLD,
      kitMeanCost: kitMean,
      baselineMeanCost: baseMean,
      overhead: null,
      reason: "baseline cost = 0, overhead не определён",
    }
  }
  const overhead = kitMean / baseMean
  return {
    id: "H2",
    status: overhead <= H2_THRESHOLD ? "pass" : "fail",
    n,
    threshold: H2_THRESHOLD,
    kitMeanCost: kitMean,
    baselineMeanCost: baseMean,
    overhead,
    reason: `overhead ${overhead.toFixed(2)}× (порог ≤ ${H2_THRESHOLD}×)`,
  }
}

export interface H3Result {
  id: "H3"
  status: HStatus
  n: number
  threshold: number
  kitMeanFp: number | null
  baselineMeanFp: number | null
  allowedMax: number | null
  meanDelta: number | null
  ci: BootstrapCI | null
  wilcoxon: WilcoxonResult | null
  effectSize: number | null
  reason: string
}

export function h3Verdict(kitFp: readonly number[], baselineFp: readonly number[]): H3Result {
  const n = Math.min(kitFp.length, baselineFp.length)
  if (n === 0) {
    return {
      id: "H3",
      status: "insufficient",
      n: 0,
      threshold: H3_THRESHOLD,
      kitMeanFp: null,
      baselineMeanFp: null,
      allowedMax: null,
      meanDelta: null,
      ci: null,
      wilcoxon: null,
      effectSize: null,
      reason: "нет clean-кейсов с парным FP",
    }
  }
  const deltas = kitFp.slice(0, n).map((value, index) => value - baselineFp[index]!)
  const kitMean = mean(kitFp.slice(0, n))
  const baseMean = mean(baselineFp.slice(0, n))
  const allowed = baseMean + H3_THRESHOLD
  return {
    id: "H3",
    status: kitMean <= allowed ? "pass" : "fail",
    n,
    threshold: H3_THRESHOLD,
    kitMeanFp: kitMean,
    baselineMeanFp: baseMean,
    allowedMax: allowed,
    meanDelta: mean(deltas),
    ci: bootstrapMeanCI(deltas),
    wilcoxon: wilcoxonSignedRank(deltas),
    effectSize: effectSize(deltas),
    reason: `FP kit ${kitMean.toFixed(2)} vs allowed ${allowed.toFixed(2)} (base ${baseMean.toFixed(2)} + ${H3_THRESHOLD})`,
  }
}

// ---------------------------------------------------------------------------
// Группировка и средние
// ---------------------------------------------------------------------------

export function modelLabel(model: string): string {
  const normalized = model.toLowerCase()
  if (normalized.includes("v4-pro")) return "v4-pro"
  if (normalized.includes("flash")) return "flash"
  return model
}

export interface MeanMetrics {
  n: number
  recall: number | null
  recallMajor: number | null
  costUsd: number | null
  durationMs: number | null
  findings: number | null
  findingsMajor: number | null
  falsePositives: number | null
}

export interface CaseDelta {
  n: number
  recall: number | null
  recallMajor: number | null
  costUsd: number | null
  durationMs: number | null
  findings: number | null
  findingsMajor: number | null
  falsePositives: number | null
}

export interface CaseAnalysis {
  model: string
  modelLabel: string
  case: string
  clean: boolean
  files: string[]
  /** Число сэмплов (не повторов-как-ключей). */
  cells: number
  /** `r<repeat>#<sample>`: sample — внутренний индекс независимого прогона. */
  sampleLabels: string[]
  kit: MeanMetrics
  baseline: MeanMetrics
  delta: CaseDelta | null
  invalid: AnalysisIssue[]
}

export interface H0Result {
  status: Exclude<HStatus, "insufficient">
  files: number
  failures: string[]
  reason: string
}

export interface H4Result {
  /** Разброс sample-level Δ recall по defect-сэмплам. */
  defect: SpreadStats
  /** Разброс sample-level Δ falsePositives по clean-сэмплам. */
  clean: SpreadStats
}

export interface ModelAnalysis {
  model: string
  label: string
  primary: boolean
  files: string[]
  cases: CaseAnalysis[]
  samples: { cells: number; kit: number; baseline: number }
  h0: H0Result
  h1: H1Result
  h2: H2Result
  h3: H3Result
  h4: H4Result
}

export interface Analysis {
  schema: "w9b-analysis/v1"
  generatedAt: string
  tagPrefix: string
  seed: number
  resamples: number
  thresholds: { h1: number; h2: number; h3: number }
  allowDuplicateRepeats: boolean
  files: { path: string; tag: string; model: string; label: string; cases: string[]; repeats: number }[]
  models: ModelAnalysis[]
  invalid: AnalysisIssue[]
}

function round6(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000
}

function meanOrNull(values: readonly (number | null)[]): number | null {
  const finite = values.filter((value): value is number => typeof value === "number" && Number.isFinite(value))
  return finite.length === 0 ? null : round6(mean(finite))
}

function metricInvalid(metric: ConditionMetrics, clean: boolean): string | null {
  if (!metric.valid) return "reportValid=false"
  if (clean && metric.findingsMajor === null) return "clean без findingsMajor (FP неизвестен)"
  if (!clean && metric.recall === null) return "defect без recall"
  // Неизвестная стоимость не делает recall/FP-клетку невалидной: из H2 и
  // средних cost она исключается отдельно (costUsd === null).
  if (metric.costUsd !== null && !Number.isFinite(metric.costUsd)) return "costUsd не число"
  return null
}

function sideMeans(metrics: readonly ConditionMetrics[]): MeanMetrics {
  return {
    n: metrics.length,
    recall: meanOrNull(metrics.map((metric) => metric.recall)),
    recallMajor: meanOrNull(metrics.map((metric) => metric.recallMajor)),
    costUsd: meanOrNull(metrics.map((metric) => metric.costUsd)),
    durationMs: meanOrNull(metrics.map((metric) => metric.durationMs)),
    findings: meanOrNull(metrics.map((metric) => metric.findings)),
    findingsMajor: meanOrNull(metrics.map((metric) => metric.findingsMajor)),
    falsePositives: meanOrNull(metrics.map((metric) => metric.falsePositives)),
  }
}

function difference(left: number | null, right: number | null): number | null {
  return left === null || right === null ? null : round6(left - right)
}

function caseDelta(kit: MeanMetrics, baseline: MeanMetrics, clean: boolean): CaseDelta {
  return {
    n: Math.min(kit.n, baseline.n),
    recall: clean ? null : difference(kit.recall, baseline.recall),
    recallMajor: clean ? null : difference(kit.recallMajor, baseline.recallMajor),
    costUsd: difference(kit.costUsd, baseline.costUsd),
    durationMs: difference(kit.durationMs, baseline.durationMs),
    findings: difference(kit.findings, baseline.findings),
    findingsMajor: difference(kit.findingsMajor, baseline.findingsMajor),
    falsePositives: clean ? difference(kit.falsePositives, baseline.falsePositives) : null,
  }
}

interface RepeatCell {
  path: string
  /** Физический repeat из comparison.json (не меняется). */
  repeat: number
  /** Внутренний индекс независимого сэмпла в пределах case. */
  sample: number
  clean: boolean
  kit: ConditionMetrics | null
  baseline: ConditionMetrics | null
}

function groupRepeats(
  rows: readonly ComparisonRow[],
  pathByCase: ReadonlyMap<string, string[]>,
  model: string,
  allowDuplicateRepeats: boolean,
): { cells: RepeatCell[]; issues: AnalysisIssue[] } {
  if (allowDuplicateRepeats) {
    return {
      cells: rows.map((row, index) => ({
        path: pathByCase.get(row.case)?.[0] ?? "",
        repeat: row.repeat,
        sample: index + 1,
        clean: row.clean,
        kit: row.kit,
        baseline: row.baseline,
      })),
      issues: [],
    }
  }
  const byRepeat = new Map<number, RepeatCell>()
  const issues: AnalysisIssue[] = []
  for (const row of rows) {
    const path = pathByCase.get(row.case)?.[0] ?? null
    if (byRepeat.has(row.repeat)) {
      issues.push({
        path,
        model,
        case: row.case,
        repeat: row.repeat,
        side: "file",
        reason: "duplicate repeat ignored (first document wins)",
      })
      continue
    }
    byRepeat.set(row.repeat, {
      path: path ?? "",
      repeat: row.repeat,
      sample: row.repeat,
      clean: row.clean,
      kit: row.kit,
      baseline: row.baseline,
    })
  }
  return { cells: [...byRepeat.values()].sort((left, right) => left.sample - right.sample), issues }
}

function analyzeCase(
  model: string,
  caseId: string,
  clean: boolean,
  files: string[],
  cells: readonly RepeatCell[],
): CaseAnalysis {
  const invalid: AnalysisIssue[] = []
  const kitValid: ConditionMetrics[] = []
  const baselineValid: ConditionMetrics[] = []
  for (const cell of cells) {
    const metricBySide: { side: Side; metric: ConditionMetrics | null }[] = [
      { side: "kit", metric: cell.kit },
      { side: "baseline", metric: cell.baseline },
    ]
    for (const { side, metric } of metricBySide) {
      if (metric === null) {
        invalid.push({
          path: cell.path,
          model,
          case: caseId,
          repeat: cell.repeat,
          side,
          reason: "missing metrics",
        })
        continue
      }
      const reason = metricInvalid(metric, clean)
      if (reason !== null) {
        invalid.push({ path: cell.path, model, case: caseId, repeat: cell.repeat, side, reason })
        continue
      }
      if (side === "kit") kitValid.push(metric)
      else baselineValid.push(metric)
    }
  }
  const kit = sideMeans(kitValid)
  const baseline = sideMeans(baselineValid)
  const complete = kit.n > 0 && baseline.n > 0
  return {
    model,
    modelLabel: modelLabel(model),
    case: caseId,
    clean,
    files,
    cells: cells.length,
    sampleLabels: cells.map((cell) => `r${cell.repeat}#${cell.sample}`),
    kit,
    baseline,
    delta: complete ? caseDelta(kit, baseline, clean) : null,
    invalid,
  }
}

function h0Audit(docs: readonly ComparisonDoc[]): H0Result {
  const failures: string[] = []
  for (const doc of docs) {
    const prefix = `${path.basename(path.dirname(doc.path))}: `
    if (doc.budgetExceeded) failures.push(`${prefix}budgetExceeded=true`)
    if (!doc.conditions.includes("kit") || !doc.conditions.includes("baseline")) {
      failures.push(`${prefix}conditions=${doc.conditions.join(",") || "?"}`)
    }
    // Полнота плана: строки comparison.rows — по одной на (кейс, повтор).
    const expectedCells = doc.repeats * doc.cases.length
    if (doc.rows.length !== expectedCells) {
      failures.push(`${prefix}rows=${doc.rows.length} != planned cells=${expectedCells}`)
    }
    const isolation = doc.isolation
    const baseline = isolation?.baseline as Record<string, unknown> | undefined
    if (
      baseline === undefined ||
      !isFiniteNumber(baseline.runs) ||
      baseline.runs <= 0 ||
      !isFiniteNumber(baseline.isolatedRuns) ||
      baseline.runs !== baseline.isolatedRuns
    ) {
      failures.push(`${prefix}baseline isolation incomplete`)
    } else if (baseline.runs !== expectedCells) {
      failures.push(`${prefix}baseline.runs=${baseline.runs} != planned cells=${expectedCells}`)
    }
    // kit.plannedRuns/executedRuns — role-level; при наличии требуем полного
    // выполнения: executed < planned означало бы пропущенные ячейки/роли.
    if (doc.plannedRuns !== null && doc.executedRuns !== null) {
      if (doc.executedRuns !== doc.plannedRuns) {
        failures.push(`${prefix}kit runs ${doc.executedRuns}/${doc.plannedRuns}`)
      }
      const rolesPerCell = expectedCells > 0 ? doc.plannedRuns / expectedCells : 0
      if (!Number.isInteger(rolesPerCell) || rolesPerCell < 1) {
        failures.push(`${prefix}kit plannedRuns=${doc.plannedRuns} inconsistent with cells=${expectedCells}`)
      }
    }
    const kit = isolation?.kit as Record<string, unknown> | undefined
    if (kit === undefined || typeof kit.pluginRef !== "string" || kit.pluginRef === "") {
      failures.push(`${prefix}kit pluginRef missing`)
    }
    for (const row of doc.rows) {
      if (row.kit?.filesModified === true || row.baseline?.filesModified === true) {
        failures.push(`${prefix}${row.case}: filesModified=true`)
      }
    }
  }
  return {
    status: failures.length === 0 ? "pass" : "fail",
    files: docs.length,
    failures,
    reason: failures.length === 0 ? "изоляция подтверждена" : `${failures.length} нарушений H0`,
  }
}

/** Построить анализ по уже загруженным документам. */
interface GroupedCase {
  clean: boolean
  files: string[]
  cells: RepeatCell[]
}

/** H4 по всем валидным сэмплам: Δ recall (defect) и Δ FP (clean). */
function h4FromCases(caseMap: ReadonlyMap<string, GroupedCase>): H4Result {
  const recallDeltas: number[] = []
  const fpDeltas: number[] = []
  for (const entry of caseMap.values()) {
    for (const cell of entry.cells) {
      if (cell.kit === null || cell.baseline === null) continue
      if (metricInvalid(cell.kit, entry.clean) !== null || metricInvalid(cell.baseline, entry.clean) !== null) continue
      if (entry.clean) {
        if (cell.kit.findingsMajor !== null && cell.baseline.findingsMajor !== null) {
          fpDeltas.push(cell.kit.findingsMajor - cell.baseline.findingsMajor)
        }
      } else if (cell.kit.recall !== null && cell.baseline.recall !== null) {
        recallDeltas.push(cell.kit.recall - cell.baseline.recall)
      }
    }
  }
  return { defect: spreadStats(recallDeltas), clean: spreadStats(fpDeltas) }
}

export interface AnalyzeOptions {
  /** Одинаковый repeat из разных документов — независимые сэмплы, не дубликаты. */
  allowDuplicateRepeats?: boolean
}

export function analyzeComparisons(
  docs: readonly ComparisonDoc[],
  initialIssues: readonly AnalysisIssue[] = [],
  options: AnalyzeOptions = {},
): Analysis {
  const allowDuplicateRepeats = options.allowDuplicateRepeats === true
  const issues: AnalysisIssue[] = [...initialIssues]
  const grouped = new Map<string, Map<string, GroupedCase>>()
  for (const doc of docs) {
    const filesByCase = new Map<string, string[]>()
    for (const row of doc.rows) {
      const files = filesByCase.get(row.case) ?? []
      files.push(doc.path)
      filesByCase.set(row.case, files)
    }
    for (const caseId of doc.cases) {
      const rows = doc.rows.filter((row) => row.case === caseId)
      if (rows.length === 0) continue
      const present = new Set(rows.map((row) => row.repeat))
      for (let repeat = 1; repeat <= doc.repeats; repeat += 1) {
        if (!present.has(repeat)) {
          issues.push({
            path: doc.path,
            model: doc.model,
            case: caseId,
            repeat,
            side: "file",
            reason: "missing repeat",
          })
        }
      }
      const groupedRepeats = groupRepeats(rows, filesByCase, doc.model, allowDuplicateRepeats)
      issues.push(...groupedRepeats.issues)
      const caseMap: Map<string, GroupedCase> = grouped.get(doc.model) ?? new Map()
      grouped.set(doc.model, caseMap)
      const existing = caseMap.get(caseId)
      if (existing === undefined) {
        caseMap.set(caseId, {
          clean: rows[0]!.clean,
          files: [doc.path],
          cells: groupedRepeats.cells,
        })
      } else {
        existing.files.push(doc.path)
        if (existing.clean !== rows[0]!.clean) {
          issues.push({
            path: doc.path,
            model: doc.model,
            case: caseId,
            side: "file",
            reason: "clean flag mismatch across documents",
          })
        }
        if (allowDuplicateRepeats) {
          existing.cells.push(...groupedRepeats.cells)
          existing.cells.forEach((cell, index) => {
            cell.sample = index + 1
          })
        } else {
          const repeats = new Set(existing.cells.map((cell) => cell.repeat))
          for (const cell of groupedRepeats.cells) {
            if (repeats.has(cell.repeat)) {
              issues.push({
                path: cell.path,
                model: doc.model,
                case: caseId,
                repeat: cell.repeat,
                side: "file",
                reason: "duplicate repeat ignored across documents",
              })
              continue
            }
            existing.cells.push(cell)
          }
          existing.cells.sort((left, right) => left.repeat - right.repeat)
        }
      }
    }
  }

  const models: ModelAnalysis[] = []
  for (const [model, caseMap] of grouped) {
    const docPaths = [...new Set([...caseMap.values()].flatMap((entry) => entry.files))]
    const modelDocs = docs.filter((doc) => doc.model === model)
    const cases = [...caseMap.entries()]
      .map(([caseId, entry]) => analyzeCase(model, caseId, entry.clean, [...new Set(entry.files)], entry.cells))
      .sort((left, right) => left.case.localeCompare(right.case))
    for (const caseAnalysis of cases) issues.push(...caseAnalysis.invalid)

    const defectCases = cases.filter(
      (entry): entry is CaseAnalysis & { delta: CaseDelta & { recall: number } } =>
        !entry.clean && entry.delta !== null && entry.delta.recall !== null,
    )
    const cleanCases = cases.filter(
      (entry): entry is CaseAnalysis & { delta: CaseDelta & { falsePositives: number } } =>
        entry.clean && entry.delta !== null && entry.delta.falsePositives !== null,
    )
    const costCases = cases.filter(
      (entry): entry is CaseAnalysis & { delta: CaseDelta & { costUsd: number } } =>
        entry.delta !== null &&
        entry.delta.costUsd !== null &&
        entry.kit.costUsd !== null &&
        entry.baseline.costUsd !== null,
    )
    const h1 = h1Verdict(defectCases.map((entry) => entry.delta.recall))
    const h2 = h2Verdict(
      costCases.map((entry) => entry.kit.costUsd!),
      costCases.map((entry) => entry.baseline.costUsd!),
    )
    const h3 = h3Verdict(
      cleanCases.map((entry) => entry.kit.falsePositives!),
      cleanCases.map((entry) => entry.baseline.falsePositives!),
    )
    const samples = {
      cells: cases.reduce((sum, entry) => sum + entry.cells, 0),
      kit: cases.reduce((sum, entry) => sum + entry.kit.n, 0),
      baseline: cases.reduce((sum, entry) => sum + entry.baseline.n, 0),
    }
    models.push({
      model,
      label: modelLabel(model),
      primary: modelLabel(model) === "flash",
      files: docPaths.sort(),
      cases,
      samples,
      h0: h0Audit(modelDocs),
      h1,
      h2,
      h3,
      h4: h4FromCases(caseMap),
    })
  }
  models.sort((left, right) => {
    const rank = (label: string): number => (label === "flash" ? 0 : label === "v4-pro" ? 1 : 2)
    return rank(left.label) - rank(right.label) || left.model.localeCompare(right.model)
  })

  return {
    schema: "w9b-analysis/v1",
    generatedAt: new Date().toISOString(),
    tagPrefix: "",
    seed: DEFAULT_SEED,
    resamples: DEFAULT_RESAMPLES,
    thresholds: { h1: H1_THRESHOLD, h2: H2_THRESHOLD, h3: H3_THRESHOLD },
    allowDuplicateRepeats,
    files: docs
      .map((doc) => ({
        path: doc.path,
        tag: doc.tag,
        model: doc.model,
        label: modelLabel(doc.model),
        cases: doc.cases,
        repeats: doc.repeats,
      }))
      .sort((left, right) => left.path.localeCompare(right.path)),
    models,
    invalid: issues,
  }
}

// ---------------------------------------------------------------------------
// Отчёт
// ---------------------------------------------------------------------------

const DASH = "—"

function fmt(value: number | null | undefined, digits: number): string {
  return value === null || value === undefined || !Number.isFinite(value) ? DASH : value.toFixed(digits)
}

function fmtSigned(value: number | null | undefined, digits: number, prefix = ""): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return DASH
  return `${value >= 0 ? "+" : ""}${prefix}${value.toFixed(digits)}`
}

function fmtCI(ci: BootstrapCI | null): string {
  return ci === null ? DASH : `[${ci.low.toFixed(3)}; ${ci.high.toFixed(3)}]`
}

export function renderAnalysisReport(analysis: Analysis): string {
  const lines = [
    "# W9b confirmatory analysis",
    "",
    `- Сгенерировано: ${analysis.generatedAt}`,
    `- Файлов comparison.json: ${analysis.files.length}`,
    `- Bootstrap: ${analysis.resamples} resamples, seed ${analysis.seed}`,
    `- Дубликаты repeat: ${analysis.allowDuplicateRepeats ? "независимые сэмплы (r<repeat>#<sample>)" : "игнорируются (first document wins)"}`,
    `- Пороги: H1 Δrecall ≥ ${analysis.thresholds.h1}; H2 overhead ≤ ${analysis.thresholds.h2}×; H3 FP kit ≤ FP base + ${analysis.thresholds.h3}`,
    "",
    "## Overall",
    "",
    mdTable(
      [
        "model",
        "role",
        "files",
        "defect tasks",
        "clean tasks",
        "samples kit/base (cells)",
        "Δ recall",
        "95% CI",
        "Wilcoxon p",
        "effect",
        "Δ FP",
        "FP 95% CI",
        "FP p",
        "H4 recall IQR",
        "H4 FP IQR",
        "cost ×",
        "H1",
        "H2",
        "H3",
      ],
      analysis.models.map((model) => [
        model.model,
        model.primary ? "primary" : "secondary",
        String(model.files.length),
        String(model.h1.n),
        String(model.h3.n),
        `${model.samples.kit}/${model.samples.baseline} (${model.samples.cells})`,
        fmtSigned(model.h1.meanDelta, 3),
        fmtCI(model.h1.ci),
        fmt(model.h1.wilcoxon?.p ?? null, 4),
        fmtSigned(model.h1.effectSize, 2),
        fmtSigned(model.h3.meanDelta, 2),
        fmtCI(model.h3.ci),
        fmt(model.h3.wilcoxon?.p ?? null, 4),
        fmt(model.h4.defect.iqr, 2),
        fmt(model.h4.clean.iqr, 2),
        fmt(model.h2.overhead, 2),
        model.h1.status,
        model.h2.status,
        model.h3.status,
      ]),
    ),
    "",
  ]
  for (const model of analysis.models) {
    lines.push(`## ${model.model} (${model.primary ? "primary" : "secondary"})`, "")
    lines.push(
      `- H1: **${model.h1.status}** — ${model.h1.reason}; n=${model.h1.n}, CI ${fmtCI(model.h1.ci)}, Wilcoxon p=${fmt(model.h1.wilcoxon?.p ?? null, 4)}, effect ${fmtSigned(model.h1.effectSize, 2)}`,
      `- H2: **${model.h2.status}** — ${model.h2.reason}; n=${model.h2.n}`,
      `- H3: **${model.h3.status}** — ${model.h3.reason}; n=${model.h3.n}, Δ ${fmtSigned(model.h3.meanDelta, 2)}, CI ${fmtCI(model.h3.ci)}, Wilcoxon p=${fmt(model.h3.wilcoxon?.p ?? null, 4)}, effect ${fmtSigned(model.h3.effectSize, 2)}`,
      `- H4: defect Δ recall IQR ${fmt(model.h4.defect.iqr, 2)} [${fmt(model.h4.defect.min, 2)}; ${fmt(model.h4.defect.max, 2)}], n=${model.h4.defect.n}; clean Δ FP IQR ${fmt(model.h4.clean.iqr, 2)} [${fmt(model.h4.clean.min, 2)}; ${fmt(model.h4.clean.max, 2)}], n=${model.h4.clean.n}`,
      `- H0: **${model.h0.status}** — ${model.h0.reason}`,
      "",
      mdTable(
        [
          "case",
          "clean",
          "samples",
          "valid kit/base",
          "kit recall",
          "base recall",
          "Δ recall",
          "kit FP",
          "base FP",
          "Δ FP",
          "kit cost",
          "base cost",
          "Δ cost",
          "kit MAJOR",
          "base MAJOR",
          "kit findings",
          "base findings",
        ],
        model.cases.map((entry) => [
          entry.case,
          entry.clean ? "да" : "нет",
          entry.sampleLabels.join(", "),
          `${entry.kit.n}/${entry.baseline.n}`,
          fmt(entry.kit.recall, 2),
          fmt(entry.baseline.recall, 2),
          fmtSigned(entry.delta?.recall ?? null, 2),
          fmt(entry.kit.falsePositives, 0),
          fmt(entry.baseline.falsePositives, 0),
          fmtSigned(entry.delta?.falsePositives ?? null, 0),
          fmt(entry.kit.costUsd, 4),
          fmt(entry.baseline.costUsd, 4),
          fmtSigned(entry.delta?.costUsd ?? null, 4, "$"),
          fmt(entry.kit.recallMajor, 2),
          fmt(entry.baseline.recallMajor, 2),
          fmt(entry.kit.findings, 0),
          fmt(entry.baseline.findings, 0),
        ]),
      ),
      "",
    )
    if (model.h0.failures.length > 0) {
      lines.push("H0 failures:", ...model.h0.failures.map((failure) => `- ${failure}`), "")
    }
  }
  lines.push("## Исключённые записи", "")
  if (analysis.invalid.length === 0) lines.push("Нет.")
  else {
    for (const issue of analysis.invalid) {
      const where = [issue.model, issue.case, issue.repeat === undefined ? null : `r${issue.repeat}`, issue.side]
        .filter((value): value is string => typeof value === "string")
        .join(" / ")
      lines.push(`- ${where || issue.path || "file"}: ${issue.reason}`)
    }
  }
  lines.push(
    "",
    "Метрики: defect — recall/recallMajor, paired Δ по case; clean — falsePositives (MAJOR/BLOCKER), recall N/A.",
    "H1 — Δ recall ≥ 0.10 и bootstrap CI low > 0; H2 — mean kit cost / mean baseline cost ≤ 10×;",
    "H3 — mean FP kit ≤ mean FP baseline + 0.5; H4 — IQR/min/max по sample-level Δ. v4-pro — secondary.",
    analysis.allowDuplicateRepeats
      ? "Повторы с одинаковым repeat из разных comparison.json — независимые сэмплы (r1#1, r1#2, …); n задач не растёт."
      : "Повторы с одинаковым repeat из разных comparison.json игнорируются (first document wins); включите --allow-duplicate-repeats для независимых сэмплов.",
    "",
  )
  return lines.join("\n")
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

function defaultOut(options: Options, ts: string): string {
  if (options.out !== null) return path.resolve(options.out)
  if (options.results.length > 0)
    return path.join(path.dirname(path.resolve(options.results[0]!)), `w9b-analysis-${ts}`)
  return path.join(RESULTS_DIR, `w9b-analysis-${ts}`)
}

async function main(): Promise<void> {
  const options = parseArgs(Bun.argv.slice(2))
  const ts = timestamp()
  const out = defaultOut(options, ts)
  const paths = await resolveComparisonPaths({ tagPrefix: options.tagPrefix, results: options.results })
  console.log("eval/w9b-analyze.ts — confirmatory W9b")
  console.log(`  файлов:  ${paths.length}`)
  console.log(`  дубликаты repeat: ${options.allowDuplicateRepeats ? "независимые сэмплы" : "игнорируются"}`)
  console.log(`  выход:   ${out}${options.dry ? " (dry: не пишется)" : ""}`)
  for (const file of paths) console.log(`  - ${file}`)
  if (options.dry) {
    console.log("dry-run: анализ и запись не выполняются.")
    return
  }
  if (paths.length === 0) {
    console.error("eval/w9b-analyze.ts: comparison.json не найдены")
    process.exitCode = 1
    return
  }
  const loaded = await loadComparisonDocs(paths)
  for (const issue of loaded.issues) console.error(`  пропуск ${issue.path ?? "?"}: ${issue.reason}`)
  if (loaded.docs.length === 0) {
    console.error("eval/w9b-analyze.ts: нет валидных comparison.json v2")
    process.exitCode = 1
    return
  }
  const analysis = analyzeComparisons(loaded.docs, loaded.issues, {
    allowDuplicateRepeats: options.allowDuplicateRepeats,
  })
  analysis.tagPrefix = options.tagPrefix
  await mkdir(out, { recursive: true })
  await writeFile(path.join(out, "analysis.json"), JSON.stringify(analysis, null, 2), "utf8")
  await writeFile(path.join(out, "analysis.md"), renderAnalysisReport(analysis), "utf8")
  console.log(`  валидных файлов: ${loaded.docs.length}`)
  console.log(`  моделей: ${analysis.models.length}; исключённых записей: ${analysis.invalid.length}`)
  for (const model of analysis.models) {
    console.log(
      `  ${model.model}: H1=${model.h1.status} H2=${model.h2.status} H3=${model.h3.status} ` +
        `defect n=${model.h1.n}, clean n=${model.h3.n}`,
    )
  }
  console.log(`результаты: ${out}`)
}

if (import.meta.main) {
  try {
    await main()
  } catch (error) {
    console.error(`eval/w9b-analyze.ts: ${(error as Error).message}`)
    process.exitCode = 1
  }
}
