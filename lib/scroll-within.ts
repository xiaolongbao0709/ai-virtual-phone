// 只滚最近的那个可滚动容器。原生 scrollIntoView 会连 overflow:hidden 的外层和整页一起滚，
// 手机上表现为顶栏被顶出屏幕、底部露白。
export function scrollWithin(el: Element | null | undefined, block: "start" | "center" | "nearest" = "start", behavior: ScrollBehavior = "auto") {
    let box = el?.parentElement;
    while (box && !(/auto|scroll/.test(getComputedStyle(box).overflowY) && box.scrollHeight > box.clientHeight)) box = box.parentElement;
    if (!el || !box) return;
    const a = el.getBoundingClientRect(), b = box.getBoundingClientRect();
    // 界面缩放时，屏幕像素和布局像素不一致
    const scale = b.height / box.offsetHeight || 1;
    let delta = a.top - b.top;
    if (block === "center") delta -= (b.height - a.height) / 2;
    if (block === "nearest") delta = a.top < b.top ? a.top - b.top : a.bottom > b.bottom ? Math.min(a.bottom - b.bottom, a.top - b.top) : 0;
    box.scrollBy({ top: delta / scale, behavior });
}
