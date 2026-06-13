# Google Photos Batch Trash

A cautious Playwright CLI for scanning the main Google Photos timeline and moving
photos/videos to Trash in confirmed batches. It **never empties Trash**.

## Safety model

- `DRY_RUN` is the default.
- `--count-only` scans without selecting or deleting.
- `--execute` still requires typing `TRASH <selected-count>` before every batch.
- After a completed batch, the CLI stops unless you type `NEXT`.
- Logs and checkpoints are stored locally under `logs/` and `progress/`.
- The script never navigates to the Trash page and contains no empty-trash action.

Google Photos is a virtualized web application and its private DOM can change.
Run `npm run count` and `npm run dry-run` before enabling execution. Verify the
visible selection in the browser before confirming each batch.

## Install

Requirements: Node.js 20+, Google Chrome, Git.

```powershell
npm install
```

The default profile is the project-local `.google-photos-profile` directory.
On the first run, sign in in the opened Chrome window. The session is reused on
later runs.

To try an existing Chrome profile, fully close Chrome first:

```powershell
node src/google-photos-cleanup.mjs --count-only `
  --user-data-dir "$env:LOCALAPPDATA\Google\Chrome\User Data" `
  --profile-directory "Default"
```

Using a dedicated profile is safer and avoids Chrome profile lock errors.

## Count and plan

```powershell
npm run count
```

The script scrolls from the newest end of the main Photos timeline, collects
unique photo/video URLs, and stops after repeated scrolls reveal no new IDs. It
writes `progress/latest-count.json` and reports:

- The discovered total number of photos and videos.
- The number of sections needed at the configured batch size.

Because Google does not expose a public exact timeline count and virtualizes old
items, treat the result as a discovered count. Increase
`--max-no-growth-scrolls` and `--scroll-delay-ms` for very large or slow
libraries.

## Dry run and deletion

```powershell
npm run dry-run
npm run trash
```

The intended cleanup plan is oldest/newest timeline sections of approximately
1,000 items. For each section:

1. Prepare a selection of up to 1,000 timeline items.
2. Visually inspect the selected date range and count.
3. Type the exact confirmation requested.
4. Let Google Photos move the batch to Trash.
5. Review the log/checkpoint, then type `NEXT` only when ready.

Google Photos may limit or alter bulk selection. If 1,000 is unreliable, use
`--batch-size 250` or `500`. Items in Trash remain recoverable until Google
removes them under its retention policy or you manually empty Trash.

## Activate and push a remote

The activation CLI supports GitHub and GitLab. It does not store credentials in
the remote URL or Git config. Existing Git Credential Manager credentials are
used by default:

```powershell
npm run activate -- --provider github --repo OWNER/REPO --push
npm run activate -- --provider gitlab --repo GROUP/REPO --push
```

Or provide a personal access token through an environment variable:

```powershell
$env:GITHUB_TOKEN = "your-token"
npm run activate -- --provider github --repo OWNER/REPO `
  --token-env GITHUB_TOKEN --push
Remove-Item Env:GITHUB_TOKEN
```

Use `GITLAB_TOKEN` similarly. Tokens need repository write permission. Avoid
putting a token directly in a command argument because command history and
process inspection can expose it.

## Important limitations

- Google Photos has no supported public API for bulk trashing a personal
  timeline. This automation depends on visible UI labels and may need selector
  updates after a Google redesign.
- Exact media type totals are not reliably exposed by the timeline; the report
  counts combined photos/videos.
- Partner-shared, archived, locked-folder, or account-specific items may not be
  represented in the main Photos timeline.
