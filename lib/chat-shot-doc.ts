// 把当前聊天室整页（顶栏、消息区、底栏、壁纸、全部样式）复制成一份独立文档，只换掉内容
// 用独立 iframe 承载：样式和用户看到的一致，又不会和正在用的聊天室互相影响

export type ShotHead = { name: string; avatars: (string | null | undefined)[]; group?: boolean };

/** 页面上现有的全部样式，保持原顺序 */
function collectStyles(doc: Document): string {
    return [...doc.querySelectorAll<HTMLStyleElement | HTMLLinkElement>('style, link[rel="stylesheet"]')]
        .map(el => {
            // 运行时用 insertRule 写入的样式没有文本内容，从 CSSOM 读
            if (el.localName === "style" && !el.textContent && el.sheet) {
                const rules = [...el.sheet.cssRules].map(rule => rule.cssText).join("");
                return `<style>${rules}</style>`;
            }
            return el.outerHTML;
        })
        .join("");
}

export function buildShotDoc(room: HTMLElement, rowsHtml: string, head: ShotHead): string {
    const doc = room.ownerDocument;
    const clone = room.cloneNode(true) as HTMLElement;
    for (const attr of ["data-settings-open", "data-loading", "id"]) clone.removeAttribute(attr);

    clone.classList.toggle("chat-classic-group", !!head.group);

    // 只留顶栏、消息区、底栏；菜单、弹层、特效都不带
    for (const child of [...clone.children]) {
        const keep = child.classList.contains("page-header")
            || child.classList.contains("page-body")
            || child.classList.contains("chat-input-bar");
        if (!keep) child.remove();
    }

    clone.querySelector(".chat-places-bar")?.remove();
    const body = clone.querySelector(":scope > .page-body");
    if (body) body.innerHTML = rowsHtml;

    const name = clone.querySelector(".page-header .chat-classic-name");
    if (name) name.textContent = head.name;
    const avatar = clone.querySelector(".page-header .chat-classic-avatar");
    if (avatar) {
        avatar.classList.toggle("chat-classic-avatar-grid", head.avatars.length > 1);
        avatar.replaceChildren(...head.avatars.slice(0, 4).map(src => {
            if (src) {
                const img = doc.createElement("img");
                img.setAttribute("src", src);
                img.alt = "";
                return img;
            }
            const blank = doc.createElement("span");
            blank.style.cssText = "display:block;width:100%;height:100%;background:var(--c-input)";
            return blank;
        }));
    }

    // 底栏回到空输入框的样子
    const bar = clone.querySelector(":scope > .chat-input-bar");
    const row = bar?.querySelector(":scope > .chat-classic-row");
    if (bar && row) bar.replaceChildren(row);
    bar?.querySelectorAll("textarea, input").forEach(el => {
        el.removeAttribute("value");
        if (el.localName === "textarea") {
            el.textContent = "";
            el.removeAttribute("style");
        }
    });
    bar?.querySelector(".chat-classic-send")?.setAttribute("disabled", "");

    // 样式已经统一收进 head
    clone.querySelectorAll("style, script, iframe").forEach(el => el.remove());

    // 补齐祖先节点（.chat-app 等），让带层级的选择器照常命中
    let tree: Element = clone;
    for (let node = room.parentElement; node && node !== doc.body; node = node.parentElement) {
        const shell = node.cloneNode(false) as Element;
        shell.removeAttribute("id");
        shell.classList.add("shot-chain");
        shell.appendChild(tree);
        tree = shell;
    }

    const html = doc.documentElement.cloneNode(false) as HTMLElement;
    const page = doc.body.cloneNode(false) as HTMLElement;
    page.appendChild(tree);
    html.innerHTML = `<head><meta charset="utf-8">${collectStyles(doc)}<style>
html,body{margin:0!important;padding:0!important;width:100%!important;height:100%!important;overflow:hidden!important}
.shot-chain{display:block!important;position:static!important;width:100%!important;height:100%!important;max-width:none!important;margin:0!important;padding:0!important;transform:none!important;animation:none!important;opacity:1!important}
.chat-room-wrapper{width:100%!important;height:100%!important}
.chat-room-wrapper *{animation:none!important;transition:none!important}
</style></head>`;
    html.appendChild(page);
    return `<!doctype html>${html.outerHTML}`;
}
