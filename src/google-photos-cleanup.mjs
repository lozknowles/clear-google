#!/usr/bin/env node

import { chromium } from "playwright-core";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const PHOTOS_URL = "https://photos.google.com/";
const DEFAULT_PROFILE = path.resolve(".google-photos-profile");

function parseArgs(argv) {
  const options = {
    execute: false,
    countOnly: false,
    batchSize: 1000,
    userDataDir: DEFAULT_PROFILE,
    profileDirectory: undefined,
    maxNoGrowthScrolls: 12,
    scrollDelayMs: 900,
    headless: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => argv[++i];
    if (arg === "--execute") options.execute = true;
    else if (arg === "--dry-run") options.execute = false;
    else if (arg === "--count-only") options.countOnly = true;
    else if (arg === "--batch-size") options.batchSize = Number(value());
    else if (arg === "--user-data-dir") options.userDataDir = path.resolve(value());
    else if (arg === "--profile-directory") options.profileDirectory = value();
    else if (arg === "--max-no-growth-scrolls") options.maxNoGrowthScrolls = Number(value());
    else if (arg === "--scroll-delay-ms") options.scrollDelayMs = Number(value());
    else if (arg === "--headless") options.headless = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }

  if (!Number.isInteger(options.batchSize) || options.batchSize < 1) {
    throw new Error("--batch-size must be a positive integer");
  }
  return options;
}

function printHelp() {
  console.log(`
Google Photos batch trash CLI

Usage:
  npm run count
  npm run dry-run
  npm run trash
  node src/google-photos-cleanup.mjs [options]

Options:
  --count-only                 Scan the Photos timeline and report unique items
  --dry-run                    Select/count candidates but never click Trash (default)
  --execute                    Enable moving selected batches to Trash
  --batch-size N               Target items per batch (default: 1000)
  --user-data-dir PATH         Persistent Chromium profile directory
  --profile-directory NAME     Chrome profile name, for example "Default"
  --max-no-growth-scrolls N    Stop scan after N scrolls find no new items
  --scroll-delay-ms N          Delay after each timeline scroll
  --headless                    Run without a visible browser (not recommended)

This tool never opens the Trash page and never empties Trash.
`);
}

function timestamp() {
  return new Date().toISOString();
}

async function makeLogger() {
  await mkdir("logs", { recursive: true });
  const file = path.resolve("logs", `cleanup-${timestamp().replaceAll(":", "-")}.log`);
  return {
    file,
    async log(message, data = undefined) {
      const line = `${timestamp()} ${message}${data ? ` ${JSON.stringify(data)}` : ""}`;
      console.log(line);
      await appendFile(file, `${line}\n`, "utf8");
    },
  };
}

async function prompt(question) {
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

async function waitForSignedInTimeline(page, options, logger) {
  await page.goto(PHOTOS_URL, { waitUntil: "domcontentloaded" });
  await logger.log("Opened Google Photos", { url: page.url() });

  if (page.url().includes("accounts.google.com")) {
    if (!options.headless) {
      await logger.log("Waiting for sign-in in the opened browser window");
      await prompt("Sign in to Google Photos, open the main Photos timeline, then press Enter here...");
    } else {
      throw new Error("Sign-in is required. Re-run without --headless.");
    }
  }

  await page.goto(PHOTOS_URL, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2500);
  if (page.url().includes("accounts.google.com")) {
    throw new Error("Google Photos is not signed in.");
  }
}

async function visibleMedia(page) {
  return page.locator(
    [
      '[data-id][role="checkbox"]',
      '[aria-label^="Select photo"]',
      '[aria-label^="Select video"]',
    ].join(","),
  );
}

async function scanTimeline(page, options, logger) {
  const ids = new Set();
  let noGrowth = 0;
  let lastSize = 0;

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(options.scrollDelayMs);

  while (noGrowth < options.maxNoGrowthScrolls) {
    const discovered = await page.locator('a[href*="/photo/"], a[href*="/video/"]').evaluateAll(
      (nodes) => nodes.map((node) => node.getAttribute("href")).filter(Boolean),
    );
    for (const id of discovered) ids.add(id);

    if (ids.size === lastSize) noGrowth += 1;
    else noGrowth = 0;
    lastSize = ids.size;

    await logger.log("Timeline scan progress", { uniqueItems: ids.size, noGrowth });
    await page.evaluate(() => {
      const amount = Math.max(window.innerHeight * 0.85, 700);
      window.scrollBy(0, amount);
    });
    await page.waitForTimeout(options.scrollDelayMs);
  }

  await mkdir("progress", { recursive: true });
  const report = {
    scannedAt: timestamp(),
    totalUniqueItems: ids.size,
    note: "Count is based on unique media URLs discovered while scrolling the virtualized Photos timeline.",
  };
  await writeFile("progress/latest-count.json", `${JSON.stringify(report, null, 2)}\n`, "utf8");
  return report;
}

async function selectNextBatch(page, batchSize, logger) {
  let selected = 0;
  let noGrowth = 0;
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(700);

  while (selected < batchSize && noGrowth < 10) {
    const before = selected;
    const candidates = visibleMedia(page);
    const count = await candidates.count();

    for (let i = 0; i < count && selected < batchSize; i += 1) {
      const candidate = candidates.nth(i);
      const checked = await candidate.getAttribute("aria-checked").catch(() => null);
      if (checked === "true") continue;
      try {
        await candidate.click({ position: { x: 16, y: 16 }, timeout: 1200 });
        selected += 1;
      } catch {
        // Virtualized tiles can disappear while the page settles; continue scanning.
      }
    }

    noGrowth = selected === before ? noGrowth + 1 : 0;
    await logger.log("Selection progress", { selected, target: batchSize });
    await page.evaluate(() => window.scrollBy(0, Math.max(window.innerHeight * 0.8, 650)));
    await page.waitForTimeout(650);
  }
  return selected;
}

async function clearSelection(page) {
  await page.keyboard.press("Escape").catch(() => {});
  const clear = page.getByRole("button", { name: /clear selection|cancel/i }).first();
  if (await clear.isVisible().catch(() => false)) await clear.click();
}

async function moveSelectionToTrash(page, selected, logger) {
  const trash = page.getByRole("button", { name: /move to trash|trash|delete/i }).first();
  if (!(await trash.isVisible().catch(() => false))) {
    throw new Error("Trash button was not found. Google Photos may have changed its interface.");
  }
  await trash.click();

  const confirm = page.getByRole("button", { name: /move to trash|trash|delete/i }).last();
  await confirm.waitFor({ state: "visible", timeout: 5000 });
  await confirm.click();
  await page.waitForTimeout(1500);
  await logger.log("Moved batch to Trash", { selected });
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) return printHelp();

  const logger = await makeLogger();
  await logger.log("Starting", {
    mode: options.execute ? "EXECUTE" : "DRY_RUN",
    countOnly: options.countOnly,
    batchSize: options.batchSize,
    userDataDir: options.userDataDir,
  });

  const launchArgs = options.profileDirectory
    ? [`--profile-directory=${options.profileDirectory}`]
    : [];
  const context = await chromium.launchPersistentContext(options.userDataDir, {
    channel: "chrome",
    headless: options.headless,
    args: launchArgs,
    viewport: null,
  });

  try {
    const page = context.pages()[0] ?? (await context.newPage());
    await waitForSignedInTimeline(page, options, logger);

    const report = await scanTimeline(page, options, logger);
    console.log(`\nDiscovered total: ${report.totalUniqueItems} photos/videos`);
    console.log(`Suggested sections: ${Math.ceil(report.totalUniqueItems / options.batchSize)} batch(es) of up to ${options.batchSize}.\n`);
    if (options.countOnly) return;

    let batch = 1;
    while (true) {
      const selected = await selectNextBatch(page, options.batchSize, logger);
      if (selected === 0) {
        await logger.log("No more selectable timeline items found");
        break;
      }

      if (!options.execute) {
        await logger.log("DRY_RUN batch ready; no deletion performed", { batch, selected });
        await clearSelection(page);
        break;
      }

      const answer = await prompt(
        `Batch ${batch} has ${selected} selected. Type TRASH ${selected} to move only this batch to Trash, or anything else to stop: `,
      );
      if (answer !== `TRASH ${selected}`) {
        await logger.log("Stopped before trash operation", { batch, selected });
        await clearSelection(page);
        break;
      }

      await moveSelectionToTrash(page, selected, logger);
      await writeFile(
        "progress/latest-batch.json",
        `${JSON.stringify({ completedAt: timestamp(), batch, selected }, null, 2)}\n`,
        "utf8",
      );
      const next = await prompt("Batch complete. Type NEXT to prepare another batch, or press Enter to stop: ");
      if (next !== "NEXT") break;
      batch += 1;
      await page.goto(PHOTOS_URL, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(1800);
    }
  } finally {
    await context.close();
    await logger.log("Finished; Trash was not emptied");
  }
}

main().catch((error) => {
  console.error(`ERROR: ${error.message}`);
  process.exitCode = 1;
});
