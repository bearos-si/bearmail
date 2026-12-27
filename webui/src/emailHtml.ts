import DOMPurify from "dompurify";

export function isExternalRsvpHref(href: string): boolean {
  let url: URL;
  try {
    url = new URL(href, "https://invalid.example");
  } catch {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  const host = url.hostname.replace(/^www\./, "").toLowerCase();
  const pathAndQuery = `${url.pathname}${url.search}`.toLowerCase();
  const action = url.searchParams.get("action")?.toLowerCase();
  if (host === "calendar.google.com" || (host === "google.com" && pathAndQuery.includes("/calendar/event"))) {
    return action === "respond" || url.searchParams.has("rst");
  }
  if (host.endsWith("outlook.office.com") || host.endsWith("outlook.live.com") || host.endsWith("office365.com")) {
    return /rsvp|respond/.test(pathAndQuery);
  }
  return false;
}

export function stripExternalRsvpLinks(document_: ParentNode): void {
  for (const link of [...document_.querySelectorAll("a")]) {
    if (!isExternalRsvpHref(link.getAttribute("href") ?? link.href)) continue;
    const row = link.closest("tr");
    link.remove();
    if (row && !row.querySelector("a") && !row.textContent?.trim()) row.remove();
  }
}

function hasValidRemoteSource(source: string): boolean {
  try {
    return Boolean(new URL(source, "https://invalid.example").hostname);
  } catch {
    return false;
  }
}

function imageSize(image: HTMLImageElement, dimension: "width" | "height"): number | null {
  const value = image.style[dimension] || image.getAttribute(dimension) || "";
  const match = /^(\d*\.?\d+)([a-z%]*)$/i.exec(value.trim());
  if (!match) return null;
  const size = Number(match[1]);
  return size === 0 || !match[2] || match[2].toLowerCase() === "px" ? size : null;
}

function isHiddenImage(image: HTMLImageElement): boolean {
  const width = imageSize(image, "width");
  const height = imageSize(image, "height");
  // A one-pixel image is typically a tracking beacon.
  if (width === 0 || height === 0 || (width !== null && height !== null && width <= 1 && height <= 1)) return true;
  for (let element: HTMLElement | null = image; element; element = element.parentElement) {
    const { display, visibility, opacity } = element.style;
    if (element.hidden || display === "none" || visibility === "hidden" || visibility === "collapse"
      || (opacity !== "" && Number.parseFloat(opacity) === 0)) return true;
  }
  return false;
}

export function sanitizeEmailHtml(
  rawHtml: string,
  options: { allowImages: boolean; stripExternalRsvp?: boolean },
): { html: string; hasRemoteImages: boolean } {
  const fragment = DOMPurify.sanitize(rawHtml, {
    FORBID_TAGS: ["script", "style", "form", "input", "button", "video", "audio"],
    FORBID_ATTR: ["srcset", "onerror", "onclick"],
    RETURN_DOM_FRAGMENT: true,
  });
  fragment.querySelectorAll("a").forEach((link) => {
    link.target = "_blank";
    link.rel = "noopener noreferrer";
  });
  if (options.stripExternalRsvp) stripExternalRsvpLinks(fragment);
  let hasRemoteImages = false;
  for (const image of fragment.querySelectorAll<HTMLImageElement>("img[src]")) {
    const source = image.getAttribute("src")?.trim() ?? "";
    if (!/^(https?:)?\/\//i.test(source)) continue;
    if (!hasValidRemoteSource(source) || isHiddenImage(image)) {
      image.remove();
      continue;
    }
    hasRemoteImages = true;
    if (!options.allowImages) image.remove();
  }
  const template = document.createElement("template");
  template.content.append(fragment);
  const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${options.allowImages ? "https: http: data: cid:" : "data: cid:"}; style-src 'unsafe-inline'; font-src 'none'; base-uri 'none'; form-action 'none'">`;
  const style = `<style>body{margin:0;color:#273640;font:15px/1.65 system-ui,sans-serif;overflow-wrap:anywhere}a{color:#0d7068}img{max-width:100%;height:auto}blockquote{border-left:3px solid #d9dfe1;margin-left:0;padding-left:16px;color:#64737c}</style>`;
  return { html: `<!doctype html><html><head>${csp}${style}</head><body>${template.innerHTML}</body></html>`, hasRemoteImages };
}
