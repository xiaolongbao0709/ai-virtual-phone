// 不引用任何模块：工具箱启动时就要读取，避免循环引用
export const KEEPSAKE_TOOLS = [
    { id: "keepsake_diary", name: "交换日记", actions: "查看、新增、编辑、删除、记忆", description: "查看交换日记，写一篇新的，修改或删除你自己写的，记入记忆。" },
    { id: "keepsake_capsule", name: "时间胶囊", actions: "查看、新增、记忆", description: "查看时间胶囊，给未来埋一封信（date 为开启日期），把已打开的记入记忆。" },
    { id: "keepsake_wish", name: "愿望清单", actions: "查看、新增、编辑、删除、完成、记忆", description: "管理你和{{user}}的约定。" },
    { id: "keepsake_booth", name: "合照机", actions: "新增", description: `和{{user}}拍一张合照（content 填姿势：比心、脸贴脸、一起比耶、背靠背、摸头杀）。` },
    { id: "keepsake_report", name: "关系年报", actions: "查看、记忆", description: "查看今年和{{user}}的聊天统计，记入记忆。" },
    { id: "keepsake_holiday", name: "节日卡片", actions: "查看、新增、编辑、删除、记忆", description: "管理纪念日（新增时 content 为名称，date 为日期）。" },
    { id: "phone_status", name: "手机状态", actions: "查看、震动", description: "查看{{user}}手机的电量和网络，或让手机震动一下。启用时，{{user}}每次上线会告诉你离开了多久。" },
] as const;

export function keepsakeDefinition(name: string, actions: string, description: string) {
    return {
        name,
        description,
        parameterSchema: JSON.stringify({ type: "object", properties: {
            action: { type: "string", description: actions },
            id: { type: "string", description: "编辑/删除/完成/记忆时填，来自“查看”结果" },
            content: { type: "string" },
            date: { type: "string", description: "YYYY-MM-DD" },
        }, required: ["action"] }),
        usageGuide: [`服务：${name}`, `用途：${description}`, `action 可选：${actions}`, "编辑、删除、记忆前先用“查看”拿到 id。", "示例：", `[执行动作:${name}({"action":"${actions.split("、")[0]}"})]`].join("\n"),
    };
}
