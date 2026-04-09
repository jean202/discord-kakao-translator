import path from "node:path";
import { loadEnvFile } from "./env.js";

loadEnvFile();

function requireEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

function splitCsv(value) {
  return (value ?? "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

function parseBoolean(value, defaultValue) {
  if (value === undefined || value === "") {
    return defaultValue;
  }

  return ["1", "true", "yes", "on"].includes(value.trim().toLowerCase());
}

function parseNumber(value, defaultValue) {
  if (value === undefined || value === "") {
    return defaultValue;
  }

  const parsed = Number(value);
  if (Number.isNaN(parsed)) {
    throw new Error(`Expected a number but got "${value}"`);
  }
  return parsed;
}

function resolveDataPath(filePath) {
  return path.resolve(process.cwd(), filePath);
}

export function loadKakaoConfig(options = {}) {
  const requireWebUrl = options.requireWebUrl ?? false;

  return {
    restApiKey: requireEnv("KAKAO_REST_API_KEY"),
    clientSecret: process.env.KAKAO_CLIENT_SECRET?.trim() ?? "",
    redirectUri: requireEnv("KAKAO_REDIRECT_URI"),
    tokenPath: resolveDataPath(
      process.env.KAKAO_TOKEN_PATH?.trim() || "./data/kakao-token.json",
    ),
    webUrl: requireWebUrl ? requireEnv("KAKAO_WEB_URL") : process.env.KAKAO_WEB_URL?.trim() ?? "",
    timeoutMs: parseNumber(process.env.KAKAO_TIMEOUT_MS, 10_000),
    maxRetries: parseNumber(process.env.KAKAO_MAX_RETRIES, 2),
    retryDelayMs: parseNumber(process.env.KAKAO_RETRY_DELAY_MS, 1_000),
  };
}

export function loadBridgeConfig() {
  const kakao = loadKakaoConfig({ requireWebUrl: false });

  return {
    discord: {
      token: requireEnv("DISCORD_BOT_TOKEN"),
      guildIds: splitCsv(process.env.DISCORD_GUILD_IDS),
      channelIds: splitCsv(process.env.DISCORD_CHANNEL_IDS),
      allowDm: parseBoolean(process.env.DISCORD_ALLOW_DM, true),
      allowedUserIds: splitCsv(process.env.DISCORD_ALLOWED_USER_IDS),
      blockedUserIds: splitCsv(process.env.DISCORD_BLOCKED_USER_IDS),
      selfUserIds: splitCsv(
        process.env.DISCORD_SELF_USER_IDS || process.env.DISCORD_ACTIVE_USER_IDS,
      ),
      activeUserIds: splitCsv(process.env.DISCORD_ACTIVE_USER_IDS),
      activeChannelWindowMs: parseNumber(
        process.env.DISCORD_ACTIVE_CHANNEL_WINDOW_MS,
        2 * 60_000,
      ),
      pollIntervalMs: parseNumber(process.env.DISCORD_POLL_INTERVAL_MS, 15_000),
      pollCatchupMs: parseNumber(process.env.DISCORD_POLL_CATCHUP_MS, 30 * 60_000),
    },
    kakao,
    openAi: {
      apiKey: requireEnv("OPENAI_API_KEY"),
      model: process.env.OPENAI_MODEL?.trim() || "gpt-5-mini",
      timeoutMs: parseNumber(process.env.OPENAI_TIMEOUT_MS, 20_000),
      maxRetries: parseNumber(process.env.OPENAI_MAX_RETRIES, 2),
      retryDelayMs: parseNumber(process.env.OPENAI_RETRY_DELAY_MS, 1_000),
    },
    statusUi: {
      enabled: parseBoolean(process.env.STATUS_UI_ENABLED, true),
      host: process.env.STATUS_UI_HOST?.trim() || "127.0.0.1",
      port: parseNumber(process.env.STATUS_UI_PORT, 4782),
    },
    minEnglishRatio: parseNumber(process.env.MIN_ENGLISH_RATIO, 0.45),
    messageDedupeTtlMs: parseNumber(process.env.MESSAGE_DEDUP_TTL_MS, 5 * 60_000),
  };
}
