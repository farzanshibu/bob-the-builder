/** Base URL used when handing out candidate links. Empty means "use the browser origin". */
export function appBase() {
  return process.env.APP_URL ?? "";
}

export function fillPath(accessToken: string) {
  return `/fill/${accessToken}`;
}
