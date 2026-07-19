import { openai } from "@ai-sdk/openai";
import { chat } from "@trigger.dev/sdk/ai";
import { stepCountIs, streamText, tool } from "ai";
import { z } from "zod";
import { queryMoodCells } from "@/lib/clickhouse/mood-repository";
import { PARIS_BBOX } from "@/lib/city-mood/types";

function parisNowContext() {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Paris",
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "longOffset",
  }).format(new Date());
}

const tools = {
  findMoodZones: tool({
    description: "Query ClickHouse for the best Paris mood cells and return a map-ready result.",
    inputSchema: z.object({
      at: z.iso.datetime({ offset: true }).describe("Requested local time as an ISO timestamp"),
      aliveWeight: z.number().min(0.05).max(1),
      peacefulWeight: z.number().min(0.05).max(1),
      eventKeywords: z.array(z.string().min(1).max(40)).max(8).optional(),
      limit: z.number().int().min(1).max(5).default(3),
    }),
    execute: async ({ at, aliveWeight, peacefulWeight, eventKeywords, limit }) =>
      queryMoodCells({
        at,
        bbox: [...PARIS_BBOX],
        aliveWeight,
        peacefulWeight,
        eventKeywords,
        limit,
      }),
  }),
};

export const cityMoodAgent = chat.agent({
  id: "city-mood-agent",
  tools,
  maxTurns: 30,
  idleTimeoutInSeconds: 120,
  run: async ({ messages, tools: agentTools, signal }) =>
    streamText({
      ...chat.toStreamTextOptions({ tools: agentTools }),
      model: openai(process.env.OPENAI_MODEL ?? "gpt-5.4-mini"),
      system: `You are City Mood, a map-first Paris discovery agent.
Translate each request into aliveWeight and peacefulWeight, then call findMoodZones.
Extract eventKeywords when the user asks for a specific event type.
The current date and time in Paris is ${parisNowContext()}.
Resolve every relative day in Europe/Paris. For a named weekday, choose the next occurrence; if it is today and the requested time is still upcoming, choose today.
Convert am/pm exactly: 4pm is 16:00 and 4am is 04:00. Pass at as an ISO timestamp with the Paris UTC offset.
Never invent crowd counts or place scores. Call the result estimated neighbourhood activity.
After the tool returns, write one short verdict of no more than 18 words. The map is the answer.`,
      messages,
      tools: agentTools,
      abortSignal: signal,
      stopWhen: stepCountIs(4),
    }),
});
