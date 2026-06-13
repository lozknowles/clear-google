# AGENTS.md

## Project intent

Maintain a cautious, user-confirmed Google Photos cleanup CLI. Data loss
prevention is more important than speed.

## Guardrails

- Keep dry-run as the default.
- Never add an automatic empty-trash action.
- Require confirmation immediately before every destructive batch.
- Do not store account passwords, cookies, tokens, or profile data in Git.
- Keep selectors accessible-name based where possible and fail closed if the
  Trash control cannot be identified unambiguously.
- Preserve local logs and progress files as ignored runtime artifacts.

## Verification

Run:

```powershell
npm run check
npm run count
npm run dry-run
```

Only test `--execute` against an account and selection explicitly approved for
trash operations.
