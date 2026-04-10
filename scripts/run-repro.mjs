import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { McpClient, parseGrepText } from "./mcp-client.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FFF_BIN = process.env.FFF_MCP_BIN || "fff-mcp";
const QUERY = ["FFFREPRO", "MARKER"].join("_");

function nativeLines(targetPath, query = QUERY) {
  const result = spawnSync("grep", ["-R", "-n", "--fixed-strings", query, targetPath], {
    encoding: "utf8",
  });

  if (result.error) throw result.error;
  return String(result.stdout || "").split("\n").filter(Boolean);
}

function normalizeNativeLines(lines, repoRoot) {
  return lines.map((line) => {
    const idx1 = line.indexOf(":");
    const idx2 = line.indexOf(":", idx1 + 1);
    if (idx1 === -1 || idx2 === -1) return line;
    const file = line.slice(0, idx1);
    const lineNumber = line.slice(idx1 + 1, idx2);
    const text = line.slice(idx2 + 1);
    return `${path.relative(repoRoot, file)}:${lineNumber}:${text}`;
  });
}

function formatFffMatch(match) {
  return `${match.file}:${match.line}:${match.text}`;
}

function difference(left, right) {
  const rightSet = new Set(right);
  return left.filter((entry) => !rightSet.has(entry));
}

function isWithinBase(basePath, relativeFile, repoRoot) {
  const rel = path.relative(basePath, path.resolve(repoRoot, relativeFile));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function makeTempRepoFromFixture(fixtureName) {
  const source = path.join(ROOT, "fixtures", fixtureName);
  const tempRoot = mkdtempSync(path.join(tmpdir(), "fff-grep-repro-"));
  const repoRoot = path.join(tempRoot, fixtureName);
  cpSync(source, repoRoot, { recursive: true });

  spawnSync("git", ["init", "-q"], { cwd: repoRoot, encoding: "utf8" });
  return repoRoot;
}

async function probe(basePath, query = QUERY, maxResults = 200, maxPages = 8) {
  const client = new McpClient(FFF_BIN, basePath);
  const pages = [];
  const allMatches = [];

  try {
    await client.init();
    await client.waitUntilIndexed(query);

    let cursor = "";
    for (let page = 0; page < maxPages; page += 1) {
      const args = { query, maxResults, output_mode: "content" };
      if (cursor) args.cursor = cursor;

      const result = await client.callTool("grep", args);
      const text = result?.content?.[0]?.text || "";
      const parsed = parseGrepText(text);

      pages.push({
        page,
        cursor: parsed.cursor,
        text,
        matchCount: parsed.matches.length,
      });
      allMatches.push(...parsed.matches);

      if (!parsed.cursor) break;
      cursor = parsed.cursor;
    }
  } finally {
    client.close();
  }

  return { pages, matches: allMatches };
}

function printCase(title, data) {
  console.log(`\n## ${title}`);
  for (const [key, value] of Object.entries(data)) {
    if (Array.isArray(value)) {
      console.log(`${key}:`);
      if (value.length === 0) console.log("- none");
      for (const entry of value) console.log(`- ${entry}`);
      continue;
    }
    console.log(`${key}: ${value}`);
  }
}

async function runSingleFileCase() {
  const repoRoot = makeTempRepoFromFixture("single-file-limit");
  const basePath = path.join(repoRoot, "src");

  try {
    const native = nativeLines(basePath);
    const raw = await probe(basePath);
    const files = [...new Set(raw.matches.map((match) => match.file))];
    const nativeNormalized = normalizeNativeLines(native, repoRoot).sort();
    const fffLines = raw.matches.map(formatFffMatch).sort();
    const missing = difference(nativeNormalized, fffLines);

    return {
      temp_repo: repoRoot,
      base_path: "src",
      native_count: native.length,
      fff_total_count: raw.matches.length,
      fff_files: files,
      missing_native_lines: missing,
      fff_cursors_seen: raw.pages.filter((page) => page.cursor).length,
    };
  } finally {
    rmSync(path.dirname(repoRoot), { recursive: true, force: true });
  }
}

async function runPathScopeCase() {
  const repoRoot = makeTempRepoFromFixture("path-scope");
  const basePath = path.join(repoRoot, "apps", "api", "src");

  try {
    const native = nativeLines(basePath);
    const raw = await probe(basePath);
    const withinBase = raw.matches.filter((match) => isWithinBase(basePath, match.file, repoRoot));
    const outsideBaseFiles = [...new Set(
      raw.matches
        .filter((match) => !isWithinBase(basePath, match.file, repoRoot))
        .map((match) => match.file),
    )];
    const nativeNormalized = normalizeNativeLines(native, repoRoot).sort();
    const withinBaseLines = withinBase.map(formatFffMatch).sort();
    const missing = difference(nativeNormalized, withinBaseLines);

    return {
      temp_repo: repoRoot,
      base_path: "apps/api/src",
      native_count: native.length,
      fff_total_count: raw.matches.length,
      fff_count_within_base: withinBase.length,
      missing_native_lines_within_base: missing,
      fff_outside_base_files: outsideBaseFiles,
      fff_cursors_seen: raw.pages.filter((page) => page.cursor).length,
    };
  } finally {
    rmSync(path.dirname(repoRoot), { recursive: true, force: true });
  }
}

async function main() {
  console.log(`repo_root: ${ROOT}`);
  console.log(`fff_bin: ${FFF_BIN}`);
  console.log(`query: ${QUERY}`);

  const single = await runSingleFileCase();
  const scoped = await runPathScopeCase();

  printCase("Single File Completeness", single);
  printCase("Path Scope", scoped);
}

main().catch((err) => {
  console.error(err.stack || String(err));
  process.exit(1);
});
