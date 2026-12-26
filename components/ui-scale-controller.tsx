"use client";

import { useEffect } from "react";
import { applyUiScale } from "@/lib/ui-scale";

export function UiScaleController() {
    useEffect(() => { applyUiScale(); }, []);
    return null;
}
