import type { RosterMember } from "./roster";

export interface FounderReport {
  slug: string;
  status: "pass" | "thin" | "robots_disallowed" | "error" | "skipped_existing";
  posts: number;
  words: number;
  note?: string;
}

export function collectOnlySlugs(args: string[]): string[] {
  const slugs: string[] = [];

  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    let value: string | undefined;

    if (arg === "--only") {
      value = args[++index];
      if (!value || value.startsWith("--")) {
        throw new Error("--only requires one or more comma-separated founder slugs");
      }
    } else if (arg.startsWith("--only=")) {
      value = arg.slice("--only=".length);
    } else {
      continue;
    }

    const values = value.split(",").map((slug) => slug.trim()).filter(Boolean);
    if (!values.length) {
      throw new Error("--only requires one or more comma-separated founder slugs");
    }
    slugs.push(...values);
  }

  return [...new Set(slugs)];
}

export function corpusIndexStats(source: string): { posts: number; words: number } | null {
  const match = /^(\d+) posts, (\d+) words\./m.exec(source);
  return match ? { posts: Number(match[1]), words: Number(match[2]) } : null;
}

/** What a founder needs to be on the roster. */
const MIN_POSTS = 8;
const MIN_WORDS = 7500;
export const passes = (stats: { posts: number; words: number }) => stats.posts >= MIN_POSTS && stats.words >= MIN_WORDS;

/** Essays the skills count on. `founders:validate` fails without them. */
export const REQUIRED_URLS: Record<string, string[]> = {
  "paul-graham": ["ds", "ramenprofitable", "startupideas", "growth", "wealth"].map((name) => `https://paulgraham.com/${name}.html`),
};

/**
 * What a rebuild may have less of. Posts rarely disappear from a site, so more than a few missing ones means
 * the download stopped early. Words vary more, because people edit what they wrote.
 */
const FEWER_POSTS = 0.05;
const FEWER_WORDS = 0.2;

/**
 * Why the posts that were found may not replace the committed index, or null when they may.
 * A site that is half down answers with fewer posts, or without an essay the skills count on. Nobody loses their
 * place on the roster to one either: for someone who just makes it, one page that comes back short is enough.
 */
export function replaceProblem(
  slug: string,
  indexed: { posts: number; words: number } | null,
  found: { posts: number; words: number; urls: string[] },
): string | null {
  const missing = (REQUIRED_URLS[slug] ?? []).filter((url) => !found.urls.includes(url));
  if (missing.length) return `did not find ${missing.join(", ")}`;
  if (indexed && (found.posts < indexed.posts * (1 - FEWER_POSTS) || found.words < indexed.words * (1 - FEWER_WORDS))) {
    return `found ${found.posts} of ${indexed.posts} posts, ${found.words} of ${indexed.words} words`;
  }
  if (indexed && passes(indexed) && !passes(found)) {
    return `found ${found.posts} posts and ${found.words} words, and the roster needs ${MIN_POSTS} and ${MIN_WORDS}`;
  }
  return null;
}

/** Said after a build that found less, but not so little that it was refused. */
export function fewerPosts(indexed: { posts: number } | null, posts: number): string | null {
  const fewer = (indexed?.posts ?? 0) - posts;
  return fewer > 0 ? `${fewer} fewer ${fewer === 1 ? "post" : "posts"} than before` : null;
}

export function reportsFromRoster(members: RosterMember[]): FounderReport[] {
  return members.map((member) => ({
    slug: member.slug,
    status: "pass",
    posts: member.posts,
    words: member.wordsK * 1000,
    note: "preserved from committed roster",
  }));
}

/**
 * What an index says beats what a report remembers: the roster rounds words to thousands, and report.json can
 * be from a build that went wrong. The validator compares the report with the exact numbers in each index.
 */
export async function withIndexStats(
  reports: FounderReport[],
  readIndex: (slug: string) => Promise<string | null>,
): Promise<FounderReport[]> {
  return Promise.all(
    reports.map(async (report) => ({ ...report, ...corpusIndexStats((await readIndex(report.slug)) ?? "") })),
  );
}

export function mergeFounderReports({
  roster,
  prior,
  fresh,
}: {
  roster: FounderReport[];
  prior: FounderReport[];
  fresh: FounderReport[];
}): FounderReport[] {
  const bySlug = new Map<string, FounderReport>();

  for (const reports of [roster, prior, fresh]) {
    for (const report of reports) bySlug.set(report.slug, report);
  }

  return [...bySlug.values()];
}
