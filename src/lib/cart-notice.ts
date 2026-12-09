const BAG = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#c5a059" stroke-width="1.8" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6.2 8h11.6l-.9 10.2a1.2 1.2 0 0 1-1.2 1.1H8.3a1.2 1.2 0 0 1-1.2-1.1L6.2 8Z"/><path stroke-linecap="round" d="M9 8V6.8A3 3 0 0 1 12 3.8 3 3 0 0 1 15 6.8V8"/></svg>`;

let hideTimer = 0;
let noticeAnimation: Animation | undefined;

export function showCartNotice(message: string) {
  let notice = document.getElementById("cart-notice");
  if (!notice) {
    notice = document.createElement("div");
    notice.id = "cart-notice";
    notice.setAttribute("role", "status");
    notice.style.position = "fixed";
    notice.style.right = "16px";
    notice.style.bottom = "16px";
    notice.style.zIndex = "80";
    notice.style.display = "flex";
    notice.style.alignItems = "center";
    notice.style.gap = "10px";
    notice.style.maxWidth = "280px";
    notice.style.padding = "12px 16px";
    notice.style.borderRadius = "2px";
    notice.style.background = "#083534";
    notice.style.color = "#f7f2ea";
    notice.style.fontSize = "14px";
    notice.style.lineHeight = "1.3";
    notice.style.boxShadow = "0 8px 24px rgba(8,53,52,0.18)";
    document.body.appendChild(notice);
  }
  notice.innerHTML = `${BAG}<span></span>`;
  const label = notice.querySelector("span");
  if (label) label.textContent = message;
  window.clearTimeout(hideTimer);
  noticeAnimation?.cancel();
  if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    noticeAnimation = notice.animate([
      { opacity: 0, transform: "translateY(8px)", offset: 0, easing: "ease-out" },
      { opacity: 1, transform: "translateY(0)", offset: 0.08 },
      { opacity: 1, transform: "translateY(0)", offset: 0.92, easing: "ease-in" },
      { opacity: 0, transform: "translateY(4px)", offset: 1 },
    ], { duration: 2800, fill: "both" });
  }
  hideTimer = window.setTimeout(() => notice?.remove(), 2800);
}

export function flyProductImageToCart(button: HTMLButtonElement) {
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

  const source = document.querySelector<HTMLImageElement>("[data-cart-flight-image]");
  const target = document.querySelector<HTMLElement>("[data-cart-flight-target]");
  if (!source?.currentSrc || !source.complete || !source.naturalWidth || !target) return;

  const imageRect = source.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  if (!targetRect.width || targetRect.bottom <= 0 || targetRect.top >= window.innerHeight) return;
  const from = imageRect.top >= 0 && imageRect.bottom <= window.innerHeight
    ? imageRect
    : button.getBoundingClientRect();
  if (!from.width || from.bottom <= 0 || from.top >= window.innerHeight) return;

  const size = Math.min(96, from.width);
  const x = from.left + from.width / 2;
  const y = from.top + from.height / 2;
  const dx = targetRect.left + targetRect.width / 2 - x;
  const dy = targetRect.top + targetRect.height / 2 - y;
  const image = new Image();
  image.src = source.currentSrc;
  image.alt = "";
  image.setAttribute("aria-hidden", "true");
  Object.assign(image.style, {
    position: "fixed",
    left: `${x - size / 2}px`,
    top: `${y - size / 2}px`,
    width: `${size}px`,
    height: `${size}px`,
    objectFit: "contain",
    background: "white",
    borderRadius: "16px",
    boxShadow: "0 8px 24px rgba(8,53,52,0.22)",
    zIndex: "90",
    pointerEvents: "none",
  });
  document.body.appendChild(image);

  const animation = image.animate([
    { transform: "translate(0, 0) scale(1)", opacity: 1 },
    { transform: `translate(${dx * 0.42}px, ${dy * 0.42 - 36}px) scale(0.7)`, opacity: 1, offset: 0.45 },
    { transform: `translate(${dx * 0.9}px, ${dy * 0.9}px) scale(0.42)`, opacity: 1, offset: 0.85 },
    { transform: `translate(${dx}px, ${dy}px) scale(0.16)`, opacity: 0 },
  ], { duration: 1250, easing: "ease-in-out", fill: "forwards" });
  void animation.finished.then(() => image.remove(), () => image.remove());
  return animation;
}
