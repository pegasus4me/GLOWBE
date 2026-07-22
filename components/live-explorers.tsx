"use client";

import { createClient } from "@supabase/supabase-js";
import { Radio } from "lucide-react";
import { useEffect, useMemo, useState } from "react";

export function LiveExplorers({
  url,
  publishableKey,
}: {
  url: string;
  publishableKey: string;
}) {
  const [count, setCount] = useState<number | null>(null);
  const client = useMemo(
    () => url && publishableKey ? createClient(url, publishableKey) : null,
    [publishableKey, url],
  );

  useEffect(() => {
    if (!client) return;
    const presenceKey = crypto.randomUUID();
    const channel = client.channel("glowbe-paris-explorers", {
      config: { presence: { key: presenceKey } },
    });
    const updateCount = () => setCount(Object.keys(channel.presenceState()).length);

    channel
      .on("presence", { event: "sync" }, updateCount)
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          void channel.track({ city: "Paris", joinedAt: new Date().toISOString() });
        }
      });

    return () => { void client.removeChannel(channel); };
  }, [client]);

  if (!client || count === null) return null;

  return (
    <aside className="live-explorers" aria-label={`${count} explorers live in Paris`}>
      <Radio size={13} aria-hidden="true" />
      <span><strong>{count}</strong> explorer{count === 1 ? "" : "s"} live in Paris</span>
    </aside>
  );
}
