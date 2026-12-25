import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, describe, expect, test, vi } from "vitest";
import { buildFounder, migrateGarry } from "./build-founders-corpus";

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
