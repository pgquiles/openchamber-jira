// Pure helpers for Mobile widget / Siri / Spotlight (#101, #102).
// No host call, no DOM, no token. Reuses summarizeForChat + previewJql.
// Token never leaves proxy — all responses are plain text slices ≤2MB.

import { summarizeForChat } from "./view.ts";
import { previewJql } from "./jql-assist.ts";
import type { GuestTrackerItem } from "@openchamber/sdk";

export type WidgetSnapshot = {
  assignedCount: number;
  dueTodayCount: number;
  recentKeys: string[];
};

export type SpotlightEntry = {
  key: string;
  title: string;
  url: string;
};

// --- internal helpers (pure) ---

const toTodayLocal = (): string => {
  const d = new Date();
  const y = String(d.getFullYear()).padStart(4, "0");
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
};

const extractKey = (item: unknown): string => {
  if (!item || typeof item !== "object") return "UNKNOWN";
  const o = item as Record<string, unknown>;
  if (typeof o.key === "string" && (o.key as string).trim() !== "") return (o.key as string).trim().toUpperCase();
  if (typeof o.identifier === "string" && (o.identifier as string).trim() !== "") return (o.identifier as string).trim().toUpperCase();
  if (typeof o.id === "string" && (o.id as string).trim() !== "") return (o.id as string).trim().toUpperCase();
  return "UNKNOWN";
};

const extractTitle = (item: unknown, fallbackKey: string): string => {
  if (!item || typeof item !== "object") return fallbackKey;
  const o = item as Record<string, unknown>;
  const cand = (o.summary as unknown) ?? (o.title as unknown);
  if (typeof cand === "string" && cand.trim() !== "") return cand.trim();
  return fallbackKey;
};

const extractUrl = (item: unknown, key: string): string => {
  if (!item || typeof item !== "object") return `/browse/${key}`;
  const o = item as Record<string, unknown>;
  if (typeof o.url === "string" && (o.url as string).trim() !== "") return (o.url as string).trim();
  if (typeof o.href === "string" && (o.href as string).trim() !== "") return (o.href as string).trim();
  return `/browse/${key}`;
};

const extractDueDate = (item: unknown): string | null => {
  if (!item || typeof item !== "object") return null;
  const o = item as Record<string, unknown>;
  if (typeof o.dueDate === "string" && (o.dueDate as string).trim() !== "") return (o.dueDate as string).trim();
  // GuestTrackerItem.fields is array of {id, label, value}
  const fields = o.fields as unknown;
  if (Array.isArray(fields)) {
    for (const f of fields as Array<Record<string, unknown>>) {
      if (!f || typeof f !== "object") continue;
      const id = typeof f.id === "string" ? f.id : "";
      const label = typeof f.label === "string" ? f.label : "";
      if (id === "due-date" || id === "duedate" || label.toLowerCase() === "due date") {
        if (typeof f.value === "string" && (f.value as string).trim() !== "") return (f.value as string).trim();
      }
    }
  }
  // fields as map object
  if (fields && typeof fields === "object" && !Array.isArray(fields)) {
    const map = fields as Record<string, unknown>;
    if (typeof map.dueDate === "string" && (map.dueDate as string).trim() !== "") return (map.dueDate as string).trim();
    if (typeof map["due-date"] === "string" && (map["due-date"] as string).trim() !== "") return (map["due-date"] as string).trim();
  }
  return null;
};

const toDueDay = (raw: string): string => {
  // raw may be YYYY-MM-DD or YYYY-MM-DDTHH:mm:ssZ or with space
  const trimmed = raw.trim();
  if (trimmed === "") return "";
  // Split on T or space, take date part
  const datePart = trimmed.split("T")[0]!.split(" ")[0]!.trim();
  return datePart;
};

const normalizeForSummarize = (item: unknown, key: string, url: string): GuestTrackerItem => {
  if (item && typeof item === "object") {
    const o = item as Record<string, unknown>;
    // Already a GuestTrackerItem shape?
    if (typeof o.identifier === "string" && typeof o.title === "string") {
      return item as GuestTrackerItem;
    }
    const title = typeof o.title === "string" ? (o.title as string) : typeof o.summary === "string" ? (o.summary as string) : "";
    const description = typeof o.description === "string" ? (o.description as string) : typeof o.summary === "string" ? (o.summary as string) : "";
    const comments = Array.isArray(o.comments) ? (o.comments as GuestTrackerItem["comments"]) : [];
    return {
      provider: (o.provider as string) ?? "ext-jira-tracker",
      id: (o.id as string) ?? key,
      identifier: key,
      title,
      url,
      state: (o.state as GuestTrackerItem["state"]) ?? null,
      priority: (o.priority as string | null) ?? null,
      container: (o.container as GuestTrackerItem["container"]) ?? null,
      description,
      comments,
      updatedAt: (o.updatedAt as string | null) ?? null,
    } as unknown as GuestTrackerItem;
  }
  return {
    provider: "ext-jira-tracker",
    id: key,
    identifier: key,
    title: "",
    url,
    state: null,
    priority: null,
    container: null,
    description: "",
    comments: [],
    updatedAt: null,
  } as unknown as GuestTrackerItem;
};

// --- exported pure helpers ---

/**
 * Pure widget snapshot: counts assigned + dueToday (fields.dueDate local TZ YYYY-MM-DD===today) + recentKeys first 2 keys.
 * Assigned: if any item has explicit assignee field, count those where assignee==='me' (case-insensitive); else items.length (already filtered).
 * DueToday: dueDate string's YYYY-MM-DD equals today local TZ.
 * RecentKeys: first 2 key values (key|identifier|id uppercased).
 * Never touches host, never throws, XSS preserved as text.
 */
export const formatWidgetSnapshot = (items: unknown[]): WidgetSnapshot => {
  const arr = Array.isArray(items) ? items : [];
  const today = toTodayLocal();

  // assignedCount heuristic: if any item exposes assignee, count those with assignee === 'me'; else count all
  const hasAssignee = arr.some((it) => {
    if (!it || typeof it !== "object") return false;
    const o = it as Record<string, unknown>;
    return typeof o.assignee === "string" && (o.assignee as string).trim() !== "";
  });

  let assignedCount: number;
  if (hasAssignee) {
    assignedCount = arr.filter((it) => {
      if (!it || typeof it !== "object") return false;
      const o = it as Record<string, unknown>;
      if (typeof o.assignee === "string") {
        // already filtered list uses 'me' sentinel; compare lowercased
        return (o.assignee as string).trim().toLowerCase() === "me";
      }
      return false;
    }).length;
  } else {
    assignedCount = arr.length;
  }

  let dueTodayCount = 0;
  for (const it of arr) {
    const raw = extractDueDate(it);
    if (!raw) continue;
    const day = toDueDay(raw);
    if (day === today) dueTodayCount += 1;
  }

  const recentKeys = arr.slice(0, 2).map(extractKey).filter((k) => k !== "" && k !== "UNKNOWN");

  return { assignedCount, dueTodayCount, recentKeys };
};

/**
 * Pure intent response for Siri/Spotlight/App Shortcuts.
 * query -> previewJql heuristic + About queue: summarizeForChat(firstItem) + Q: query + Issue: KEY url pattern.
 * Total slice 2MB, pure plain text, no token, XSS preserved as text.
 * Falls back gracefully when items empty or summarize throws.
 */
export const formatIntentResponse = (query: unknown, items: unknown[]): string => {
  const q = typeof query === "string" ? query.trim() : "";
  const arr = Array.isArray(items) ? items : [];
  const first = arr[0] as unknown;

  // previewJql heuristic (never throws)
  let jqlLine = "";
  try {
    const preview = previewJql(q);
    if (preview.jql) jqlLine = `JQL: ${preview.jql}`;
    else if (preview.warning) jqlLine = `JQL warning: ${preview.warning}`;
  } catch {
    jqlLine = "";
  }

  // About queue via summarizeForChat(firstItem) — 800k+65k×3→950k cap already
  let about = "";
  if (first) {
    const key = extractKey(first);
    const url = extractUrl(first, key);
    const normalized = normalizeForSummarize(first, key, url);
    try {
      about = summarizeForChat(normalized);
    } catch {
      // fallback minimal header if summarize throws
      const title = extractTitle(first, key);
      about = `**${key} · ${title}**`;
    }
    // Ensure about is string
    if (typeof about !== "string") about = String(about ?? "");
  } else {
    about = "No issues";
  }

  const qLine = q !== "" ? q : "show queue";
  // include Issue: KEY url line for fallback openUrl
  let keyForFooter = "UNKNOWN";
  let urlForFooter = "";
  if (first) {
    keyForFooter = extractKey(first);
    urlForFooter = extractUrl(first, keyForFooter);
  }
  const issueLine = urlForFooter ? `Issue: ${keyForFooter} ${urlForFooter}` : `Issue: ${keyForFooter}`;

  // Build final response — plain text, no HTML exec
  // XSS: query and about preserve <script> literally, never innerHTML
  let out = `About queue: ${about}\n\n${jqlLine}\nQ: ${qLine}\n\n${issueLine}`.trim();

  // Total cap 2MB slice (host cap)
  if (out.length > 2_000_000) out = out.slice(0, 2_000_000);

  return out;
};

/**
 * Pure Spotlight index entry: {key, title: summary||key, url: browse/{id} if missing}.
 * XSS preserved as text (no innerHTML), never undefined.
 */
export const indexSpotlightEntry = (item: unknown): SpotlightEntry => {
  const key = extractKey(item);
  const titleRaw = (() => {
    if (!item || typeof item !== "object") return "";
    const o = item as Record<string, unknown>;
    if (typeof o.summary === "string" && (o.summary as string).trim() !== "") return (o.summary as string).trim();
    if (typeof o.title === "string" && (o.title as string).trim() !== "") return (o.title as string).trim();
    return "";
  })();
  const title = titleRaw !== "" ? titleRaw : key;
  const url = extractUrl(item, key);
  return { key, title, url };
};
