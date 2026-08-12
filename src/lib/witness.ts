/**
 * The witness link, kept beside fillPath() in src/lib/urls.ts so both kinds of
 * token URL are built in one style. Separate file because client components
 * reach for it and urls.ts is server-flavoured.
 */
export function witnessPath(witnessToken: string) {
  return `/witness/${witnessToken}`;
}
