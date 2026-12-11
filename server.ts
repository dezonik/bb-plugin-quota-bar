import {
  defineRpcContract,
  type BbPluginApi,
} from "@get-bb/plugin-sdk";
import { z } from "zod";

export const USAGE_UPDATED_CHANNEL = "usage-updated";
const ANTIGRAVITY_PROVIDER_ID = "acp-antigravity";

const scopeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("shared") }).strict(),
  z
    .object({
      kind: z.literal("host"),
      hostId: z.string().min(1),
      hostName: z.string().min(1),
    })
    .strict(),
]);

const resourceSchema = z
  .object({
    accountKey: z.string().min(1).nullable().default(null),
    id: z.string().min(1),
    providerId: z.string().min(1),
    label: z.string().min(1),
    scope: scopeSchema,
  })
  .strict();

const listResourcesOutputSchema = z
  .object({
    label: z.string().min(1).optional(),
    resources: z.array(resourceSchema),
  })
  .strict();

const planSchema = z
  .object({
    id: z.string().min(1),
    multiplier: z.number().int().positive().nullable(),
  })
  .strict()
  .nullable()
  .default(null);

const costSchema = z
  .object({
    usedUsdCents: z.number().min(0),
    limitUsdCents: z.number().positive(),
  })
  .strict()
  .nullable();

const windowKindSchema = z.enum(["five-hour", "daily", "weekly", "custom"]);
type WindowKind = z.infer<typeof windowKindSchema>;

const usageWindowSchema = z
  .object({
    kind: windowKindSchema.default("custom"),
    id: z.string().min(1),
    label: z.string().min(1),
    usedPercent: z.number().min(0),
    resetsAt: z.string().nullable(),
    model: z.string().nullable(),
    cost: costSchema,
  })
  .strict();

const baseUsageFields = {
  plan: planSchema,
  accountEmail: z.string().nullable(),
  planLabel: z.string().nullable(),
};

const usageStateSchema = z.discriminatedUnion("status", [
  z
    .object({
      status: z.literal("ok"),
      ...baseUsageFields,
      windows: z.array(usageWindowSchema),
    })
    .strict(),
  z
    .object({
      status: z.literal("not_installed"),
      ...baseUsageFields,
    })
    .strict(),
  z
    .object({
      status: z.literal("unauthenticated"),
      ...baseUsageFields,
    })
    .strict(),
  z
    .object({
      status: z.literal("expired"),
      ...baseUsageFields,
    })
    .strict(),
  z
    .object({
      status: z.literal("error"),
      ...baseUsageFields,
      message: z.string(),
    })
    .strict(),
]);

const getResourceOutputSchema = z
  .object({
    accountKey: z.string().min(1).nullable().default(null),
    observedAt: z.number().int().min(0).nullable(),
    usage: usageStateSchema,
  })
  .strict();

type UsageWindow = z.infer<typeof usageWindowSchema>;

const remainingWindowSchema = z
  .object({
    id: z.string().min(1),
    label: z.string().min(1),
    kind: windowKindSchema,
    group: z.enum(["primary", "claude", "other"]),
    remainingPercent: z.number().min(0).max(100),
    resetsAt: z.string().nullable(),
    disabled: z.boolean(),
    note: z.string().nullable(),
  })
  .strict();

const providerSnapshotSchema = z
  .object({
    providerId: z.string().min(1),
    displayName: z.string().min(1),
    status: z.enum(["ok", "not_installed", "unauthenticated", "expired", "error"]),
    planLabel: z.string().nullable(),
    accountEmail: z.string().nullable(),
    message: z.string().nullable(),
    observedAt: z.number().int().min(0).nullable(),
    headlinePercent: z.number().min(0).max(100).nullable(),
    headlineLabel: z.string().nullable(),
    headlineResetsAt: z.string().nullable(),
    sessionPercent: z.number().min(0).max(100).nullable(),
    weeklyPercent: z.number().min(0).max(100).nullable(),
    windows: z.array(remainingWindowSchema),
  })
  .strict();

const usageSnapshotOutputSchema = z
  .object({
    fetchedAt: z.number().int().min(0),
    hostName: z.string().nullable(),
    providers: z.array(providerSnapshotSchema),
  })
  .strict();

export type RemainingWindow = z.infer<typeof remainingWindowSchema>;
export type ProviderSnapshot = z.infer<typeof providerSnapshotSchema>;
export type UsageSnapshot = z.infer<typeof usageSnapshotOutputSchema>;

export const uiRpcContract = defineRpcContract({
  usage_snapshot: {
    input: z.object({
      refresh: z.boolean().optional(),
    }),
    output: usageSnapshotOutputSchema,
  },
});

function windowOrder(kind: WindowKind): number {
  switch (kind) {
    case "five-hour":
      return 0;
    case "daily":
      return 1;
    case "weekly":
      return 2;
    case "custom":
      return 3;
  }
}

function shortWindowCode(kind: WindowKind, fallbackName: string): string {
  switch (kind) {
    case "five-hour":
      return "5h";
    case "daily":
      return "24h";
    case "weekly":
      return "7d";
    case "custom": {
      const cleaned = fallbackName.replace(/\s*(limit\s*)?remaining$/i, "").trim();
      return cleaned.length > 0 ? cleaned : fallbackName;
    }
  }
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(100, Math.round(value)));
}

function classifyWindowGroup(
  providerId: string,
  window: UsageWindow,
): "primary" | "claude" | "other" {
  if (providerId !== ANTIGRAVITY_PROVIDER_ID) {
    return "primary";
  }
  const hint = `${window.model ?? ""} ${window.label}`.trim();
  if (/\bgemini\b/i.test(hint)) return "primary";
  if (/(claude|gpt|third[- ]party|3p)/i.test(hint)) return "claude";
  return "other";
}

function formatWindowLabel(
  providerId: string,
  groupKind: "primary" | "claude" | "other",
  window: UsageWindow,
): string {
  const code = shortWindowCode(window.kind, window.label);
  if (providerId === ANTIGRAVITY_PROVIDER_ID) {
    if (groupKind === "primary") return code;
    if (groupKind === "claude") return `${code} Claude`;
    const model = window.model?.trim();
    return model ? `${code} ${model}` : code;
  }
  if (window.model && window.model.trim().length > 0) {
    return `${code} ${window.model.trim()}`;
  }
  return code;
}

function mapProviderWindows(
  providerId: string,
  rawWindows: UsageWindow[],
  includeThirdPartyModels: boolean,
): RemainingWindow[] {
  // Detect depleted weekly groups on Antigravity where 5h is paused with usedPercent=0 & resetsAt=null
  const depletedWeeklyGroups = new Set<string>();
  if (providerId === ANTIGRAVITY_PROVIDER_ID) {
    for (const w of rawWindows) {
      if (w.kind === "weekly" && w.usedPercent >= 100) {
        depletedWeeklyGroups.add(classifyWindowGroup(providerId, w));
      }
    }
  }

  return rawWindows
    .map((w) => {
      const group = classifyWindowGroup(providerId, w);
      return { w, group };
    })
    .filter(({ group }) => includeThirdPartyModels || group !== "claude")
    .map(({ w, group }) => {
      const pausedByWeekly =
        providerId === ANTIGRAVITY_PROVIDER_ID &&
        w.kind === "five-hour" &&
        w.resetsAt === null &&
        w.usedPercent === 0 &&
        depletedWeeklyGroups.has(group);

      const remainingPercent = pausedByWeekly
        ? 0
        : clampPercent(100 - w.usedPercent);

      return {
        groupOrder: group === "primary" ? 0 : group === "claude" ? 1 : 2,
        winOrder: windowOrder(w.kind),
        win: {
          id: w.id,
          label: formatWindowLabel(providerId, group, w),
          kind: w.kind,
          group,
          remainingPercent,
          resetsAt: w.resetsAt,
          disabled: pausedByWeekly,
          note: pausedByWeekly ? "7d limit hit" : null,
        } satisfies RemainingWindow,
      };
    })
    .sort((a, b) => a.groupOrder - b.groupOrder || a.winOrder - b.winOrder)
    .map((entry) => entry.win);
}

function pickHeadline(
  windows: RemainingWindow[],
  preferPrimaryOnly: boolean,
): {
  headlinePercent: number | null;
  headlineLabel: string | null;
  headlineResetsAt: string | null;
  sessionPercent: number | null;
  weeklyPercent: number | null;
} {
  const primaryWindows = windows.filter((w) => w.group === "primary" && !w.disabled);
  const activeWindows = windows.filter((w) => !w.disabled);
  const candidates =
    preferPrimaryOnly && primaryWindows.length > 0
      ? primaryWindows
      : activeWindows.length > 0
        ? activeWindows
        : windows;

  let winner: RemainingWindow | null = null;
  for (const w of candidates) {
    if (winner === null || w.remainingPercent < winner.remainingPercent) {
      winner = w;
    }
  }

  const barSource = primaryWindows.length > 0 ? primaryWindows : candidates;
  const sessionWin = barSource.find((w) => w.kind === "five-hour");
  const weeklyWin = barSource.find((w) => w.kind === "weekly");

  return {
    headlinePercent: winner ? winner.remainingPercent : null,
    headlineLabel: winner ? winner.label : null,
    headlineResetsAt: winner ? winner.resetsAt : null,
    sessionPercent: sessionWin ? sessionWin.remainingPercent : null,
    weeklyPercent: weeklyWin ? weeklyWin.remainingPercent : null,
  };
}

function providerSortRank(providerId: string): number {
  switch (providerId) {
    case "codex":
      return 0;
    case "claude-code":
      return 1;
    case ANTIGRAVITY_PROVIDER_ID:
      return 2;
    case "acp-grok":
      return 3;
    case "acp-opencode":
      return 4;
    default:
      return 50;
  }
}

export default async function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    showSignedOutProviders: {
      type: "boolean",
      label: "Show signed-out providers",
      description:
        "Show installed providers that are currently signed out or unavailable in the footer bar.",
      default: true,
    },
    includeThirdPartyModels: {
      type: "boolean",
      label: "Include Antigravity Claude & GPT windows",
      description:
        "Include Antigravity's third-party model quota group (5h Claude / 7d Claude) in tooltips and calculations.",
      default: true,
    },
    pillAntigravityScope: {
      type: "select",
      label: "Antigravity footer indicator",
      description:
        "Choose which windows decide the bar shown next to the Antigravity icon in the sidebar footer.",
      options: ["gemini", "all"],
      experimental_optionLabels: {
        gemini: "Gemini only (lowest of 5h / 7d)",
        all: "All windows (lowest including Claude)",
      },
      default: "gemini",
    },
  });

  const lastGoodByProvider = new Map<string, ProviderSnapshot>();
  let idleNotifyTimer: ReturnType<typeof setTimeout> | null = null;

  settings.onChange(() => {
    bb.realtime.publish(USAGE_UPDATED_CHANNEL, { at: Date.now() });
  });

  bb.events.on("thread.idle", ({ thread }) => {
    if (idleNotifyTimer !== null) {
      clearTimeout(idleNotifyTimer);
    }
    idleNotifyTimer = setTimeout(() => {
      idleNotifyTimer = null;
      bb.realtime.publish(USAGE_UPDATED_CHANNEL, {
        at: Date.now(),
        providerId: thread.providerId,
      });
    }, 3_500);
  });

  bb.onDispose(() => {
    if (idleNotifyTimer !== null) {
      clearTimeout(idleNotifyTimer);
      idleNotifyTimer = null;
    }
    lastGoodByProvider.clear();
  });

  async function resolveLocalHost(): Promise<{ id: string; name: string } | null> {
    const [config, hosts] = await Promise.all([
      bb.sdk.system.config(),
      bb.sdk.hosts.list(),
    ]);

    if (hosts.length === 0) return null;

    if (config.primaryHostId) {
      const primary = hosts.find((host) => host.id === config.primaryHostId);
      if (primary) {
        return { id: primary.id, name: primary.name };
      }
    }

    const fallback = hosts[0];
    return fallback ? { id: fallback.id, name: fallback.name } : null;
  }

  async function collectAllProviders(
    hostId: string | null,
    refresh: boolean,
  ): Promise<ProviderSnapshot[]> {
    const {
      showSignedOutProviders,
      includeThirdPartyModels,
      pillAntigravityScope,
    } = await settings.get();

    const discovered = await bb.sdk.plugins.experimental_discoverRpc({
      method: "provider-usage.v1.listResources",
    });

    const sourcePluginIds = Array.from(
      new Set(
        discovered
          .map((entry) => entry.pluginId)
          .filter((pluginId) => pluginId !== bb.pluginId),
      ),
    );

    const listedBatches = await Promise.all(
      sourcePluginIds.map(async (pluginId) => {
        try {
          const listed = await bb.sdk.plugins.callRpc({
            pluginId,
            method: "provider-usage.v1.listResources",
            input: {},
            outputSchema: listResourcesOutputSchema,
          });
          return listed.resources.map((resource) => ({ pluginId, resource }));
        } catch (error) {
          bb.log.warn(
            `Failed to list usage resources from ${pluginId}: ${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          return [];
        }
      }),
    );

    // Pick host-local resources matching primary host (or shared resources if no host match exists)
    const selectedByProvider = new Map<
      string,
      { pluginId: string; resource: z.infer<typeof resourceSchema> }
    >();

    for (const batch of listedBatches) {
      for (const entry of batch) {
        const { resource } = entry;
        const isPrimaryHost =
          resource.scope.kind === "host" &&
          (hostId === null || resource.scope.hostId === hostId);
        const isShared = resource.scope.kind === "shared";

        if (!isPrimaryHost && !isShared) continue;

        const existing = selectedByProvider.get(resource.providerId);
        if (!existing) {
          selectedByProvider.set(resource.providerId, entry);
        } else if (isPrimaryHost && existing.resource.scope.kind !== "host") {
          selectedByProvider.set(resource.providerId, entry);
        }
      }
    }

    const snapshots = await Promise.all(
      Array.from(selectedByProvider.values()).map(
        async ({ pluginId, resource }): Promise<ProviderSnapshot | null> => {
          try {
            const res = await bb.sdk.plugins.callRpc({
              pluginId,
              method: "provider-usage.v1.getResource",
              input: { resourceId: resource.id, refresh },
              outputSchema: getResourceOutputSchema,
            });

            if (res.usage.status === "not_installed") {
              lastGoodByProvider.delete(resource.providerId);
              return null;
            }

            if (res.usage.status !== "ok") {
              if (res.usage.status === "error") {
                const cached = lastGoodByProvider.get(resource.providerId);
                if (cached) return cached;
              }
              if (!showSignedOutProviders) return null;

              return {
                providerId: resource.providerId,
                displayName: resource.label,
                status: res.usage.status,
                planLabel: res.usage.planLabel,
                accountEmail: res.usage.accountEmail,
                message: res.usage.status === "error" ? res.usage.message : null,
                observedAt: res.observedAt,
                headlinePercent: null,
                headlineLabel: null,
                headlineResetsAt: null,
                sessionPercent: null,
                weeklyPercent: null,
                windows: [],
              };
            }

            const windows = mapProviderWindows(
              resource.providerId,
              res.usage.windows,
              includeThirdPartyModels,
            );
            const preferPrimaryOnly =
              resource.providerId === ANTIGRAVITY_PROVIDER_ID
                ? pillAntigravityScope !== "all"
                : true;
            const summary = pickHeadline(windows, preferPrimaryOnly);

            const snapshot: ProviderSnapshot = {
              providerId: resource.providerId,
              displayName: resource.label,
              status: "ok",
              planLabel: res.usage.planLabel,
              accountEmail: res.usage.accountEmail,
              message: null,
              observedAt: res.observedAt,
              headlinePercent: summary.headlinePercent,
              headlineLabel: summary.headlineLabel,
              headlineResetsAt: summary.headlineResetsAt,
              sessionPercent: summary.sessionPercent,
              weeklyPercent: summary.weeklyPercent,
              windows,
            };

            lastGoodByProvider.set(resource.providerId, snapshot);
            return snapshot;
          } catch (error) {
            bb.log.warn(
              `Failed to read usage for ${resource.providerId} from ${pluginId}: ${
                error instanceof Error ? error.message : String(error)
              }`,
            );
            const cached = lastGoodByProvider.get(resource.providerId);
            if (cached) return cached;
            if (!showSignedOutProviders) return null;

            return {
              providerId: resource.providerId,
              displayName: resource.label,
              status: "error",
              planLabel: null,
              accountEmail: null,
              message:
                error instanceof Error
                  ? error.message.slice(0, 180)
                  : "Failed to read usage",
              observedAt: null,
              headlinePercent: null,
              headlineLabel: null,
              headlineResetsAt: null,
              sessionPercent: null,
              weeklyPercent: null,
              windows: [],
            };
          }
        },
      ),
    );

    return snapshots
      .filter((item): item is ProviderSnapshot => item !== null)
      .sort(
        (a, b) =>
          providerSortRank(a.providerId) - providerSortRank(b.providerId) ||
          a.displayName.localeCompare(b.displayName),
      );
  }

  bb.rpc.register(uiRpcContract, {
    usage_snapshot: async ({ refresh }) => {
      const host = await resolveLocalHost();
      const providers = await collectAllProviders(
        host?.id ?? null,
        refresh === true,
      );

      return {
        fetchedAt: Date.now(),
        hostName: host?.name ?? null,
        providers,
      };
    },
  });

  bb.log.info("Quota Bar plugin loaded");
}
