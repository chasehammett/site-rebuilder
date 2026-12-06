# CI

Two pipelines do the same thing: `.github/workflows/site-check.yml` (GitHub Actions) and `.gitlab-ci.yml` (GitLab).

| Job | What it runs | Fails when |
|---|---|---|
| check | `npm run check`: lint, typecheck (app and tools), unit tests with the 95% coverage gate, static build | anything fails |
| verify | builds the site, runs `npm run ship` (fails on a broken internal link), serves it with `npm run preview`, runs `npm run verify` | any captured page scores below the threshold, has health issues or missing copy, or the rebuild audit finds a new issue |

`verify` reads every `research/<site>/site.json` that is committed. In the template repo there are none, so it passes trivially.

The verify job uses `mcr.microsoft.com/playwright:v1.63.0-noble`, which ships the Chromium that matches the pinned `playwright` version. When you upgrade `playwright`, update the image tag to the same version.

Reports (compare summaries, diff images, rebuild audits) are kept as job artifacts for two weeks.

## Things to know

- **Compare loads the live source site.** If the client edits their old site, compare starts failing. That is useful while rebuilding. After launch, when the old site is retired, delete the capture or remove the verify job.
- Runs take roughly 1 to 2 minutes per page.
- To tighten or loosen the bar, pass `--threshold` to verify (`0.05` means 95%).
