import { Component, useEffect, useState, type ReactNode } from "react";
import {
  definePluginApp,
  experimental_ProviderIcon as ProviderIcon,
  experimental_useProviders as useProviders,
  useRealtime,
  useRealtimeConnectionState,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import { antigravityIds } from "./antigravity";
import type { ProviderSnapshot, UsageSnapshot, uiRpcContract } from "./server";

const USAGE_UPDATED_CHANNEL = "usage-updated";
const POLL_INTERVAL_MS = 120_000;
const CLOCK_TICK_MS = 30_000;
const PILL_ATTR = "data-bb-usage-pill";
const REPLACED_ATTR = "data-bb-qb-replaced";
const OPEN_ATTR = "data-bb-qb-open";

interface ProviderMeta {
  id: string;
  logoUrl?: string | null;
  order: number;
  icon?: { glyph: string } | string | null;
  strings?: {
    iconTint?: { light: string; dark: string } | null;
  } | null;
}

interface SharedUsageState {
  snapshot: UsageSnapshot | null;
  isLoading: boolean;
  providersById: Record<string, ProviderMeta>;
}

const sharedState: SharedUsageState = {
  snapshot: null,
  isLoading: true,
  providersById: {},
};

const listeners = new Set<() => void>();

function notifyListeners() {
  for (const listener of listeners) {
    listener();
  }
}

function useUsageStore(): SharedUsageState {
  const [, setTick] = useState(0);
  useEffect(() => {
    const onChange = () => setTick((t) => t + 1);
    listeners.add(onChange);
    const clock = window.setInterval(onChange, CLOCK_TICK_MS);
    return () => {
      listeners.delete(onChange);
      window.clearInterval(clock);
    };
  }, []);
  return sharedState;
}

/**
 * Invisible app-level keeper mounted inside our plugin's PluginSlotMount.
 * Owns RPC + realtime + provider metadata so the host-rendered footer icon
 * never needs plugin-slot React context.
 */
function UsageDataKeeper() {
  const rpc = useRpc<typeof uiRpcContract>();
  const connectionState = useRealtimeConnectionState();
  const { providers } = useProviders();

  useEffect(() => {
    const next: Record<string, ProviderMeta> = {};
    for (const [order, p] of providers.entries()) {
      next[p.id] = {
        order,
        id: p.id,
        logoUrl: p.logoUrl,
        icon: p.icon,
        strings: p.strings,
      };
    }
    sharedState.providersById = next;
    notifyListeners();
  }, [providers]);

  useEffect(() => {
    let cancelled = false;
    let inFlight = false;

    const load = async (refresh: boolean) => {
      if (inFlight && !refresh) return;
      inFlight = true;
      try {
        const result = await rpc.call("usage_snapshot", { refresh });
        if (cancelled) return;
        sharedState.snapshot = result;
      } catch {
        // Keep last known snapshot on transient fetch error
      } finally {
        inFlight = false;
        if (!cancelled) {
          sharedState.isLoading = false;
          notifyListeners();
        }
      }
    };

    void load(false);

    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") {
        void load(false);
      }
    }, POLL_INTERVAL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [rpc]);

  useRealtime(USAGE_UPDATED_CHANNEL, () => {
    void rpc
      .call("usage_snapshot", { refresh: false })
      .then((result) => {
        sharedState.snapshot = result;
        sharedState.isLoading = false;
        notifyListeners();
      })
      .catch(() => {});
  });

  useEffect(() => {
    if (connectionState === "connected" && sharedState.snapshot !== null) {
      void rpc
        .call("usage_snapshot", { refresh: false })
        .then((result) => {
          sharedState.snapshot = result;
          notifyListeners();
        })
        .catch(() => {});
    }
  }, [connectionState, rpc]);

  return null;
}

function FallbackProviderGlyph({ providerId }: { providerId: string }) {
  if (providerId === "codex") {
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <polygon points="8,1.75 13.5,4.9 13.5,11.1 8,14.25 2.5,11.1 2.5,4.9" />
        <circle cx="8" cy="8" r="2.1" />
      </svg>
    );
  }
  if (providerId === "claude-code") {
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        aria-hidden="true"
      >
        <line x1="8" y1="2" x2="8" y2="14" />
        <line x1="2.8" y1="5" x2="13.2" y2="11" />
        <line x1="13.2" y1="5" x2="2.8" y2="11" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M8 1.2c.4 3.4 1.8 5.2 6.8 6.8-5 1.6-6.4 3.4-6.8 6.8-.4-3.4-1.8-5.2-6.8-6.8 5-1.6 6.4-3.4 6.8-6.8Z" />
    </svg>
  );
}

class IconBoundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

function SafeProviderGlyph({
  providerId,
  meta,
}: {
  providerId: string;
  meta: ProviderMeta | undefined;
}) {
  return (
    <span className="bb-qb-icon">
      <IconBoundary fallback={<FallbackProviderGlyph providerId={providerId} />}>
        <ProviderIcon
          providerKind="agent"
          provider={meta ?? { id: providerId }}
          className="bb-qb-icon-svg"
          aria-hidden="true"
        />
      </IconBoundary>
    </span>
  );
}

function toneClass(percent: number | null): string {
  if (percent === null) return "bb-qb-muted";
  if (percent <= 10) return "bb-qb-critical";
  if (percent <= 30) return "bb-qb-warn";
  return "bb-qb-ok";
}

function barToneClass(percent: number): string {
  if (percent <= 10) return "bb-qb-bar-critical";
  if (percent <= 30) return "bb-qb-bar-warn";
  return "bb-qb-bar-ok";
}

function formatCompactReset(resetsAt: string | null): string | null {
  if (!resetsAt) return null;
  const targetMs = Date.parse(resetsAt);
  if (!Number.isFinite(targetMs)) return null;
  const diffMs = targetMs - Date.now();
  if (diffMs <= 0) return "0m";

  const totalMinutes = diffMs / 60_000;
  const totalHours = totalMinutes / 60;
  if (totalHours >= 24) {
    return `${Math.max(1, Math.round(totalHours / 24))}d`;
  }
  if (totalHours >= 1) {
    return `${Math.max(1, Math.round(totalHours))}h`;
  }
  return `${Math.max(1, Math.round(totalMinutes))}m`;
}

function formatDetailedReset(resetsAt: string | null): string | null {
  if (!resetsAt) return null;
  const targetMs = Date.parse(resetsAt);
  if (!Number.isFinite(targetMs)) return null;
  const diffMs = targetMs - Date.now();
  if (diffMs <= 0) return "resetting";

  const totalMinutes = Math.floor(diffMs / 60_000);
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;
  if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours > 0) return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  return `${Math.max(1, minutes)}m`;
}

function buildProviderTooltip(provider: ProviderSnapshot): string {
  if (provider.status !== "ok") {
    return `${provider.displayName}: ${provider.status.replaceAll("_", " ")}`;
  }
  if (provider.windows.length === 0) {
    return `${provider.displayName}: no windows`;
  }
  const parts = provider.windows.map((w) => {
    const reset = formatDetailedReset(w.resetsAt);
    const meta = w.disabled ? "paused" : reset;
    return meta
      ? `${w.label} ${w.remainingPercent}% (${meta})`
      : `${w.label} ${w.remainingPercent}%`;
  });
  return `${provider.displayName}: ${parts.join(" · ")}`;
}

function FooterUsagePill() {
  const { snapshot, isLoading, providersById } = useUsageStore();
  const rank = (id: string) => providersById[id]?.order ?? Number.MAX_SAFE_INTEGER;
  const providers = [...(snapshot?.providers ?? [])].sort(
    (a, b) => rank(a.providerId) - rank(b.providerId),
  );

  const tooltip =
    providers.length > 0
      ? providers.map(buildProviderTooltip).join("\n")
      : "Provider usage (remaining)";

  if (isLoading && providers.length === 0) {
    return (
      <span
        data-bb-plugin="quota-bar"
        {...{ [PILL_ATTR]: "true" }}
        className="bb-qb-pill"
        title={tooltip}
      >
        <span className="bb-qb-val bb-qb-muted">…</span>
      </span>
    );
  }

  return (
    <span
      data-bb-plugin="quota-bar"
      {...{ [PILL_ATTR]: "true" }}
      className="bb-qb-pill"
      title={tooltip}
    >
      {providers.map((provider) => {
        const pct = provider.status === "ok" ? provider.headlinePercent : null;
        const resetLabel =
          provider.status === "ok"
            ? formatCompactReset(provider.headlineResetsAt)
            : null;
        const text = resetLabel ?? (pct !== null ? `${pct}%` : "—");

        return (
          <span key={provider.providerId} className="bb-qb-item">
            <span className="bb-qb-row">
              <SafeProviderGlyph
                providerId={provider.providerId}
                meta={providersById[provider.providerId]}
              />
              <span className={`bb-qb-val ${toneClass(pct)}`}>{text}</span>
            </span>
            {pct !== null ? (
              <span className="bb-qb-track" aria-hidden="true">
                <span
                  className={`bb-qb-fill ${barToneClass(pct)}`}
                  style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
                />
              </span>
            ) : null}
          </span>
        );
      })}
    </span>
  );
}

function findPillButton(): HTMLButtonElement | null {
  return document.querySelector(`[${PILL_ATTR}="true"]`)?.closest("button") ?? null;
}

function findNativeProviderUsageButton(): HTMLButtonElement | null {
  const buttons = Array.from(document.querySelectorAll("button"));
  for (const button of buttons) {
    if (button.querySelector(`[${PILL_ATTR}="true"]`)) continue;
    const aria = (button.getAttribute("aria-label") ?? "").trim().toLowerCase();
    const title = (button.getAttribute("title") ?? "").trim().toLowerCase();
    const dataAttrs = Array.from(button.attributes)
      .filter((attr) => attr.name.startsWith("data-"))
      .map((attr) => attr.value.toLowerCase());

    if (
      aria === "provider usage" ||
      title === "provider usage" ||
      dataAttrs.some((v) => v.includes("bb--provider-usage"))
    ) {
      return button;
    }
  }
  return null;
}

function isNativeButtonOpen(button: HTMLButtonElement): boolean {
  return (
    button.getAttribute("aria-expanded") === "true" ||
    button.getAttribute("aria-pressed") === "true" ||
    button.getAttribute("data-state") === "open" ||
    button.getAttribute("data-active") === "true"
  );
}

function triggerNativeProviderUsagePopup(): boolean {
  const nativeBtn = findNativeProviderUsageButton();
  if (!nativeBtn) return false;
  nativeBtn.click();
  return true;
}

const PILL_STYLES = `
ul:has([${PILL_ATTR}="true"]) > li > button,
ul:has([${PILL_ATTR}="true"]) > li > button > span,
ul:has([${PILL_ATTR}="true"]) > li > button svg {
  color: var(--sidebar-foreground, var(--foreground)) !important;
}
li:has(> button[${REPLACED_ATTR}="true"]),
button[${REPLACED_ATTR}="true"] {
  position: absolute !important;
  width: 0 !important;
  height: 0 !important;
  min-width: 0 !important;
  padding: 0 !important;
  margin: 0 !important;
  border: 0 !important;
  overflow: hidden !important;
  opacity: 0 !important;
  pointer-events: none !important;
}
li:has(button [${PILL_ATTR}="true"]) {
  width: auto !important;
  min-width: max-content !important;
  max-width: none !important;
  flex: 0 0 auto !important;
  overflow: visible !important;
}
button:has([${PILL_ATTR}="true"]) {
  width: max-content !important;
  min-width: max-content !important;
  max-width: none !important;
  height: 28px !important;
  padding: 0 6px !important;
  border-radius: 6px !important;
  border: 0 !important;
  background: transparent !important;
  display: inline-flex !important;
  align-items: center !important;
  justify-content: center !important;
  flex: 0 0 auto !important;
  overflow: visible !important;
  gap: 0 !important;
}
button:has([${PILL_ATTR}="true"]) *:has([${PILL_ATTR}="true"]) {
  width: auto !important;
  height: auto !important;
  min-width: max-content !important;
  max-width: none !important;
  overflow: visible !important;
  display: inline-flex !important;
  align-items: center !important;
}
button:has([${PILL_ATTR}="true"]):hover {
  background: var(--sidebar-accent, var(--accent, color-mix(in oklab, var(--muted) 75%, transparent))) !important;
}
button[${OPEN_ATTR}="true"]:has([${PILL_ATTR}="true"]) {
  background: var(--sidebar-accent, var(--accent, color-mix(in oklab, var(--muted) 90%, transparent))) !important;
}
[${PILL_ATTR}="true"].bb-qb-pill {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  white-space: nowrap;
  line-height: 1;
  width: max-content;
}
[${PILL_ATTR}="true"] .bb-qb-item {
  display: inline-flex;
  flex-direction: column;
  gap: 2.5px;
  min-width: 24px;
}
[${PILL_ATTR}="true"] .bb-qb-row {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
[${PILL_ATTR}="true"] .bb-qb-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 11px;
  height: 11px;
  flex-shrink: 0;
  color: var(--sidebar-foreground, var(--foreground));
}
[${PILL_ATTR}="true"] .bb-qb-icon svg,
[${PILL_ATTR}="true"] .bb-qb-icon img,
[${PILL_ATTR}="true"] .bb-qb-icon > span {
  width: 11px !important;
  height: 11px !important;
  max-width: 11px !important;
  max-height: 11px !important;
}
[${PILL_ATTR}="true"] .bb-qb-val {
  font-size: 10.5px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  letter-spacing: -0.01em;
}
[${PILL_ATTR}="true"] .bb-qb-ok {
  color: var(--sidebar-foreground, var(--foreground)) !important;
}
[${PILL_ATTR}="true"] .bb-qb-warn {
  color: #f59e0b !important;
}
[${PILL_ATTR}="true"] .bb-qb-critical {
  color: var(--destructive) !important;
}
[${PILL_ATTR}="true"] .bb-qb-muted {
  color: var(--muted-foreground) !important;
}
[${PILL_ATTR}="true"] .bb-qb-track {
  display: block;
  width: 100%;
  height: 2px;
  border-radius: 999px;
  overflow: hidden;
  background: color-mix(in oklab, var(--muted-foreground) 24%, transparent);
}
[${PILL_ATTR}="true"] .bb-qb-fill {
  display: block;
  height: 100%;
  border-radius: 999px;
}
[${PILL_ATTR}="true"] .bb-qb-bar-ok {
  background: #10b981;
}
[${PILL_ATTR}="true"] .bb-qb-bar-warn {
  background: #f59e0b;
}
[${PILL_ATTR}="true"] .bb-qb-bar-critical {
  background: var(--destructive);
}
`;

// BB's ACP registry mark, also used for the custom profile.
function AntigravityIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" width="16" height="16" className={className} aria-hidden="true">
      <path d="M14.1452 14.6818C14.9937 15.3182 16.2664 14.894 15.0997 13.7273C11.5998 10.3333 12.3421 1 7.99366 1C3.64518 1 4.3876 10.3333 0.887603 13.7273C-0.385123 15 0.993664 15.3182 1.84215 14.6818C5.13002 12.4545 4.9179 8.5303 7.99366 8.5303C11.0694 8.5303 10.8573 12.4545 14.1452 14.6818Z" fill="currentColor"/>
    </svg>
  );
}

export default definePluginApp((app) => {
  for (const providerId of antigravityIds) {
    app.slots.experimental_providerIcon({ providerKind: "agent", providerId, icon: AntigravityIcon });
  }

  app.slots.experimental_appOverlay({
    id: "usage-data-keeper",
    component: UsageDataKeeper,
  });

  app.experimental_icons.register({
    name: "quota-bar-pill",
    component: FooterUsagePill,
  });

  app.contentScripts.register({
    id: "usage-footer-pill-layout",
    mount({ signal }) {
      const styleEl = document.createElement("style");
      styleEl.setAttribute("data-bb-plugin-style", "quota-bar-pill");
      styleEl.textContent = PILL_STYLES;
      document.head.appendChild(styleEl);

      let rafId: number | null = null;
      let replacedBtn: HTMLButtonElement | null = null;
      let styledPillBtn: HTMLButtonElement | null = null;

      const clearAttr = (attr: string) => {
        for (const el of Array.from(document.querySelectorAll(`[${attr}]`))) {
          el.removeAttribute(attr);
        }
      };

      const syncFooterButtons = () => {
        rafId = null;
        const pillBtn = findPillButton();
        const nativeBtn = findNativeProviderUsageButton();

        if (styledPillBtn && styledPillBtn !== pillBtn) {
          styledPillBtn.removeAttribute(OPEN_ATTR);
          styledPillBtn = null;
        }
        if (replacedBtn && replacedBtn !== nativeBtn) {
          replacedBtn.removeAttribute(REPLACED_ATTR);
          replacedBtn = null;
        }

        if (pillBtn && nativeBtn) {
          if (nativeBtn.getAttribute(REPLACED_ATTR) !== "true") {
            nativeBtn.setAttribute(REPLACED_ATTR, "true");
          }
          replacedBtn = nativeBtn;

          const open = isNativeButtonOpen(nativeBtn);
          if (open) {
            if (pillBtn.getAttribute(OPEN_ATTR) !== "true") {
              pillBtn.setAttribute(OPEN_ATTR, "true");
            }
          } else if (pillBtn.hasAttribute(OPEN_ATTR)) {
            pillBtn.removeAttribute(OPEN_ATTR);
          }
          styledPillBtn = pillBtn;
        } else if (nativeBtn && nativeBtn.hasAttribute(REPLACED_ATTR)) {
          nativeBtn.removeAttribute(REPLACED_ATTR);
          replacedBtn = null;
        }
      };

      const scheduleSync = () => {
        if (rafId === null) {
          rafId = window.requestAnimationFrame(syncFooterButtons);
        }
      };

      const observer = new MutationObserver(scheduleSync);
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ["aria-expanded", "aria-pressed", "data-state", "data-active"],
      });

      syncFooterButtons();

      const cleanup = () => {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
          rafId = null;
        }
        observer.disconnect();
        clearAttr(REPLACED_ATTR);
        clearAttr(OPEN_ATTR);
        replacedBtn = null;
        styledPillBtn = null;
        styleEl.remove();
      };

      signal.addEventListener("abort", cleanup, { once: true });
      return cleanup;
    },
  });

  app.experimental_sidebarFooter.register({
    kind: "action",
    id: "usage-remaining",
    label: "Provider usage",
    icon: "quota-bar-pill",
    onActivate({ navigate }) {
      if (!triggerNativeProviderUsagePopup()) {
        const navWithMgmt = navigate as typeof navigate & {
          experimental_toPluginManagement?: (pluginId: string) => void;
        };
        if (typeof navWithMgmt.experimental_toPluginManagement === "function") {
          navWithMgmt.experimental_toPluginManagement("bb--provider-usage");
        } else {
          navigate.experimental_toSettings();
        }
      }
    },
  });
});
