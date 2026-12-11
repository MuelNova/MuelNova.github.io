export function isPortableRemix() {
  return typeof document !== "undefined" && document.documentElement.hasAttribute("data-offline-remix");
}
