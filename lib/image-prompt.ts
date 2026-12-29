// OpenAI 图像接口没有 negative_prompt 参数，多传字段可能直接 400，所以写成文字要求拼进提示词。
export function mergePrompt(description: string, extraPrompt: string, negativePrompt = ""): string {
  const negative = negativePrompt.trim();
  return [
    description.trim(),
    extraPrompt.trim(),
    negative ? `画面中不要出现以下内容：${negative}` : "",
  ].filter(Boolean).join("\n\n");
}
