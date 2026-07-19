"use client";

import { ArrowUp, GitBranch, LoaderCircle, Sparkles, Square } from "lucide-react";
import {
  PromptInput,
  PromptInputAction,
  PromptInputActions,
  PromptInputTextarea,
} from "@/components/ui/prompt-input";
import { LiquidGlassShader } from "./liquid-glass-shader";

export function CityPromptInput({
  value,
  onValueChange,
  onSubmit,
  onStop,
  busy = false,
  agentMode = false,
  contextLabel,
  placeholder = "I'm looking for a tech event in Paris this Wednesday at 8 PM",
}: {
  value: string;
  onValueChange: (value: string) => void;
  onSubmit: () => void;
  onStop?: () => void;
  busy?: boolean;
  agentMode?: boolean;
  contextLabel?: string;
  placeholder?: string;
}) {
  return (
    <PromptInput
      value={value}
      onValueChange={onValueChange}
      onSubmit={() => {
        if (!busy) onSubmit();
      }}
      isLoading={busy}
      maxHeight={150}
      className="city-prompt-input"
    >
      <LiquidGlassShader variant="prompt" />
      <PromptInputTextarea
        placeholder={placeholder}
        aria-label={agentMode ? "Ask City Mood" : "Preview a City Mood request"}
        disabled={busy}
        className="city-prompt-textarea"
      />
      <PromptInputActions className="city-prompt-actions">
        {(agentMode || contextLabel) && (
          <span className="city-prompt-context">
            {agentMode ? <GitBranch size={14} /> : <Sparkles size={14} />}
            {contextLabel ?? "Trigger.dev agent"}
          </span>
        )}
        <PromptInputAction tooltip={busy ? "Stop" : "Send"} side="top">
          <button
            type="button"
            className="city-prompt-submit"
            onClick={() => {
              if (busy) onStop?.();
              else onSubmit();
            }}
            aria-label={busy ? "Stop agent" : "Send prompt"}
          >
            {busy ? (
              onStop ? <Square size={14} /> : <LoaderCircle className="spin" size={17} />
            ) : (
              <ArrowUp size={18} />
            )}
          </button>
        </PromptInputAction>
      </PromptInputActions>
    </PromptInput>
  );
}
