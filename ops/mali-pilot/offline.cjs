// Isolate main and media from clipping and social provider queues.
// Temporal can also register the standard email activity queues.
"use strict";
const { hostname, pathname } = new URL(process.env.DATABASE_URL);
const env = process.env;
const simulation = env.MALI_PILOT === "true" &&
  env.MALI_LIVE_CHANNELS !== "true" && env.MALI_PRODUCTION !== "true" &&
  env.MALI_AUTOMATION_SIMULATION === "true" && env.MALI_NEURALTALK_SIMULATION === "true";
const live = env.MALI_LIVE_CHANNELS === "true" && env.MALI_PRODUCTION === "true" &&
  env.MALI_PILOT === "false" && env.MALI_AUTOMATION_SIMULATION === "false" &&
  env.MALI_NEURALTALK_SIMULATION === "false" && env.MALI_INSTAGRAM_DELIVERY !== "true" &&
  pathname === "/postqueen_hml" && require("node:fs").statSync("/run/channel-access/relay.sock").isSocket();
if (hostname !== "db" || !["/postqueen_hml", "/postqueen_qa"].includes(pathname) ||
    env.TEMPORAL_ADDRESS !== "temporal:7233" || env.MALI_COMPATIBILITY_PORT !== "true" ||
    !(simulation || live)) throw Error("Invalid isolated worker configuration");
require("reflect-metadata");
const {
  socialIntegrationList,
} = require("../../apps/orchestrator/dist/libraries/nestjs-libraries/src/integrations/integration.manager.js");
const disabled = new Set([
  "clipping",
  ...socialIntegrationList.map((i) => i.identifier.split("-")[0]),
]);
if (!disabled.has("instagram") || disabled.size < 25)
  throw Error("Unknown provider list");
process.env.EXCLUDE_QUEUE = Array.from(disabled).join(",");
console.log(
  "Isolated queues: main, media. Provider and clipping queues disabled:",
  disabled.size,
);
require("../../apps/orchestrator/dist/apps/orchestrator/src/main.js");
