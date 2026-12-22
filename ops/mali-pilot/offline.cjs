// This worker accepts local media and the test workflow. Never poll a provider.
"use strict";
const { hostname, pathname } = new URL(process.env.DATABASE_URL);
if (
  hostname !== "db" ||
  !["/postqueen_hml", "/postqueen_qa"].includes(pathname) ||
  process.env.TEMPORAL_ADDRESS !== "temporal:7233" ||
  ![
    "MALI_COMPATIBILITY_PORT",
    "MALI_PILOT",
    "MALI_AUTOMATION_SIMULATION",
    "MALI_NEURALTALK_SIMULATION",
  ].every((k) => process.env[k] === "true")
) {
  throw Error("The offline worker requires the private simulation stack");
}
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
  "Offline-only queues: main, media. Provider and clipping queues disabled:",
  disabled.size,
);
require("../../apps/orchestrator/dist/apps/orchestrator/src/main.js");
