---
description: Audit any website for SEO, accessibility, performance, reliability, security, content and conversion issues, and summarise what to fix.
argument-hint: "<url> [--crawl]"
---

Run `npm run audit -- $ARGUMENTS` in `${CLAUDE_PROJECT_DIR}`. Then read `research/<site>/audit.md` and `docs/audit-checks.md`, and give the user:

1. The headline: counts by severity, and the three issues that matter most for this business.
2. Each high and medium issue in plain language: what is wrong, where, why it matters, and the fix.
3. Which items need hosting changes or the owner's input rather than code.

Before calling a link broken, check whether it is under "Links that refused the automated check"; those may be fine.
