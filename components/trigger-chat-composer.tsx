"use client";

import { useEffect, useState } from "react";
import { useChat } from "@ai-sdk/react";
import { useTriggerChatTransport } from "@trigger.dev/sdk/chat/react";
import type { cityMoodAgent } from "@/trigger/city-mood-agent";
import { mintCityMoodAccessToken, startCityMoodSession } from "@/app/actions";
import type { MoodResponse } from "@/lib/city-mood/types";
import { CityPromptInput } from "./city-prompt-input";

function isMoodResponse(value: unknown): value is MoodResponse {
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<MoodResponse>;
  return Array.isArray(candidate.cells) && Array.isArray(candidate.recommendations);
}

export function TriggerChatComposer({
  onPrompt,
  onResult,
}: {
  onPrompt: (prompt: string) => void;
  onResult: (result: MoodResponse) => void;
}) {
  const [input, setInput] = useState("");
  const transport = useTriggerChatTransport<typeof cityMoodAgent>({
    task: "city-mood-agent",
    accessToken: ({ chatId }) => mintCityMoodAccessToken(chatId),
    startSession: ({ chatId, clientData }) =>
      startCityMoodSession({ chatId, clientData }),
  });
  const { messages, sendMessage, status, stop } = useChat({ transport });

  useEffect(() => {
    for (const message of [...messages].reverse()) {
      for (const part of [...message.parts].reverse()) {
        const candidate = part as unknown as { type?: string; state?: string; output?: unknown };
        if (
          candidate.type === "tool-findMoodZones" &&
          candidate.state === "output-available" &&
          isMoodResponse(candidate.output)
        ) {
          onResult(candidate.output);
          return;
        }
      }
    }
  }, [messages, onResult]);

  const busy = status === "submitted" || status === "streaming";

  return (
    <CityPromptInput
      value={input}
      onValueChange={setInput}
      agentMode
      busy={busy}
      onStop={() => void stop()}
      onSubmit={() => {
        const text = input.trim();
        if (!text || busy) return;
        onPrompt(text);
        void sendMessage({ text });
        setInput("");
      }}
    />
  );
}
