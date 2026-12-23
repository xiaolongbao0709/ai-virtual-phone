"use client";

import { useEffect, useState } from "react";
import { CustomAppRunner } from "@/components/app-market/custom-app-runner";
import { applyCustomAppRegistrations } from "@/lib/custom-app-registration";
import { ensureSettingsStorageHydrated, loadPresets } from "@/lib/settings-storage";
import type { CustomAppPermission, InstalledCustomApp } from "@/lib/custom-app-types";
import { PETITION_HTML, PETITION_PRESETS } from "./petition-source";

const permissions = ["app.data.read", "app.data.write", "characters.read", "ai.generate", "chat.sendCard"] as CustomAppPermission[];

function toDataUrl(text: string): string {
  let binary = "";
  new TextEncoder().encode(text).forEach(byte => { binary += String.fromCharCode(byte); });
  return `data:application/json;base64,${btoa(binary)}`;
}

function buildApp(): InstalledCustomApp {
  const now = new Date().toISOString();
  return {
    id: "sole.petition",
    name: "恋爱呈批单",
    version: "1.0.0",
    entryHtml: PETITION_HTML,
    permissions,
    manifest: { id: "sole.petition", name: "恋爱呈批单", version: "1.0.0", entry: "index.html", permissions, resources: { presets: ["presets.json"] } } as InstalledCustomApp["manifest"],
    assets: { "presets.json": { path: "presets.json", mime: "application/json", dataUrl: toDataUrl(PETITION_PRESETS) } },
    installedAt: now,
    updatedAt: now,
  };
}

export function PetitionApp({ onClose }: { onClose: () => void }) {
  const [app, setApp] = useState<InstalledCustomApp | null>(null);

  useEffect(() => {
    let alive = true;
    const next = buildApp();
    ensureSettingsStorageHydrated().then(() => {
      // 只在首次注册提示词，避免覆盖用户之后的手动修改
      const registered = loadPresets().some(preset => (preset.prompts ?? []).some(p => p.identifier.startsWith("custom_app_sole") ));
      if (!registered) applyCustomAppRegistrations(next);
    }).finally(() => { if (alive) setApp(next); });
    return () => { alive = false; };
  }, []);

  return app ? <CustomAppRunner app={app} onClose={onClose} /> : null;
}
