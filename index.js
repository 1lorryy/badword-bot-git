require("dotenv").config();

const fs = require("fs");

const STORAGE_DIR = fs.existsSync("/data") ? "/data" : __dirname;
const ENABLE_BOT = process.env.ENABLE_BOT !== "false";
const ENABLE_WEB = process.env.ENABLE_WEB === "true";

let shuttingDown = false;
let botClient = null;
let webServer = null;

process.on("unhandledRejection", (reason) => {
  console.error("[index] Unhandled promise rejection:", reason);
});

process.on("uncaughtException", (err) => {
  console.error("[index] Uncaught exception:", err);
});

console.log(
  `[index] Booting services (storage: ${STORAGE_DIR}, bot: ${ENABLE_BOT}, web: ${ENABLE_WEB})`
);

if (ENABLE_BOT) {
  try {
    const { startBot } = require("./bot");
    botClient = startBot();
  } catch (err) {
    console.error("[index] Failed to start bot:", err);
  }
}

if (ENABLE_WEB) {
  try {
    const { startWeb } = require("./web");
    webServer = startWeb();
  } catch (err) {
    console.error("[index] Failed to start web server:", err);
  }
}

if (!ENABLE_BOT && !ENABLE_WEB) {
  console.warn("[index] Both ENABLE_BOT and ENABLE_WEB are disabled; nothing to run.");
}

function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;

  console.log(`[index] Received ${signal}, shutting down cleanly...`);

  try {
    if (botClient && typeof botClient.destroy === "function") {
      botClient.destroy();
    }
  } catch (err) {
    console.error("[index] Error closing Discord client:", err);
  }

  if (webServer && typeof webServer.close === "function") {
    const forceTimer = setTimeout(() => process.exit(0), 3000);
    forceTimer.unref();

    webServer.close((err) => {
      clearTimeout(forceTimer);
      if (err) {
        console.error("[index] Error closing web server:", err);
        process.exit(1);
      }
      process.exit(0);
    });
  } else {
    process.exit(0);
  }
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
