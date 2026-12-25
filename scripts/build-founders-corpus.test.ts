import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, test, vi, type MockInstance } from "vitest";
import { buildFounder, migrateGarry } from "./build-founders-corpus";
import { buildGarry } from "./build-garry-corpus";

const CORPUS_ROOT = join(import.meta.dirname, "..", ".claude", "founders-corpus");
/** Made-up founders: they have no scraper, so building one stops at once and never goes online. */
const MADE_UP = ["__vitest-malformed-index__", "__vitest-local-copies__", "__vitest-index-only__"];
const [MALFORMED_SLUG, LOCAL_SLUG, INDEX_ONLY_SLUG] = MADE_UP;
const INDEX = "# Made-up corpus index\n\n12 posts, 34567 words. Format: date\n";

async function founder(slug: string, files: Record<string, string>) {
  await mkdir(join(CORPUS_ROOT, slug), { recursive: true });
  for (const [name, text] of Object.entries(files)) await writeFile(join(CORPUS_ROOT, slug, name), text);
}

afterAll(async () => {
  for (const slug of MADE_UP) await rm(join(CORPUS_ROOT, slug), { recursive: true, force: true });
});

describe("founder corpus builder integration", () => {
  test("uses Garry Tan's committed index when local post files are absent", async () => {
    await expect(migrateGarry()).resolves.toEqual({
      slug: "garry-tan",
      status: "pass",
      posts: 223,
      words: 118_734,
    });
  });

  test("skips a founder whose posts are already here, with the numbers from the index", async () => {
    await founder(LOCAL_SLUG, { "INDEX.md": INDEX, "2026-01-01-post.md": "A post." });

    await expect(buildFounder(LOCAL_SLUG, 100, false)).resolves.toEqual({
      slug: LOCAL_SLUG,
      status: "skipped_existing",
      posts: 12,
      words: 34_567,
    });
  });

  test("builds a founder that a clean clone has only the index of", async () => {
    await founder(INDEX_ONLY_SLUG, { "INDEX.md": INDEX });

    await expect(buildFounder(INDEX_ONLY_SLUG, 100, false)).resolves.toMatchObject({ status: "error", note: "no scraper" });
  });

  test("keeps a founder's numbers when their site can't be reached, so the roster keeps them too", async () => {
    vi.stubGlobal("fetch", async () => { throw new Error("offline"); });
    const report = await buildFounder("patrick-collison", 100, false);
    vi.unstubAllGlobals();
    expect(report).toMatchObject({ posts: 12, words: 16_353 });
  });

  test("says how to get Garry Tan's posts when only his index is here", async () => {
    await expect(buildFounder("garry-tan", 100, false)).resolves.toMatchObject({
      status: "pass",
      posts: 223,
      note: expect.stringContaining("garry:corpus"),
    });
  });

  test("safely returns zero statistics for an existing malformed index", async () => {
    await founder(MALFORMED_SLUG, { "INDEX.md": "# Malformed test index\n", "2026-01-01-post.md": "A post." });

    await expect(buildFounder(MALFORMED_SLUG, 100, false)).resolves.toEqual({
      slug: MALFORMED_SLUG,
      status: "skipped_existing",
      posts: 0,
      words: 0,
    });
  });
});

describe("Garry Tan's own builder", () => {
  /** A made-up blog of `posts` posts, ten to a page, in a feed like the real one. */
  function blog(posts: number, { downFrom = Infinity } = {}) {
    const entry = (n: number) =>
      `<entry><title>Post ${n}</title><link rel="alternate" href="https://blog.garrytan.com/post-${n}"/><published>2020-01-01T00:00:00Z</published>` +
      `<content type="html">&lt;p&gt;${"word ".repeat(200)}&lt;/p&gt;</content></entry>`;
    vi.stubGlobal("fetch", async (input: string) => {
      const url = new URL(input);
      if (url.pathname === "/robots.txt") return new Response("", { status: 404 });
      const page = Number(url.searchParams.get("page") ?? 1);
      if (page >= downFrom) throw new Error("connection lost");
      const numbers = Array.from({ length: posts }, (_, i) => i + 1).slice((page - 1) * 10, page * 10);
      return new Response(`<feed>${numbers.map(entry).join("")}</feed>`);
    });
  }
  let dir: string;
  let said: MockInstance<typeof console.log>;
  const index = () => readFile(join(dir, "INDEX.md"), "utf8");
  const before = "# Garry Tan corpus index\n\n40 posts, 8000 words. Format: date\n";

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "garry-"));
    await writeFile(join(dir, "INDEX.md"), before);
    await writeFile(join(dir, "2019-01-01-old.md"), "A post.");
    // The waits between requests are for real websites.
    vi.stubGlobal("setTimeout", (run: () => void) => queueMicrotask(run));
    said = vi.spyOn(console, "log").mockImplementation(() => {});
  });
  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  test("changes nothing when the feed fails halfway, stops early or is empty", async () => {
    blog(40, { downFrom: 3 });
    await expect(buildGarry(dir)).rejects.toThrow("connection lost");
    blog(30);
    await expect(buildGarry(dir)).rejects.toThrow("found 30 of 40 posts");
    blog(0);
    await expect(buildGarry(dir, { force: true })).rejects.toThrow("no posts");

    expect(await index()).toBe(before);
    expect(await readdir(dir)).toEqual(["2019-01-01-old.md", "INDEX.md"]);
  });

  test("replaces the index and the copies once everything is here, or when told to", async () => {
    blog(40);
    await buildGarry(dir);
    expect(await index()).toContain("40 posts, 8000 words.");
    expect(await index()).toContain("https://blog.garrytan.com/post-40");
    expect(await readdir(dir)).toHaveLength(41);
    expect(await readdir(dir)).not.toContain("2019-01-01-old.md");

    expect(said.mock.lastCall?.[0]).not.toContain("fewer");

    blog(39);
    await buildGarry(dir);
    expect(said.mock.lastCall?.[0]).toContain("Wrote 39 substantive posts (7800 words, 1 fewer post than before)");

    blog(12);
    await buildGarry(dir, { force: true });
    expect(await index()).toContain("12 posts, 2400 words.");
  });
});
