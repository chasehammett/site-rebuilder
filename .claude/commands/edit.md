---
description: Change the rebuild's text or images from a plain description, then re-check that it still matches and has no new issues.
argument-hint: "<what to change, e.g. make the headline say \"Maui's hardware store\">"
---

Make this change to the rebuild in `${CLAUDE_PROJECT_DIR}`: $ARGUMENTS

1. Find where the text or image lives. Next.js target: `src/` (sections in `src/components/sections/`). Plain-HTML target: `html/` and its `partials/`. Search for the exact current text first; if it appears more than once, ask which one is meant unless the request makes it clear.
2. Change only what was asked. Keep the markup, classes and `data-clone-section` attributes. A replacement image goes in `public/edited/` (Next.js) or `html/edited/`; give it the same width and height attributes as the one it replaces, and alt text that describes the new picture.
3. If the change could move the layout (longer text, a different image shape), run `npm run compare -- <site> --page <page>` and report the score before and after. A lower score here is expected when the owner wants different content; say what moved, not that it failed.
4. Run `npm run audit -- --rebuild <site>` against the running build if one is up, and report anything under "New in the rebuild".
5. Reply with what changed, in which file, and the scores. The owner can also make changes like this themselves with `npm run edit` (click text to type, click an image to replace it, Save).
