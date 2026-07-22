import { config } from "dotenv";
import { defineConfig } from "@trigger.dev/sdk";

config({ path: ".env.local" });

export default defineConfig({
  project: process.env.TRIGGER_PROJECT_REF ?? "proj_city_mood",
  runtime: "node",
  logLevel: "log",
  maxDuration: 900,
  dirs: ["./trigger"],
});
