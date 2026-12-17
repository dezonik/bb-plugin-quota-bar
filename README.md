# bb-plugin-quota-bar

![Quota Bar in BB sidebar footer](./screenshots/footer-bar.png)

A [BB](https://getbb.app) plugin that replaces the sidebar footer Provider usage icon with a compact remaining-quota bar and reset countdown for every active provider (Codex, Claude Code, Google Antigravity, Grok Build, OpenCode, and any other `provider-usage.v1` source).

## Features

- **Bottleneck tracking:** For each provider, displays the window with the lowest remaining capacity (`5h` vs `7d`) as a remaining-capacity progress bar (`0%` = limit reached) with color thresholds (`>30%` green, `11–30%` amber, `≤10%` red).
- **Reset countdowns:** Shows compact time until reset (`5d`, `4h`, `45m`) beside each provider icon; hover for full per-window remaining percentages and exact reset times.
- **Native popup:** Clicking the bar opens BB's built-in Provider usage popover.
- **Auto-refresh:** Updates automatically after agent turns settle (`thread.idle`) and every 2 minutes while visible.

## Install

```sh
bb plugin install https://github.com/dezonik/bb-plugin-quota-bar
```

## Development

```sh
npm install
npx tsc -p tsconfig.json
bb plugin build .
bb plugin install .
```

## Provider order and Antigravity profiles

Reorder providers in **Settings → Providers** to change the order in both the footer and its tooltip.
Providers without usage data may be absent.

If you run a second Antigravity profile, register it as an ACP agent with ID
`antigravity-2` and enable `providerUsage`. Quota Bar shows separate limits for
`acp-antigravity` and `acp-antigravity-2`. Both use the Antigravity icon in BB
and share the same display preferences. Each profile needs its own sign-in.
