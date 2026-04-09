function nowIso() {
  return new Date().toISOString();
}

function trimPreview(text, maxLength = 120) {
  const normalized = String(text ?? "").replace(/\s+/gu, " ").trim();
  if (!normalized) {
    return "";
  }

  if (normalized.length <= maxLength) {
    return normalized;
  }

  return `${normalized.slice(0, maxLength - 1)}...`;
}

function summarizeMessage(message) {
  const location = message.guild
    ? `${message.guild.name} / #${message.channel?.name ?? "unknown-channel"}`
    : "DM";

  return {
    messageId: message.id,
    authorId: message.author.id,
    authorName: message.author.username,
    channelId: message.channelId ?? "",
    guildId: message.guild?.id ?? "",
    location,
    preview: trimPreview(message.content),
  };
}

export class BridgeStatusTracker {
  constructor(options = {}) {
    this.maxEvents = options.maxEvents ?? 40;
    this.pendingQueue = 0;
    this.snapshot = {
      phase: "starting",
      startedAt: nowIso(),
      readyAt: null,
      discordUserTag: "",
      statusUi: null,
      config: {
        guildFilterCount: 0,
        channelFilterCount: 0,
        allowDm: true,
        selfUserCount: 0,
        activeUserCount: 0,
        activeWindowMs: 0,
      },
      counters: {
        observed: 0,
        filtered: 0,
        suppressed: 0,
        forwarded: 0,
        duplicates: 0,
        ignored: 0,
        errors: 0,
      },
      pendingQueue: 0,
      lastForwardedAt: null,
      lastSuppressedAt: null,
      lastErrorAt: null,
      recentEvents: [],
    };
  }

  configure(discordConfig) {
    this.snapshot.config = {
      guildFilterCount: discordConfig.guildIds.length,
      channelFilterCount: discordConfig.channelIds.length,
      allowDm: discordConfig.allowDm,
      selfUserCount: discordConfig.selfUserIds.length,
      activeUserCount: discordConfig.activeUserIds.length,
      activeWindowMs: discordConfig.activeChannelWindowMs,
    };
  }

  setStatusUi(statusUiConfig) {
    if (!statusUiConfig?.enabled) {
      this.snapshot.statusUi = null;
      return;
    }

    this.snapshot.statusUi = {
      host: statusUiConfig.host,
      port: statusUiConfig.port,
      url: `http://${statusUiConfig.host}:${statusUiConfig.port}`,
    };
  }

  setPendingQueue(count) {
    this.pendingQueue = count;
    this.snapshot.pendingQueue = count;
  }

  markReady(discordUserTag) {
    this.snapshot.phase = "ready";
    this.snapshot.readyAt = nowIso();
    this.snapshot.discordUserTag = discordUserTag;
    this.pushEvent("ready", {
      discordUserTag,
      message: `Connected as ${discordUserTag}`,
    });
  }

  markStopped() {
    this.snapshot.phase = "stopped";
    this.pushEvent("stopped", {
      message: "Bridge stopped",
    });
  }

  observeMessage(message) {
    this.snapshot.counters.observed += 1;
    this.pushEvent("observed", summarizeMessage(message));
  }

  recordFiltered(message, reason) {
    this.snapshot.counters.filtered += 1;
    this.pushEvent("filtered", {
      reason,
      ...summarizeMessage(message),
    });
  }

  recordSuppressed(message, reason) {
    this.snapshot.counters.suppressed += 1;
    this.snapshot.lastSuppressedAt = nowIso();
    this.pushEvent("suppressed", {
      reason,
      ...summarizeMessage(message),
    });
  }

  recordForwarded(message) {
    this.snapshot.counters.forwarded += 1;
    this.snapshot.lastForwardedAt = nowIso();
    this.pushEvent("forwarded", summarizeMessage(message));
  }

  recordDuplicate(messageId) {
    this.snapshot.counters.duplicates += 1;
    this.pushEvent("duplicate", {
      messageId,
      message: `Duplicate skipped for ${messageId}`,
    });
  }

  recordIgnored(message, reason) {
    this.snapshot.counters.ignored += 1;
    this.pushEvent("ignored", {
      reason,
      ...summarizeMessage(message),
    });
  }

  recordError(scope, error, extra = {}) {
    this.snapshot.counters.errors += 1;
    this.snapshot.lastErrorAt = nowIso();
    this.pushEvent("error", {
      scope,
      message: error instanceof Error ? error.message : String(error),
      ...extra,
    });
  }

  getSnapshot() {
    return JSON.parse(JSON.stringify(this.snapshot));
  }

  pushEvent(type, details) {
    const event = {
      type,
      at: nowIso(),
      ...details,
    };

    this.snapshot.recentEvents.unshift(event);
    if (this.snapshot.recentEvents.length > this.maxEvents) {
      this.snapshot.recentEvents.length = this.maxEvents;
    }
  }
}
