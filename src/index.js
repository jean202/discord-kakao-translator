import { loadBridgeConfig } from "./config.js";
import { BridgeStatusTracker } from "./bridge-status.js";
import { startDiscordBridge } from "./discord-bridge.js";
import { KakaoClient } from "./kakao-client.js";
import { OpenAiTranslator } from "./openai-translator.js";
import { startStatusServer } from "./status-server.js";

async function main() {
  const config = loadBridgeConfig();
  const statusTracker = new BridgeStatusTracker();
  statusTracker.configure(config.discord);
  statusTracker.setStatusUi(config.statusUi);

  const kakaoClient = new KakaoClient(config.kakao);
  const translator = new OpenAiTranslator(config.openAi);
  const statusServer = await startStatusServer(config.statusUi, statusTracker);

  if (statusServer) {
    console.log(`[status-ui] listening on http://${config.statusUi.host}:${config.statusUi.port}`);
  }

  const discordBridge = await startDiscordBridge(config.discord, {
    kakaoClient,
    translator,
    statusTracker,
    minEnglishRatio: config.minEnglishRatio,
    messageDedupeTtlMs: config.messageDedupeTtlMs,
  });

  const shutdown = async () => {
    statusTracker.markStopped();
    await Promise.allSettled([
      discordBridge.stop(),
      statusServer ? new Promise((resolve, reject) => statusServer.close((error) => {
        if (error) {
          reject(error);
          return;
        }

        resolve();
      })) : Promise.resolve(),
    ]);
  };

  process.once("SIGINT", () => {
    shutdown().finally(() => process.exit(0));
  });
  process.once("SIGTERM", () => {
    shutdown().finally(() => process.exit(0));
  });

  console.log("[bridge] ready");
}

main().catch((error) => {
  console.error("[bridge] startup failed:", error);
  process.exit(1);
});
