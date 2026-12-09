/**
 * storage-keys — path-safe encoding of a host-provided session id inside a
 * plugin storage key.
 *
 * `ctx.storage` is a host API: some builds back it with a filesystem path, so a
 * session id that contains `/`, `\` or `..` must not be concatenated into a key
 * verbatim (it could address a document outside the plugin's namespace). The
 * encoder keeps the ids seen from real hosts (`ses_…`, alphanumerics, `_`, `-`)
 * byte-identical and percent-encodes everything else, `%` included. Because a
 * literal `%` is itself escaped, the untruncated mapping is injective: two ids
 * whose encoded forms fit under the cap can never produce the same key.
 * Well-formed Unicode is encoded as its UTF-8 bytes; an unpaired surrogate code
 * unit has no UTF-8 form, so it is written as `%uXXXX` instead of the U+FFFD
 * replacement byte that would make `\uD800` and `\uD801` share one key.
 *
 * A very long id is bounded: the encoded head plus a short SHA-256 digest of the
 * full encoded value keeps the key under the cap. The truncated form starts with
 * `~`, a character the encoder never emits for an id, so a bounded key cannot
 * alias any untruncated key and re-encoding it yields a different key; two long
 * ids still differ unless their heads and 64-bit digests collide.
 */

import { createHash } from "node:crypto"

/** Characters kept verbatim: real session ids use these; `.` and `/` are not safe in a path segment. */
const SAFE = /^[A-Za-z0-9_-]$/

/** Longest encoded id kept as-is (characters); longer ids are truncated plus a digest. */
export const MAX_ENCODED_SESSION_ID = 400

/** Leading marker of a truncated key; outside the safe alphabet, so encoding an id never emits it. */
const TRUNCATED_MARKER = "~"

/**
 * Encode one session id as a single path-safe key segment.
 *
 * - safe ASCII characters (`A-Z a-z 0-9 _ -`) stay as they are;
 * - every other character (including `.`, `/`, `\`, `%`, Unicode) is UTF-8
 *   percent-encoded byte by byte;
 * - an unpaired surrogate code unit is written as `%uXXXX` (uppercase hex), so
 *   distinct halves stay distinct without conflicting with `%XX` byte escapes;
 * - an encoded value above `MAX_ENCODED_SESSION_ID` is cut to fit, prefixed with
 *   `~` and suffixed with `-<16 hex chars of sha256(encoded)>`; the marker is
 *   outside the safe alphabet, so a truncated key can neither alias an
 *   untruncated key nor re-encode to itself, and two long ids differ unless
 *   their heads and digests collide.
 */
export function encodeStorageKeySegment(value: string): string {
  let encoded = ""
  for (const character of value) {
    const codePoint = character.codePointAt(0) as number
    if (codePoint >= 0xd800 && codePoint <= 0xdfff) {
      // A lone surrogate has no UTF-8 form; Buffer would encode it as U+FFFD.
      encoded += `%u${codePoint.toString(16).toUpperCase().padStart(4, "0")}`
      continue
    }
    if (SAFE.test(character)) {
      encoded += character
      continue
    }
    for (const byte of Buffer.from(character, "utf8")) {
      encoded += `%${byte.toString(16).toUpperCase().padStart(2, "0")}`
    }
  }
  if (encoded.length <= MAX_ENCODED_SESSION_ID) return encoded
  const digest = createHash("sha256").update(encoded, "utf8").digest("hex").slice(0, 16)
  const head = encoded.slice(0, MAX_ENCODED_SESSION_ID - TRUNCATED_MARKER.length - digest.length - 1)
  return `${TRUNCATED_MARKER}${head}-${digest}`
}
