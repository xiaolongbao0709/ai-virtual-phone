"use client";

/** 主题 App 里的开关样式（与「状态栏」那一行一致） */
export function ThemeSwitch({ checked, onChange, label }: { checked: boolean; onChange: (next: boolean) => void; label: string }) {
    return (
        <label className="block w-10 h-[22px] cursor-pointer relative shrink-0 ml-auto" onClick={e => e.stopPropagation()}>
            <input
                type="checkbox"
                aria-label={label}
                checked={checked}
                onChange={e => onChange(e.target.checked)}
                className="w-full h-full rounded-[11px] m-0 outline-none"
                style={{ appearance: "none", backgroundColor: checked ? "var(--c-success)" : "var(--c-page-body-bg)", border: checked ? "none" : "1px solid var(--c-input-border)", transition: "0.2s" }}
            />
            <div className="absolute w-[18px] h-[18px] bg-white rounded-full top-[2px] pointer-events-none" style={{ left: checked ? 20 : 2, transition: "0.2s", boxShadow: "0 2px 4px rgba(0,0,0,0.15)" }} />
        </label>
    );
}
