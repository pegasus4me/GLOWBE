import { openai } from "@ai-sdk/openai";
import { generateText, Output } from "ai";
import { NextResponse } from "next/server";
import { z } from "zod";

const requestSchema = z.object({
  prompt: z.string().trim().min(1).max(500),
  current: z.object({
    aliveWeight: z.number().min(0.05).max(1),
    peacefulWeight: z.number().min(0.05).max(1),
    hour: z.number().int().min(0).max(23),
    dayOffset: z.number().int().min(0).max(7),
  }),
});

const interpretationSchema = z.object({
  aliveWeight: z.number().min(0.05).max(1),
  peacefulWeight: z.number().min(0.05).max(1),
  hour: z.number().int().min(0).max(23),
  dayOffset: z.number().int().min(0).max(7),
  eventKeywords: z.array(z.string().trim().min(1).max(40)).max(8),
  label: z.string().min(1).max(80),
});

function parisNowLabel() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Paris",
    weekday: "long",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date());
}

const WEEKDAYS = [
  ["sunday", "dimanche"],
  ["monday", "lundi"],
  ["tuesday", "mardi"],
  ["wednesday", "mercredi"],
  ["thursday", "jeudi"],
  ["friday", "vendredi"],
  ["saturday", "samedi"],
] as const;

function resolvedDayOffset(prompt: string, requestedHour: number, fallback: number) {
  const normalized = prompt.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (/\b(today|aujourd'hui|aujourdhui)\b/.test(normalized)) return 0;
  if (/\b(tomorrow|demain)\b/.test(normalized)) return 1;

  const requestedWeekday = WEEKDAYS.findIndex((names) =>
    names.some((name) => new RegExp(`\\b${name}\\b`).test(normalized)),
  );
  if (requestedWeekday < 0) return fallback;

  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Paris",
    weekday: "long",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  const currentWeekday = WEEKDAYS.findIndex((names) => names[0] === values.weekday?.toLowerCase());
  if (currentWeekday < 0) return fallback;

  const delta = (requestedWeekday - currentWeekday + 7) % 7;
  if (delta > 0) return delta;
  const currentHour = Number(values.hour ?? 0);
  const currentMinute = Number(values.minute ?? 0);
  return requestedHour * 60 >= currentHour * 60 + currentMinute ? 0 : 7;
}

export async function POST(request: Request) {
  const parsed = requestSchema.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid prompt" }, { status: 400 });
  }

  if (!process.env.OPENAI_API_KEY) {
    return NextResponse.json({ error: "OpenAI is not configured" }, { status: 503 });
  }

  try {
    const { output } = await generateText({
      model: openai(process.env.OPENAI_MODEL ?? "gpt-5.4-mini"),
      output: Output.object({ schema: interpretationSchema }),
      system: `You translate a City Mood request into map controls for Paris.
Return weights between 0.05 and 1 and an integer hour between 0 and 23. Convert am/pm exactly: 4pm is 16, 4am is 4.
The current date and time in Paris is ${parisNowLabel()}. Return dayOffset 0 for today, 1 for tomorrow, up to 7.
When the requested weekday is today, use dayOffset 0 if that time is still upcoming; otherwise use dayOffset 7.
Return concise eventKeywords in French and English that match the requested event type. Include useful synonyms; return [] when no type is requested.
Preserve the current values unless the request clearly changes them.
Interpret “tonight” in Europe/Paris time. The label should be a compact human-readable summary.
Never claim to know live crowd counts.`,
      prompt: JSON.stringify(parsed.data),
      maxOutputTokens: 260,
    });

    return NextResponse.json({
      ...output,
      dayOffset: resolvedDayOffset(parsed.data.prompt, output.hour, output.dayOffset),
    });
  } catch (error) {
    console.error("Prompt interpretation failed", error);
    return NextResponse.json(
      { error: "City Mood could not interpret that request." },
      { status: 502 },
    );
  }
}
