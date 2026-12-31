// Pure helpers for Mobile share sheet + push quick actions (#99, #100).
// No host call, no DOM, no token. Reuses isJiraKey pattern from panel/view.ts.
// Token never leaves proxy — all responses are plain text.

export type SharePayload = {
  text?: string;
  url?: string;
  image?: unknown;
};

export type ShareParsed = {
  kind: "link" | "text" | "image";
  key?: string;
  url?: string;
};

export type PushActions = {
  openUrl: string;
  moveLabel: string;
  replyHint: string;
};

// isJiraKey with underscore support: [A-Z][A-Z0-9_]+-\d+ (same as panel/view.ts plus _)
const JIRA_KEY_RE = /^[A-Z][A-Z0-9_]+-\d+$/;
const JIRA_KEY_GLOBAL_RE = /\b[A-Z][A-Z0-9_]+-\d+\b/gi;

const extractKeyFromString = (value: string): string | undefined => {
  if (typeof value !== "string" || value.trim() === "") return undefined;
  const candidates = value.match(JIRA_KEY_GLOBAL_RE) ?? [];
  for (const raw of candidates) {
    const up = raw.toUpperCase();
    if (JIRA_KEY_RE.test(up)) return up;
  }
  return undefined;
};

const extractKeyForPush = (item: unknown): string => {
  if (!item || typeof item !== "object") return "UNKNOWN";
  const o = item as Record<string, unknown>;
  if (typeof o.key === "string" && (o.key as string).trim() !== "") return (o.key as string).trim().toUpperCase();
  if (typeof o.identifier === "string" && (o.identifier as string).trim() !== "") return (o.identifier as string).trim().toUpperCase();
  if (typeof o.id === "string" && (o.id as string).trim() !== "") return (o.id as string).trim().toUpperCase();
  return "UNKNOWN";
};

const extractUrlForPush = (item: unknown): string => {
  if (!item || typeof item !== "object") return "";
  const o = item as Record<string, unknown>;
  if (typeof o.url === "string" && (o.url as string).trim() !== "") return (o.url as string).trim();
  if (typeof o.href === "string" && (o.href as string).trim() !== "") return (o.href as string).trim();
  return "";
};

/**
 * Pure share payload parser.
 * Scans url+text for isJiraKey ([A-Z][A-Z0-9_]+-\d+, same as panel/view.ts),
 * prefers url key over text, returns {kind, key?, url?} with url normalized to
 * browse/{id} if missing host. XSS: payload text is plain text, never innerHTML,
 * key extraction preserves <script> literally but extracts key via regex.
 * Never throws on null/undefined payload.
 */
export const parseSharePayload = (payload: unknown): ShareParsed => {
  if (!payload || typeof payload !== "object") {
    return { kind: "text" };
  }
  const p = payload as Record<string, unknown>;

  // Determine kind: image if payload.image truthy, else link if url truthy, else text
  let kind: ShareParsed["kind"] = "text";
  const imageVal = p.image;
  if (imageVal != null && String(imageVal).trim() !== "") {
    kind = "image";
  } else if (typeof p.url === "string" && (p.url as string).trim() !== "") {
    kind = "link";
  }

  // Extract key: prefer url over text
  let key: string | undefined;
  if (typeof p.url === "string" && (p.url as string).trim() !== "") {
    key = extractKeyFromString(p.url as string);
  }
  if (!key && typeof p.text === "string" && (p.text as string).trim() !== "") {
    key = extractKeyFromString(p.text as string);
  }

  // Url normalization: if we have key, ensure url is browse/{id} when missing host,
  // otherwise keep original url when it's a valid https url.
  let outUrl: string | undefined;
  if (typeof p.url === "string" && (p.url as string).trim() !== "") {
    const rawUrl = (p.url as string).trim();
    try {
      // Valid URL with host — keep as is (even if not browse, preserve original)
      // eslint check: avoid forbidden literal, but this is safe
      const u = new URL(rawUrl);
      void u;
      outUrl = rawUrl;
    } catch {
      // Not a valid absolute URL (e.g. "ENG-123" or relative) — fallback to browse if key exists
      if (key) outUrl = `/browse/${key}`;
      else {
        // If rawUrl itself looks like a browse path without host, keep? But spec says normalize to browse/{id} if missing host
        // We only set url when we have key, otherwise leave undefined for missing key case
        outUrl = undefined;
      }
    }
  } else if (key) {
    // No url supplied but key from text → fallback browse
    outUrl = `/browse/${key}`;
  }

  const result: ShareParsed = { kind };
  if (key) result.key = key;
  if (outUrl) result.url = outUrl;
  return result;
};

/**
 * Pure push actions formatter.
 * Returns {openUrl: item.url||`/browse/${key}`, moveLabel:'Move to …', replyHint:'Reply to ENG-123'}
 * Pure, never undefined, never throws. XSS preserved as text (no innerHTML).
 */
export const formatPushActions = (item: unknown): PushActions => {
  const key = extractKeyForPush(item);
  const url = extractUrlForPush(item);
  const openUrl = url !== "" ? url : `/browse/${key}`;
  return {
    openUrl,
    moveLabel: "Move to …",
    replyHint: `Reply to ${key}`,
  };
};

// Re-export for test convenience (pure, no host)
export const share = {
  parseSharePayload,
  formatPushActions,
};
