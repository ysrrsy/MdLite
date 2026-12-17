// 页面里自己画的弹出菜单，样式和 Obsidian 一样：左边是图标，右边是打勾或子菜单的箭头。
// 鼠标和键盘（↑↓←→、Enter、Esc）都能操作。菜单项按下鼠标时不抢焦点，编辑器或表格格子一直保持焦点和选区。

import { ICONS } from "./icons";

/// 菜单项；null 是分隔线。有 children 的是子菜单；checked 为 true 时右边打勾。
export type MenuItem = { id?: string; label: string; icon?: string; enabled?: boolean; checked?: boolean; children?: MenuItem[] } | null;

interface Level {
  el: HTMLElement;
  items: MenuItem[];
  rows: (HTMLElement | null)[];
  active: number;
  parent: number; // 在上一级里是第几项（第一级为 -1）
}

let levels: Level[] = [];
let onSelect: ((id: string) => void) | null = null;
let hoverTimer = 0;

export const menuOpen = () => levels.length > 0;

export function icon(name: string): SVGSVGElement {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("class", "md-icon");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = ICONS[name] ?? "";
  return svg;
}

const usable = (it: MenuItem) => !!it && it.enabled !== false;

/// 在 (x, y) 处打开菜单；选中某项后关闭菜单，再调用 select(id)
export function openMenu(items: MenuItem[], x: number, y: number, select: (id: string) => void) {
  closeMenu();
  if (!items.some(Boolean)) return;
  onSelect = select;
  const lv = render(items, 0, -1);
  levels.push(lv);
  place(lv.el, x, y);
}

export function closeMenu() {
  clearTimeout(hoverTimer);
  truncate(0);
  onSelect = null;
}

function truncate(n: number) {
  while (levels.length > n) levels.pop()!.el.remove();
}

function render(items: MenuItem[], depth: number, parent: number): Level {
  const el = document.createElement("div");
  el.className = "md-menu";
  el.setAttribute("role", "menu");
  const rows = items.map((it, i) => {
    if (!it) {
      const sep = document.createElement("div");
      sep.className = "md-menu-sep";
      sep.setAttribute("role", "separator");
      el.appendChild(sep);
      return null;
    }
    const row = document.createElement("div");
    row.className = "md-menu-item";
    row.setAttribute("role", "menuitem");
    if (it.enabled === false) {
      row.classList.add("disabled");
      row.setAttribute("aria-disabled", "true");
    }
    if (it.children) row.setAttribute("aria-haspopup", "menu");
    if (it.checked) row.setAttribute("aria-checked", "true");
    const ic = document.createElement("span");
    ic.className = "md-menu-icon";
    if (it.icon) ic.appendChild(icon(it.icon));
    const label = document.createElement("span");
    label.className = "md-menu-label";
    label.textContent = it.label;
    const aside = document.createElement("span");
    aside.className = "md-menu-aside";
    if (it.children) aside.appendChild(icon("chevron-right"));
    else if (it.checked) aside.appendChild(icon("check"));
    row.append(ic, label, aside);
    row.addEventListener("mousedown", (e) => e.preventDefault());
    row.addEventListener("mouseenter", () => hover(depth, i));
    row.addEventListener("click", () => activate(depth, i, false));
    el.appendChild(row);
    return row;
  });
  el.addEventListener("mousedown", (e) => e.preventDefault());
  el.addEventListener("contextmenu", (e) => e.preventDefault());
  document.body.appendChild(el);
  return { el, items, rows, active: -1, parent };
}

function setActive(depth: number, i: number) {
  const lv = levels[depth];
  if (!lv) return;
  lv.rows[lv.active]?.classList.remove("active");
  lv.active = i;
  lv.rows[i]?.classList.add("active");
}

// 鼠标移到某项：高亮它；稍等一下再打开（或关掉）子菜单，斜着把鼠标移向子菜单时不会被中途经过的项打断
function hover(depth: number, i: number) {
  clearTimeout(hoverTimer);
  setActive(depth, i);
  if (depth > 0) setActive(depth - 1, levels[depth].parent);
  hoverTimer = window.setTimeout(() => {
    const it = levels[depth]?.items[i];
    if (it?.children && it.enabled !== false) openSub(depth, i, false);
    else truncate(depth + 1);
  }, 120);
}

function activate(depth: number, i: number, keyboard: boolean) {
  const it = levels[depth]?.items[i];
  if (!usable(it)) return;
  if (it!.children) {
    openSub(depth, i, keyboard);
    return;
  }
  const select = onSelect;
  closeMenu();
  if (it!.id && select) select(it!.id);
}

function openSub(depth: number, i: number, keyboard: boolean) {
  clearTimeout(hoverTimer);
  const sub = levels[depth + 1];
  if (!sub || sub.parent !== i) {
    truncate(depth + 1);
    const row = levels[depth].rows[i]!;
    const lv = render(levels[depth].items[i]!.children!, depth + 1, i);
    levels.push(lv);
    const r = row.getBoundingClientRect();
    const w = lv.el.offsetWidth;
    // 右边放得下就放右边，否则放到左边（和 Obsidian 一样）
    const x = r.right + w <= innerWidth - 4 ? r.right - 2 : r.left - w + 2;
    place(lv.el, x, r.top - 5);
  }
  if (keyboard) setActive(depth + 1, next(levels[depth + 1], -1, 1));
}

// 放在 (x, y)，超出窗口时往回挪；比窗口还高时出现滚动条
function place(el: HTMLElement, x: number, y: number) {
  const maxH = innerHeight - 8;
  if (el.offsetHeight > maxH) {
    el.style.maxHeight = maxH + "px";
    el.style.overflowY = "auto";
  }
  const w = el.offsetWidth;
  const h = Math.min(el.offsetHeight, maxH);
  el.style.left = Math.max(4, Math.min(x, innerWidth - w - 4)) + "px";
  el.style.top = Math.max(4, Math.min(y, innerHeight - h - 4)) + "px";
}

function next(lv: Level, from: number, dir: 1 | -1): number {
  const n = lv.items.length;
  for (let k = 1; k <= n; k++) {
    const i = (((from + dir * k) % n) + n) % n;
    if (usable(lv.items[i])) return i;
  }
  return -1;
}

window.addEventListener(
  "keydown",
  (e) => {
    if (!levels.length || ["Shift", "Control", "Alt", "Meta"].includes(e.key)) return;
    const d = levels.length - 1;
    const lv = levels[d];
    const it = lv.items[lv.active];
    switch (e.key) {
      case "ArrowDown":
      case "ArrowUp":
        setActive(d, next(lv, lv.active < 0 && e.key === "ArrowUp" ? 0 : lv.active, e.key === "ArrowDown" ? 1 : -1));
        break;
      case "ArrowRight":
        if (it?.children && it.enabled !== false) openSub(d, lv.active, true);
        break;
      case "ArrowLeft":
        if (d > 0) truncate(d);
        break;
      case "Enter":
      case " ":
        if (lv.active >= 0) activate(d, lv.active, true);
        break;
      case "Escape":
        if (d > 0) truncate(d);
        else closeMenu();
        break;
      default:
        closeMenu(); // 其他按键：关掉菜单，按键照常生效
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  },
  true,
);

const inMenu = (t: EventTarget | null) => t instanceof Node && levels.some((l) => l.el.contains(t));
window.addEventListener("mousedown", (e) => levels.length && !inMenu(e.target) && closeMenu(), true);
window.addEventListener("wheel", (e) => levels.length && !inMenu(e.target) && closeMenu(), { capture: true, passive: true });
window.addEventListener("blur", () => closeMenu());
window.addEventListener("resize", () => closeMenu());
