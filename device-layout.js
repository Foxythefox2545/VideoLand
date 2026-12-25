(() => {
  const root = document.documentElement;
  const mobileUA = /Android|iPhone|iPad|iPod|Mobile|Windows Phone/i.test(navigator.userAgent);
  const touchPhone = navigator.maxTouchPoints > 0 &&
    Math.min(window.screen.width || 9999, window.screen.height || 9999) <= 900;
  const apply = () => {
    const narrowViewport = window.matchMedia("(max-width: 700px)").matches;
    const mobile = mobileUA || touchPhone || narrowViewport;
    root.classList.toggle("device-mobile", mobile);
    root.classList.toggle("device-desktop", !mobile);
    root.dataset.deviceLayout = mobile ? "mobile" : "desktop";
  };
  apply();
  window.addEventListener("resize", apply, { passive: true });
  window.addEventListener("orientationchange", apply, { passive: true });
})();