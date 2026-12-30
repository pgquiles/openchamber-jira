// Pure heuristic for NL → JQL preview (Phase 2 A-read).
// No writes, no network — just keyword mapping.

export type PreviewJqlResult = {
  jql: string;
  warning?: string;
};

/**
 * Translate a natural-language string into a JQL preview.
 * Keyword map:
 *  - my / me / "assigned to me" → assignee = currentUser()
 *  - open → statusCategory != Done
 *  - bug/bugs → issuetype = Bug, task/tasks → Task, story/stories → Story
 *  - sprint → sprint in openSprints()
 *  - project token: isolated uppercase [A-Z][A-Z0-9]+ (2-10 chars) like ENG, OPS → project = ENG
 * Combined with AND. If none matched, returns warning.
 */
export const previewJql = (nl: string): PreviewJqlResult => {
  if (typeof nl !== 'string') return { jql: '', warning: 'No keywords recognized' };
  const trimmed = nl.trim();
  if (trimmed === '') return { jql: '', warning: 'No keywords recognized' };

  const lower = trimmed.toLowerCase();
  const conditions: string[] = [];

  // my / me / assigned to me → assignee
  if (/\bmy\b/.test(lower) || /\bme\b/.test(lower) || lower.includes('assigned to me')) {
    conditions.push('assignee = currentUser()');
  }

  // open → statusCategory != Done
  if (/\bopen\b/.test(lower)) {
    conditions.push('statusCategory != Done');
  }

  // issuetype keywords
  if (/\bbugs?\b/.test(lower)) {
    conditions.push('issuetype = Bug');
  } else if (/\btasks?\b/.test(lower)) {
    conditions.push('issuetype = Task');
  } else if (/\bstor(?:y|ies)\b/.test(lower)) {
    conditions.push('issuetype = Story');
  }

  // sprint → sprint in openSprints()
  if (/\bsprint\b/.test(lower)) {
    conditions.push('sprint in openSprints()');
  }

  // project tokens: isolated uppercase 2-10 chars, first char letter
  // Detect on original string to preserve case; uppercase tokens only.
  // B1 fix: filter tokens that are prefixes of issue keys (e.g. PROJ in PROJ-123)
  // because \b fires at hyphen and would otherwise match PROJ spuriously.
  const issueKeyReForIgnore = /\b[A-Z][A-Z0-9]+-\d+\b/gi;
  const ignore = new Set<string>();
  let km: RegExpExecArray | null;
  while ((km = issueKeyReForIgnore.exec(trimmed)) !== null) {
    const prefix = km[0].split('-')[0]!.toUpperCase();
    ignore.add(prefix);
  }
  const JQL_KEYWORDS = new Set(["AND", "OR", "NOT", "IN", "IS", "EMPTY", "ORDER", "BY", "ASC", "DESC"]);
  const projectRe = /\b[A-Z][A-Z0-9]{1,9}\b/g;
  const seen = new Set<string>();
  const projects: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = projectRe.exec(trimmed)) !== null) {
    const token = match[0];
    if (JQL_KEYWORDS.has(token)) continue;
    if (ignore.has(token)) continue;
    if (!seen.has(token)) {
      seen.add(token);
      projects.push(token);
    }
  }
  for (const proj of projects) {
    conditions.push(`project = ${proj}`);
  }

  if (conditions.length === 0) {
    return { jql: '', warning: 'No keywords recognized' };
  }

  return { jql: conditions.join(' AND ') };
};
