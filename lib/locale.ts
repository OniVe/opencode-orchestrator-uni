/**
 * locale — the kit's supported locales as a leaf module.
 *
 * The plugin entry (`index.ts`) resolves a locale from options/env and the
 * session guard renders its notes in it. Both sides need the `Locale` type, so
 * it lives here instead of `index.ts`: a library module must not import the
 * entry point (`session-budget` did exactly that for a type and would have
 * carried an import cycle into the extracted text module).
 */
export const SUPPORTED_LOCALES = ["ru", "en"] as const

export type Locale = (typeof SUPPORTED_LOCALES)[number]

/** Fallback when no locale is configured or detected. */
export const DEFAULT_LOCALE: Locale = "en"
