(() => {
  const mobileUA = navigator.userAgentData && typeof navigator.userAgentData.mobile === "boolean"
    ? navigator.userAgentData.mobile
    : /Android|iPhone|iPad|iPod|Mobile|Windows Phone/i.test(navigator.userAgent);
  const apply = () => {
    const mobile = mobileUA || window.matchMedia("(max-width: 700px)").matches;
    document.documentElement.classList.toggle("device-mobile", mobile);
    document.documentElement.classList.toggle("device-desktop", !mobile);
    document.documentElement.dataset.deviceLayout = mobile ? "mobile" : "desktop";
  };
  apply();
  window.addEventListener("resize", apply, { passive: true });
})();
