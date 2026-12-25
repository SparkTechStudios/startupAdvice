import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { parseRoster } from "./roster";
import {
  collectOnlySlugs,
  corpusIndexStats,
  mergeFounderReports,
  replaceProblem,
  REQUIRED_URLS,
  reportsFromRoster,
  withIndexStats,
  type FounderReport,
} from "./founder-corpus-build";

describe("founder corpus partial rebuilds", () => {
  test("collects every repeated --only value", () => {
    expect(
      collectOnlySlugs([
        "--only",
        "naval",
        "--only",
        "garry-tan",
        "--only",
        "patrick-collison",
      ]),
    ).toEqual(["naval", "garry-tan", "patrick-collison"]);
  });

  test("supports equals syntax, comma-separated values, trimming, and deduplication", () => {
    expect(
      collectOnlySlugs([
        "--force",
        "--only=naval, garry-tan",
        "--only",
        "naval,patrick-collison",
      ]),
    ).toEqual(["naval", "garry-tan", "patrick-collison"]);
  });

  test("returns an empty list when no founder filter is supplied", () => {
    expect(collectOnlySlugs(["--force", "--max-posts", "50"])).toEqual([]);
  });

  test.each([
    [["--only"]],
    [["--only", "--force"]],
    [["--only="]],
    [["--only", " , "]],
  ])("rejects an empty or missing --only value: %j", (args) => {
    expect(() => collectOnlySlugs(args)).toThrow(
      "--only requires one or more comma-separated founder slugs",
    );
  });

  test("takes exact numbers from the index, and the roster's only when there is none", async () => {
    const rounded = [
      { slug: "naval", status: "pass", posts: 201, words: 292_000 },
      { slug: "gone", status: "pass", posts: 9, words: 8_000 },
    ] satisfies FounderReport[];
    const readIndex = async (slug: string) => (slug === "naval" ? "# Naval\n\n201 posts, 292088 words. Format" : null);

    expect(await withIndexStats(rounded, readIndex)).toEqual([{ ...rounded[0], words: 292_088 }, rounded[1]]);
  });

  test("a report left behind by a build that went wrong doesn't take a founder off the roster", async () => {
    const prior: FounderReport = { slug: "garry-tan", status: "error", posts: 0, words: 0, note: "corpus missing" };
    const roster: FounderReport = { slug: "garry-tan", status: "pass", posts: 223, words: 119_000 };
    const readIndex = async () => "223 posts, 118734 words. Format";

    const [report] = await withIndexStats(mergeFounderReports({ roster: [roster], prior: [prior], fresh: [] }), readIndex);
    expect(report).toMatchObject({ posts: 223, words: 118_734 });
  });

  test("keeps the committed index when posts, words or an essay the skills need are missing", () => {
    const collison = { posts: 12, words: 16_353 };
    // His five longest posts alone hold 80% of the words.
    expect(replaceProblem("patrick-collison", collison, { posts: 5, words: 13_190, urls: [] })).toContain("5 of 12 posts");
    expect(replaceProblem("patrick-collison", collison, { posts: 12, words: 4_000, urls: [] })).toContain("4000 of 16353 words");
    expect(replaceProblem("patrick-collison", collison, { posts: 12, words: 15_000, urls: [] })).toBeNull();
    expect(replaceProblem("patrick-collison", null, { posts: 1, words: 500, urls: [] })).toBeNull();

    // The connection drops after 750 of 926 posts. A few that are gone from the site are fine.
    const feld = { posts: 926, words: 300_000 };
    expect(replaceProblem("brad-feld", feld, { posts: 750, words: 290_000, urls: [] })).toContain("750 of 926 posts");
    expect(replaceProblem("brad-feld", feld, { posts: 920, words: 298_000, urls: [] })).toBeNull();

    // He just makes the roster. One page that comes back short is within both limits, and would take him off it.
    const lutke = { posts: 9, words: 7_908 };
    expect(replaceProblem("tobi-lutke", lutke, { posts: 9, words: 7_408, urls: [] })).toContain("the roster needs 8 and 7500");
    expect(replaceProblem("tobi-lutke", lutke, { posts: 9, words: 7_508, urls: [] })).toBeNull();
    // Someone who was never on it can be saved with little.
    expect(replaceProblem("tobi-lutke", { posts: 7, words: 7_000 }, { posts: 7, words: 6_900, urls: [] })).toBeNull();

    const graham = { posts: 229, words: 500_000 };
    const [doThingsThatDontScale, ...others] = REQUIRED_URLS["paul-graham"];
    expect(replaceProblem("paul-graham", graham, { ...graham, urls: others })).toContain(doThingsThatDontScale);
    expect(replaceProblem("paul-graham", graham, { ...graham, urls: REQUIRED_URLS["paul-graham"] })).toBeNull();
  });

  test("uses committed index metadata when local post files are absent", () => {
    const index = readFileSync(
      join(import.meta.dirname, "..", ".claude", "founders-corpus", "garry-tan", "INDEX.md"),
      "utf8",
    );

    expect(corpusIndexStats(index)).toEqual({ posts: 223, words: 118_734 });
  });

  test.each([
    "",
    "posts and words omitted",
    "eight posts, 9,000 words.",
    "8 posts, 9000 words",
  ])("returns null for malformed corpus metadata: %j", (source) => {
    expect(corpusIndexStats(source)).toBeNull();
  });

  test("maps roster statistics into preserved founder reports", () => {
    expect(
      reportsFromRoster([
        {
          name: "Example Founder",
          company: "Example Co",
          slug: "example-founder",
          posts: 12,
          wordsK: 34,
        },
      ]),
    ).toEqual([
      {
        slug: "example-founder",
        status: "pass",
        posts: 12,
        words: 34_000,
        note: "preserved from committed roster",
      },
    ]);
  });

  test("preserves the committed roster when report.json is absent", () => {
    const roster = parseRoster(
      readFileSync(join(import.meta.dirname, "..", ".claude", "founders-corpus", "ROSTER.md"), "utf8"),
    );
    const refreshed: FounderReport = {
      slug: "naval",
      status: "pass",
      posts: 202,
      words: 293_000,
    };

    const merged = mergeFounderReports({
      roster: reportsFromRoster(roster),
      prior: [],
      fresh: [refreshed],
    });

    expect(merged).toHaveLength(roster.length);
    expect(merged.find((report) => report.slug === "naval")).toEqual(refreshed);
    expect(merged.some((report) => report.slug === "garry-tan")).toBe(true);
    expect(merged.some((report) => report.slug === "patrick-collison")).toBe(true);
  });

  test("applies merge precedence in roster, prior, fresh order", () => {
    const roster: FounderReport = { slug: "naval", status: "pass", posts: 10, words: 10_000 };
    const prior: FounderReport = { slug: "naval", status: "thin", posts: 11, words: 11_000 };
    const fresh: FounderReport = { slug: "naval", status: "pass", posts: 12, words: 12_000 };

    expect(mergeFounderReports({ roster: [roster], prior: [prior], fresh: [] })).toEqual([prior]);
    expect(mergeFounderReports({ roster: [roster], prior: [prior], fresh: [fresh] })).toEqual([fresh]);
  });

  test("retains unique founders from every report source", () => {
    const roster: FounderReport = { slug: "naval", status: "pass", posts: 10, words: 10_000 };
    const prior: FounderReport = { slug: "garry-tan", status: "pass", posts: 11, words: 11_000 };
    const fresh: FounderReport = { slug: "patrick-collison", status: "pass", posts: 12, words: 12_000 };

    expect(mergeFounderReports({ roster: [roster], prior: [prior], fresh: [fresh] })).toEqual([
      roster,
      prior,
      fresh,
    ]);
  });
});
