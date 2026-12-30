// 安装包的系统返回键/侧滑：android-lock/MainActivity.java 调 window.__floatBack()，
// 返回 false 时壳才把应用退到后台。
const BACK = [
    "[aria-label^='返回']", "[aria-label^='回到']", "[aria-label$='回到桌面']", "[aria-label='Back']", "[aria-label^='Back to']",
    ".page-back-btn", ".cp-float-back", ".rb-wiz-back", ".call-back-btn", ".vns-back", ".xm-back",
    ".wb-initial-back", ".th-back", ".reading-shelf-back", ".rb-back", ".i6-back", ".env-back", ".dw-back",
    ".calendar-back-btn", ".cocreate-back-button", ".cp-reddit-back-button", ".cp-telegram-chat-back",
    ".cp-xhs-detail-back", ".sms-info-back", ".wg-interview-magazine-back", ".game-runtime-floating-back",
].join(",");
const CLOSE = "[aria-label='关闭']";
// 没写标签的返回钮只认图标，且必须在左上角，免得误点“上一页/上个月”
const ICON = "button:has(> svg.lucide-chevron-left), button:has(> svg.lucide-arrow-left)";

/** 整页大小、本不该滚动的容器被顶上去了就拉回来。带顶栏或返回钮的才算页面。 */
export function unshiftPage(el: Element): boolean {
    if (!(el instanceof HTMLElement) || !el.scrollTop || el.clientHeight < window.innerHeight * 0.6) return false;
    const overflow = getComputedStyle(el).overflowY;
    if (overflow !== "hidden" && overflow !== "clip") return false;
    if (!el.querySelector(`header, .lucide-chevron-left, .lucide-arrow-left, ${BACK}`)) return false;
    el.scrollTop = 0;
    return true;
}

// 用文字当返回钮的页面。单个箭头也常用来翻页，只认左上角的
const TEXT = /^([‹←]\s*)?返回$/;
const ARROW = /^[‹←]$/;

const inCorner = (el: Element) => {
    const r = el.getBoundingClientRect();
    return r.left < 80 && r.top < 140;
};

// 只点看得见、没被别的层盖住的那个
function onTop(el: HTMLElement): boolean {
    const r = el.getBoundingClientRect();
    if (!r.width || !r.height) return false;
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return !!hit && el.contains(hit);
}

function findBackButton(): HTMLElement | undefined {
    const visible = (selector: string) => Array.from(document.querySelectorAll<HTMLElement>(selector)).filter(onTop);
    return visible(BACK).pop()
        ?? visible(CLOSE).pop()
        ?? visible(ICON).find(inCorner)
        ?? visible("button").find((el) => {
            const text = el.textContent?.trim() ?? "";
            return TEXT.test(text) || (ARROW.test(text) && inCorner(el));
        });
}

function goBack(): boolean {
    let fixed = window.scrollY > 0;
    if (fixed) window.scrollTo(0, 0);
    document.querySelectorAll("*").forEach((el) => { if (unshiftPage(el)) fixed = true; });
    const button = findBackButton();
    if (button) button.click();
    return !!button || fixed;
}

export function installApkBack() {
    (window as Window & { __floatBack?: () => boolean }).__floatBack = goBack;
}
