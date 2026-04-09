import { ChannelType, Client, Events, GatewayIntentBits, Partials } from "discord.js";
import {
  buildSourceText,
  buildTextForLanguageCheck,
  buildDiscordMessageLink,
  formatNotification,
  isLikelyEnglish,
} from "./message-utils.js";

const CHANNEL_REFRESH_INTERVAL_MS = 5 * 60_000;
const POLL_FETCH_LIMIT = 10;

function createMessageProcessor(dedupeTtlMs, statusTracker) {
  let queueTail = Promise.resolve();
  let pendingCount = 0;
  const recentMessageIds = new Map();

  function cleanupExpiredEntries() {
    const now = Date.now();
    for (const [messageId, expiresAt] of recentMessageIds) {
      if (Number.isFinite(expiresAt) && expiresAt <= now) {
        recentMessageIds.delete(messageId);
      }
    }
  }

  return {
    enqueue(messageId, task) {
      cleanupExpiredEntries();

      if (recentMessageIds.has(messageId)) {
        console.log(`[bridge] skipped duplicate ${messageId}`);
        statusTracker?.recordDuplicate(messageId);
        return null;
      }

      recentMessageIds.set(messageId, Number.POSITIVE_INFINITY);
      pendingCount += 1;
      statusTracker?.setPendingQueue(pendingCount);

      if (pendingCount > 1) {
        console.log(`[bridge] queued ${messageId}; pending=${pendingCount}`);
      }

      const scheduled = queueTail.then(async () => {
        try {
          await task();
          recentMessageIds.set(messageId, Date.now() + dedupeTtlMs);
        } catch (error) {
          recentMessageIds.delete(messageId);
          throw error;
        } finally {
          pendingCount -= 1;
          statusTracker?.setPendingQueue(pendingCount);
        }
      });

      queueTail = scheduled.catch(() => {});
      return scheduled;
    },
  };
}

function createChannelActivityTracker(activeUserIds, activeChannelWindowMs) {
  const recentChannelActivity = new Map();
  const activeUsers = new Set(activeUserIds);

  function cleanupExpiredEntries() {
    const now = Date.now();
    for (const [channelId, expiresAt] of recentChannelActivity) {
      if (Number.isFinite(expiresAt) && expiresAt <= now) {
        recentChannelActivity.delete(channelId);
      }
    }
  }

  return {
    record(message) {
      if (
        !message.guild ||
        message.author.bot ||
        activeUsers.size === 0 ||
        !activeUsers.has(message.author.id)
      ) {
        return;
      }

      cleanupExpiredEntries();
      recentChannelActivity.set(message.channelId, Date.now() + activeChannelWindowMs);
    },
    shouldSuppress(message) {
      if (!message.guild || activeUsers.size === 0) {
        return false;
      }

      cleanupExpiredEntries();
      const expiresAt = recentChannelActivity.get(message.channelId);
      return Number.isFinite(expiresAt) && expiresAt > Date.now();
    },
  };
}

function getFilterRejectionReason(message, config) {
  if (message.author.bot) {
    return "bot-author";
  }

  if (config.selfUserIds.includes(message.author.id)) {
    return "self-user";
  }

  if (!message.guild && !config.allowDm) {
    return "dm-disabled";
  }

  if (config.allowedUserIds.length > 0 && !config.allowedUserIds.includes(message.author.id)) {
    return "not-allowed-user";
  }

  if (config.blockedUserIds.includes(message.author.id)) {
    return "blocked-user";
  }

  if (message.guild && config.guildIds.length > 0 && !config.guildIds.includes(message.guild.id)) {
    return "guild-filter";
  }

  if (message.guild && config.channelIds.length > 0 && !config.channelIds.includes(message.channelId)) {
    return "channel-filter";
  }

  return "";
}

function compareSnowflakes(leftId, rightId) {
  const left = BigInt(leftId);
  const right = BigInt(rightId);
  if (left === right) {
    return 0;
  }

  return left < right ? -1 : 1;
}

function isPollableChannel(channel, config) {
  if (!channel || channel.type !== ChannelType.GuildText || !channel.guildId) {
    return false;
  }

  if (config.guildIds.length > 0 && !config.guildIds.includes(channel.guildId)) {
    return false;
  }

  if (config.channelIds.length > 0 && !config.channelIds.includes(channel.id)) {
    return false;
  }

  return true;
}

async function discoverPollableChannels(client, config) {
  const channels = [];

  for (const guild of client.guilds.cache.values()) {
    if (config.guildIds.length > 0 && !config.guildIds.includes(guild.id)) {
      continue;
    }

    const fetchedChannels = await guild.channels.fetch();
    for (const channel of fetchedChannels.values()) {
      if (isPollableChannel(channel, config)) {
        channels.push(channel);
      }
    }
  }

  channels.sort((left, right) => {
    if (left.guildId !== right.guildId) {
      return left.guildId.localeCompare(right.guildId);
    }

    return left.position - right.position;
  });

  return channels;
}

function createDiscordPoller(client, config, handleMessage, statusTracker) {
  const pollIntervalMs = Math.max(5_000, config.pollIntervalMs);
  const pollCatchupMs = Math.max(0, config.pollCatchupMs);
  const channelState = new Map();
  let trackedChannels = [];
  let pollTimer = null;
  let refreshTimer = null;
  let pollInFlight = false;

  async function refreshChannels() {
    trackedChannels = await discoverPollableChannels(client, config);
    console.log(
      `[discord] REST poller tracking ${trackedChannels.length} text channels every ${pollIntervalMs}ms`,
    );
  }

  async function pollChannel(channel) {
    const messages = await channel.messages.fetch({ limit: POLL_FETCH_LIMIT });
    const orderedMessages = [...messages.values()].sort(
      (left, right) => left.createdTimestamp - right.createdTimestamp,
    );
    const state = channelState.get(channel.id) ?? { initialized: false, lastSeenId: "" };
    let nextLastSeenId = state.lastSeenId;
    const catchupCutoff = Date.now() - pollCatchupMs;

    for (const message of orderedMessages) {
      if (state.initialized && nextLastSeenId && compareSnowflakes(message.id, nextLastSeenId) <= 0) {
        continue;
      }

      nextLastSeenId = message.id;

      if (!state.initialized && pollCatchupMs > 0 && message.createdTimestamp < catchupCutoff) {
        continue;
      }

      if (!state.initialized && pollCatchupMs === 0) {
        continue;
      }

      handleMessage(message, "poll");
    }

    if (orderedMessages.length > 0) {
      channelState.set(channel.id, {
        initialized: true,
        lastSeenId: nextLastSeenId || orderedMessages.at(-1).id,
      });
      return;
    }

    if (!state.initialized) {
      channelState.set(channel.id, {
        initialized: true,
        lastSeenId: "",
      });
    }
  }

  async function pollOnce() {
    if (pollInFlight) {
      return;
    }

    pollInFlight = true;
    try {
      for (const channel of trackedChannels) {
        await pollChannel(channel);
      }
    } catch (error) {
      statusTracker?.recordError("poller", error);
      console.error("[discord] REST poller failed:", error);
    } finally {
      pollInFlight = false;
    }
  }

  return {
    async start() {
      await refreshChannels();
      await pollOnce();

      pollTimer = setInterval(() => {
        pollOnce().catch((error) => {
          statusTracker?.recordError("poller", error);
          console.error("[discord] REST poller interval failed:", error);
        });
      }, pollIntervalMs);

      refreshTimer = setInterval(() => {
        refreshChannels().catch((error) => {
          statusTracker?.recordError("poller-refresh", error);
          console.error("[discord] channel refresh failed:", error);
        });
      }, CHANNEL_REFRESH_INTERVAL_MS);
    },
    stop() {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }

      if (refreshTimer) {
        clearInterval(refreshTimer);
        refreshTimer = null;
      }
    },
  };
}

export async function startDiscordBridge(config, dependencies) {
  const { statusTracker } = dependencies;
  const messageProcessor = createMessageProcessor(dependencies.messageDedupeTtlMs, statusTracker);
  const channelActivityTracker = createChannelActivityTracker(
    config.activeUserIds,
    config.activeChannelWindowMs,
  );
  const client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.DirectMessages,
      GatewayIntentBits.MessageContent,
    ],
    partials: [Partials.Channel],
  });

  function handleMessage(message, source = "gateway") {
    statusTracker?.observeMessage(message);
    channelActivityTracker.record(message);

    const rejectionReason = getFilterRejectionReason(message, config);
    if (rejectionReason) {
      statusTracker?.recordFiltered(message, rejectionReason);
      return;
    }

    if (channelActivityTracker.shouldSuppress(message)) {
      console.log(
        `[bridge] suppressed ${message.id} in ${message.channelId} due to recent active-user activity`,
      );
      statusTracker?.recordSuppressed(message, "recent-active-user");
      return;
    }

    const scheduled = messageProcessor.enqueue(message.id, async () => {
      const sourceText = buildSourceText(message);
      const textForLanguageCheck = buildTextForLanguageCheck(message);
      if (!sourceText) {
        statusTracker?.recordIgnored(message, "empty-after-filtering");
        return;
      }

      if (!isLikelyEnglish(textForLanguageCheck, dependencies.minEnglishRatio)) {
        statusTracker?.recordIgnored(message, "not-english-enough");
        return;
      }

      const translated = await dependencies.translator.translate(sourceText);

      const notification = formatNotification(message, translated);
      const messageLink = buildDiscordMessageLink(message);
      await dependencies.kakaoClient.sendText(notification, {
        buttonTitle: "Discord에서 보기",
        linkUrl: messageLink,
      });
      statusTracker?.recordForwarded(message);
      console.log(`[bridge] forwarded ${message.id} from ${message.author.username} via ${source}`);
    });

    if (scheduled) {
      scheduled.catch((error) => {
        statusTracker?.recordError("message", error, {
          source,
          messageId: message.id,
          authorName: message.author.username,
          channelId: message.channelId,
        });
        console.error(`[bridge] failed for message ${message.id} via ${source}:`, error);
      });
    }
  }

  client.once(Events.ClientReady, (readyClient) => {
    console.log(`[discord] logged in as ${readyClient.user.tag}`);
    statusTracker?.markReady(readyClient.user.tag);
  });

  client.on(Events.MessageCreate, (message) => {
    handleMessage(message, "gateway");
  });

  await client.login(config.token);

  const poller = createDiscordPoller(client, config, handleMessage, statusTracker);
  await poller.start();

  return {
    client,
    stop() {
      poller.stop();
      client.destroy();
    },
  };
}
