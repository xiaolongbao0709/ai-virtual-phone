"use client";

import { useEffect } from "react";
import { applyUiScale } from "@/lib/ui-scale";
import { applyShellOff } from "@/lib/shell-off";

export function UiScaleController() {
    useEffect(() => { applyUiScale(); applyShellOff(); }, []);
    return null;
}
