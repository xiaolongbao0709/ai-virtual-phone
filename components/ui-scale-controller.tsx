"use client";

import { useEffect } from "react";
import { applyUiScale, nativeScale } from "@/lib/ui-scale";
import { installApkDownload } from "@/lib/download-utils";
import { applyShellOff } from "@/lib/shell-off";

export function UiScaleController() {
    useEffect(() => { applyUiScale(); applyShellOff(); installApkDownload(); }, []);
    // 安装包缩放界面时，系统以为网页只露出一部分，会让画面在里面平移（顶部被切、底部露白）。
    // 平移多少，就把整页往回挪多少。挪 body 是为了让弹窗等 fixed 元素一起归位。
    useEffect(() => {
        const view = window.visualViewport;
        if (!view) return;
        const pin = () => {
            const scaled = nativeScale() !== 1;
            const x = scaled ? Math.round(view.offsetLeft) : 0;
            const y = scaled ? Math.round(view.offsetTop) : 0;
            const next = x > 0 || y > 0 ? `translate(${x}px, ${y}px)` : "";
            if (document.body.style.transform !== next) document.body.style.transform = next;
        };
        pin();
        view.addEventListener("scroll", pin);
        view.addEventListener("resize", pin);
        // 有些机型收键盘时不发事件；改界面大小后也靠它更新
        const timer = window.setInterval(pin, 500);
        return () => {
            view.removeEventListener("scroll", pin);
            view.removeEventListener("resize", pin);
            window.clearInterval(timer);
            document.body.style.transform = "";
        };
    }, []);
    return null;
}
