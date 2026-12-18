See your lowest remaining quota window and its reset countdown for every active provider without leaving the thread list.

## What you get

- The footer and tooltip follow the order you set in **Settings → Providers**.
- Up to three Antigravity profiles can show separate limits with the same icon. Use ACP agent IDs `antigravity-2` and `antigravity-3` for additional profiles and enable `providerUsage`.
- **Live sidebar footer indicator:** Replaces the default Provider usage chart icon with a compact strip showing each installed provider's icon, reset countdown (`5d`, `4h`, `45m`), and a remaining-capacity progress bar (`0%` means exhausted).
- **Automatic bottleneck tracking:** Picks the window with the lowest remaining quota for each provider. If your 7-day quota is lower than your 5-hour quota, it tracks the 7-day window; as soon as the 5-hour window drops lower, it switches to the 5-hour window.
- **Native Provider usage popup:** Clicking the indicator opens BB's built-in Provider usage popover for the full per-window breakdown. Hovering shows exact remaining percentages and reset times in a tooltip.
- **Automatic provider discovery:** Reads every provider that implements BB's `provider-usage.v1` contract (including Codex, Claude Code, Antigravity, Grok Build, and OpenCode) and refreshes after turns finish.

## Settings

Configure behavior under **Settings -> Installed plugins -> Quota Bar**:

- **Show signed-out providers:** Toggle whether installed but signed-out providers appear in the footer bar.
- **Include Antigravity Claude & GPT windows:** Include or exclude Antigravity's third-party model quota group.
- **Antigravity footer indicator:** Choose whether the Antigravity bar tracks Gemini windows only or all windows including Claude.

## Requirements

- BB's built-in **Provider usage** plugin (`bb--provider-usage`) enabled so clicking the bar opens the native usage popover.
- At least one supported provider CLI installed and signed in on the BB host (such as Codex, Claude Code, or Google Antigravity).
