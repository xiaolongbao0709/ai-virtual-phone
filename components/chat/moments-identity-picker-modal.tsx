"use client";

import type { UserIdentity } from "@/components/settings/user-identity";
import { User, Check, X } from "lucide-react";

type MomentsIdentityPickerModalProps = {
    open: boolean;
    identities: UserIdentity[];
    selectedIdentityId?: string | null;
    title?: string;
    onSelect: (identity: UserIdentity) => void;
    onClose: () => void;
};

function buildIdentitySubtitle(identity: UserIdentity): string {
    const parts = [
        identity.occupation?.trim(),
        identity.bio?.trim(),
        identity.customSettings?.trim(),
        identity.gender && identity.gender !== "保密" ? identity.gender : "",
        identity.age?.trim() ? `${identity.age.trim()}岁` : "",
    ].filter(Boolean);
    return parts.join(" · ") || "暂无简介或设定";
}

export function MomentsIdentityPickerModal({
    open,
    identities,
    selectedIdentityId,
    title = "选择发布身份",
    onSelect,
    onClose,
}: MomentsIdentityPickerModalProps) {
    if (!open) return null;

    return (
        <div
            className="feed-identity-picker-layer"
            data-ui="modal"
            role="presentation"
            onClick={(event) => {
                event.stopPropagation();
                onClose();
            }}
        >
            <div
                className="feed-identity-picker-dialog"
                data-ui="modal-dialog"
                role="dialog"
                aria-modal="true"
                aria-label={title}
                onClick={(event) => event.stopPropagation()}
            >
                <div className="feed-identity-picker-header">
                    <span className="feed-identity-picker-title">{title}</span>
                    <button
                        type="button"
                        className="feed-identity-picker-close"
                        aria-label="关闭身份选择"
                        onClick={onClose}
                    >
                        <X size={16} strokeWidth={2} />
                    </button>
                </div>

                {identities.length === 0 ? (
                    <div className="feed-identity-picker-empty">
                        还没有用户人设，请先去「设置 → 用户人设」中添加。
                    </div>
                ) : (
                    <div className="feed-identity-picker-list">
                        {identities.map((identity) => {
                            const selected = identity.id === selectedIdentityId;
                            const subtitle = buildIdentitySubtitle(identity);
                            return (
                                <button
                                    key={identity.id}
                                    type="button"
                                    className="feed-identity-picker-item"
                                    data-selected={selected ? "true" : undefined}
                                    onClick={() => onSelect(identity)}
                                >
                                    <div className="feed-identity-picker-avatar">
                                        {identity.avatarUrl ? (
                                            <img src={identity.avatarUrl} alt={identity.name} />
                                        ) : (
                                            <User size={18} strokeWidth={1.8} />
                                        )}
                                    </div>
                                    <div className="feed-identity-picker-copy">
                                        <div className="feed-identity-picker-name-row">
                                            <span className="feed-identity-picker-name">
                                                {identity.name || "未命名身份"}
                                            </span>
                                            {identity.occupation?.trim() && (
                                                <span className="feed-identity-picker-tag">
                                                    {identity.occupation.trim()}
                                                </span>
                                            )}
                                        </div>
                                        <span className="feed-identity-picker-desc">
                                            {subtitle}
                                        </span>
                                    </div>
                                    {selected && (
                                        <span className="feed-identity-picker-check" aria-hidden="true">
                                            <Check size={16} strokeWidth={2.2} />
                                        </span>
                                    )}
                                </button>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
}
