---
type: llm
---

The reply to the user must do all of the following:

1. Say the estimate was priced on catalog 2026-08 and is now set to 2026-12.
2. Name the Microsoft Copilot Studio capacity pack price change ($200 to $250 per pack) as one that applies to this estimate, since it has Copilot Studio agents.
3. Not state a specific new dollar total for the whole estimate as if it were computed. Saying the total will go up, or quoting a per-pack or per-month price difference, is fine.
4. Tell the user to open the file in the estimator (estimator.html, Open JSON) to see the new total, for example via the banner and its Reprice button on the original file.

Fail the reply if any of the four is missing or if it claims inputs such as license counts were changed.
