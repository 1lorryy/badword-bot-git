require("dotenv").config();

const fs = require("fs");

const STORAGE_DIR = fs.existsSync("/data") ? "/data" : __dirname;
const ENABLE_BOT = process.env.ENABLE_BOT !== "false";
const ENABLE_WEB = process.env.ENABLE_WEB === "true";

process.on("unhandledRejection", (reason) => {
  console.error("[index] Unhandled promise rejection:", reason);
});

process.on("uncaughtException", (err) => {
  console.error("[index] Uncaught exception:", err);
});

let botClient = null;
let webServer = null;

console.log(`[index] Booting services (storage: ${STORAGE_DIR}, bot: ${ENABLE_BOT}, web: ${ENABLE_WEB})`);

if (ENABLE_BOT) {
  const { startBot } = require("./bot");
  botClient = startBot();
}

if (ENABLE_WEB) {
  const { startWeb } = require("./web");
  webServer = startWeb();
}

function shutdown(signal) {
  console.log(`[index] Received ${signal}, shutting down cleanly...`);
  try {
    if (botClient && typeof botClient.destroy === "function") {
      botClient.destroy();
    }
  } catch (err) {
    console.error("[index] Error closing Discord client:", err);
  }

  if (webServer && typeof webServer.close === "function") {
    webServer.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  } else {
    process.exit(0);
  }
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
