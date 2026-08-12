/**
 * Reading a `curl` command.
 *
 * Nobody documents an internal API as "base URL, plus the email as the last
 * path segment, plus an Authorization header". They document it as the curl
 * line that works — copied out of Postman, or off the page the ATS team wrote.
 * Asking someone to take that apart into four boxes is asking them to make four
 * mistakes, and it cannot express a POST with a JSON body at all.
 *
 * So the curl line is the input. This turns it into a request, and nothing here
 * knows about prefill: it is a parser, and src/lib/prefill.ts is the caller that
 * gives the result meaning.
 */

export interface ParsedCurl {
  method: string;
  url: string;
  headers: Record<string, string>;
  /** Request body, for the APIs that want a POST rather than a GET. */
  body?: string;
}

export class CurlParseError extends Error {}

/**
 * Splits a command the way a shell would: quotes group, backslash escapes, and
 * a trailing backslash continues onto the next line — which is how every curl
 * command anybody pastes is formatted.
 */
export function tokenizeCommand(input: string): string[] {
  const tokens: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  let started = false;

  for (let index = 0; index < input.length; index += 1) {
    const char = input[index];

    if (quote) {
      // Only double quotes process escapes, exactly as a shell does; inside
      // single quotes a backslash is an ordinary character, which matters
      // because JSON bodies are usually pasted inside single quotes.
      if (quote === '"' && char === "\\" && index + 1 < input.length) {
        current += input[index + 1];
        index += 1;
        continue;
      }
      if (char === quote) {
        quote = null;
        continue;
      }
      current += char;
      continue;
    }

    if (char === '"' || char === "'") {
      quote = char;
      started = true;
      continue;
    }

    if (char === "\\") {
      // A line continuation joins the next line; anything else is an escape.
      const next = input[index + 1];
      if (next === "\n" || (next === "\r" && input[index + 2] === "\n")) {
        index += next === "\r" ? 2 : 1;
        continue;
      }
      if (next !== undefined) {
        current += next;
        index += 1;
        started = true;
        continue;
      }
      continue;
    }

    if (/\s/.test(char)) {
      if (started) {
        tokens.push(current);
        current = "";
        started = false;
      }
      continue;
    }

    current += char;
    started = true;
  }

  if (started) tokens.push(current);
  return tokens;
}

/** Flags that take no value and change nothing about the request we rebuild. */
const IGNORED_FLAGS = new Set([
  "-s",
  "--silent",
  "-k",
  "--insecure",
  "-L",
  "--location",
  "-i",
  "--include",
  "-v",
  "--verbose",
  "-g",
  "--globoff",
  "--compressed",
  "-f",
  "--fail",
  "-S",
  "--show-error",
  "-N",
  "--no-buffer"
]);

/** Flags that take a value we deliberately drop rather than misapply. */
const SKIPPED_WITH_VALUE = new Set([
  "-o",
  "--output",
  "-w",
  "--write-out",
  "--connect-timeout",
  "-m",
  "--max-time",
  "--retry",
  "-A",
  "--user-agent",
  "-e",
  "--referer",
  "--cacert",
  "--cert",
  "--key",
  "-b",
  "--cookie"
]);

const BODY_FLAGS = new Set([
  "-d",
  "--data",
  "--data-raw",
  "--data-binary",
  "--data-ascii",
  "--data-urlencode"
]);

function addHeader(headers: Record<string, string>, raw: string) {
  const split = raw.indexOf(":");
  if (split <= 0) return;
  const name = raw.slice(0, split).trim();
  const value = raw.slice(split + 1).trim();
  if (name) headers[name] = value;
}

/**
 * A curl command as a request.
 *
 * Deliberately forgiving: a pasted command carries flags that say how curl
 * should behave rather than what to send — `-s`, `--compressed`, `-L` — and
 * refusing the whole line because of one of them would be pedantry. Unknown
 * flags are stepped over; what matters is the URL, the method, the headers and
 * the body.
 */
export function parseCurl(input: string): ParsedCurl {
  const text = input.trim();
  if (!text) throw new CurlParseError("Paste the curl command your API is called with.");

  const tokens = tokenizeCommand(text);
  if (!tokens.length) throw new CurlParseError("That does not look like a command.");

  // A pasted line usually starts with `curl`, but somebody who copied only the
  // arguments has still told us everything we need.
  let index = tokens[0] === "curl" ? 1 : 0;

  const headers: Record<string, string> = {};
  let url = "";
  let method = "";
  let body: string | undefined;
  let basicAuth = "";

  for (; index < tokens.length; index += 1) {
    const token = tokens[index];

    if (IGNORED_FLAGS.has(token)) continue;
    if (SKIPPED_WITH_VALUE.has(token)) {
      index += 1;
      continue;
    }

    if (token === "-X" || token === "--request") {
      method = (tokens[++index] ?? "").toUpperCase();
      continue;
    }
    if (token === "-H" || token === "--header") {
      addHeader(headers, tokens[++index] ?? "");
      continue;
    }
    if (token.startsWith("-H") && token.length > 2) {
      addHeader(headers, token.slice(2));
      continue;
    }
    if (BODY_FLAGS.has(token)) {
      const value = tokens[++index] ?? "";
      body = body === undefined ? value : `${body}&${value}`;
      continue;
    }
    if (token === "--url") {
      url = tokens[++index] ?? url;
      continue;
    }
    if (token === "-u" || token === "--user") {
      basicAuth = tokens[++index] ?? "";
      continue;
    }
    if (token === "-G" || token === "--get") {
      method = method || "GET";
      continue;
    }

    // An unknown long flag written --name=value carries its own value; one
    // written --name may or may not, and guessing wrong would eat the URL.
    if (token.startsWith("--")) {
      if (!token.includes("=") && tokens[index + 1] && !tokens[index + 1].startsWith("-")) {
        const next = tokens[index + 1];
        if (!/^https?:\/\//i.test(next)) index += 1;
      }
      continue;
    }
    if (token.startsWith("-") && token.length > 1) continue;

    if (!url) url = token;
  }

  if (!url) throw new CurlParseError("No URL in that command.");
  if (!/^https?:\/\//i.test(url)) {
    // A copied command sometimes drops the scheme; assume https rather than
    // rejecting something that is otherwise perfectly clear.
    url = `https://${url.replace(/^\/+/, "")}`;
  }

  if (basicAuth && !headers.Authorization) {
    headers.Authorization = `Basic ${Buffer.from(basicAuth).toString("base64")}`;
  }

  return {
    method: method || (body !== undefined ? "POST" : "GET"),
    url,
    headers,
    ...(body !== undefined ? { body } : {})
  };
}

/**
 * Rebuilds a readable curl line from a parsed request, so a source saved months
 * ago can be shown as the command it stands for rather than as four columns.
 */
export function toCurl(request: ParsedCurl): string {
  const parts = [`curl -X ${request.method} '${request.url}'`];
  Object.entries(request.headers).forEach(([name, value]) => {
    parts.push(`  -H '${name}: ${value}'`);
  });
  if (request.body) parts.push(`  -d '${request.body}'`);
  return parts.join(" \\\n");
}
