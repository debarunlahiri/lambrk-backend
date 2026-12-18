import http from "http";
import https from "https";
import dns from "dns";
import net from "net";

/**
 * Reads a web page's title, description and picture for a chat's link card. The address comes from a user,
 * so only public hosts on the usual web ports are ever contacted, at every redirect.
 */

export interface LinkPreview {
  url: string;
  title: string;
  description: string | null;
  image: string | null;
  siteName: string;
}

const TIMEOUT_MS = 5_000;
const MAX_BYTES = 512 * 1024;
const MAX_REDIRECTS = 3;

/** Everything that isn't the public internet. */
const blocked = new net.BlockList();
[
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.0.2.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["198.51.100.0", 24],
  ["203.0.113.0", 24],
  ["224.0.0.0", 3],
].forEach(([ip, bits]) => blocked.addSubnet(ip as string, bits as number, "ipv4"));

/** IPv6 is allowed only inside the global unicast block, minus the ranges that wrap an IPv4 address. */
const global6 = new net.BlockList();
global6.addSubnet("2000::", 3, "ipv6");
const wrapped6 = new net.BlockList();
wrapped6.addSubnet("2001::", 32, "ipv6");
wrapped6.addSubnet("2002::", 16, "ipv6");

export function isPublicAddress(address: string): boolean {
  const family = net.isIP(address);
  if (family === 4) return !blocked.check(address, "ipv4");
  if (family === 6)
    return global6.check(address, "ipv6") && !wrapped6.check(address, "ipv6");
  return false;
}

/** The DNS lookup the connection itself uses, so the address that was checked is the one connected to. */
const publicLookup: net.LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (error, found) => {
    const list = (found ?? []) as dns.LookupAddress[];
    if (error || !list.length || list.some((a) => !isPublicAddress(a.address))) {
      callback(error ?? new Error("Address not allowed"), "", 4);
      return;
    }
    if ((options as dns.LookupOptions).all) (callback as any)(null, list);
    else callback(null, list[0].address, list[0].family);
  });
};

export function allowedUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (url.port || url.username || url.password) return null;
    // A bare IP address never goes through the lookup above, so it is checked here.
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (net.isIP(host) && !isPublicAddress(host)) return null;
    return url;
  } catch {
    return null;
  }
}

function get(url: URL): Promise<{ redirect?: string; html?: string }> {
  return new Promise((resolve, reject) => {
    const client = url.protocol === "https:" ? https : http;
    const request = client.get(
      url,
      {
        lookup: publicLookup,
        headers: {
          "User-Agent": "LambrkLinkPreview/1.0",
          Accept: "text/html",
          "Accept-Encoding": "identity",
        },
      },
      (response) => {
        const status = response.statusCode ?? 0;
        const location = response.headers.location;
        if (status >= 300 && status < 400 && location) {
          response.destroy();
          return done(() => resolve({ redirect: location }));
        }
        const type = String(response.headers["content-type"] ?? "");
        if (status !== 200 || !type.includes("text/html")) {
          response.destroy();
          return done(() => resolve({}));
        }
        const chunks: Buffer[] = [];
        let size = 0;
        const finish = () => {
          const charset = /charset=["']?([\w-]+)/i.exec(type)?.[1] ?? "utf-8";
          const body = Buffer.concat(chunks);
          let html: string;
          try {
            html = new TextDecoder(charset).decode(body);
          } catch {
            html = body.toString("utf8");
          }
          done(() => resolve({ html }));
        };
        response.on("data", (chunk: Buffer) => {
          chunks.push(chunk);
          size += chunk.length;
          // The tags that matter are in the head; the rest isn't needed.
          if (size >= MAX_BYTES || chunk.includes("</head>")) {
            finish();
            response.destroy();
          }
        });
        response.on("end", finish);
        response.on("error", (e) => done(() => reject(e)));
      },
    );
    // A limit on the whole exchange, so a server that trickles bytes can't hold it open.
    const timer = setTimeout(
      () => request.destroy(new Error("Timed out")),
      TIMEOUT_MS,
    );
    const done = (settle: () => void) => {
      clearTimeout(timer);
      settle();
    };
    request.on("error", (e) => done(() => reject(e)));
  });
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

const decode = (text: string) =>
  text
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, code: string) => {
      if (code[0] !== "#") return ENTITIES[code.toLowerCase()] ?? whole;
      const n =
        code[1].toLowerCase() === "x"
          ? parseInt(code.slice(2), 16)
          : parseInt(code.slice(1), 10);
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
    })
    .replace(/\s+/g, " ")
    .trim();

/** Exported for testing: what a page says about itself. */
export function parsePreview(html: string, url: URL): LinkPreview | null {
  const meta = new Map<string, string>();
  for (const [tag] of html.matchAll(/<meta\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi)) {
    const attrs: Record<string, string> = {};
    for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))
      attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? "";
    const key = (attrs.property || attrs.name || "").toLowerCase();
    if (key && attrs.content && !meta.has(key)) meta.set(key, attrs.content);
  }
  const first = (...keys: string[]) => {
    for (const key of keys) {
      const value = decode(meta.get(key) ?? "");
      if (value) return value;
    }
    return "";
  };
  const title =
    first("og:title", "twitter:title") ||
    decode(/<title[^>]*>([^<]*)<\/title>/i.exec(html)?.[1] ?? "");
  if (!title) return null;

  let image: string | null = null;
  const picture = first("og:image:secure_url", "og:image", "twitter:image");
  if (picture) {
    try {
      // The app only loads secure pictures.
      const resolved = new URL(picture, url);
      if (resolved.protocol === "https:") image = resolved.toString();
    } catch {
      image = null;
    }
  }
  return {
    url: url.toString(),
    title: title.slice(0, 200),
    description:
      first("og:description", "twitter:description", "description").slice(0, 300) ||
      null,
    image,
    siteName:
      first("og:site_name").slice(0, 80) || url.hostname.replace(/^www\./, ""),
  };
}

async function fetchPreview(raw: string): Promise<LinkPreview | null> {
  let url = allowedUrl(raw);
  for (let hop = 0; url && hop <= MAX_REDIRECTS; hop++) {
    const page = await get(url);
    if (page.redirect) {
      url = allowedUrl(new URL(page.redirect, url).toString());
      continue;
    }
    return page.html ? parsePreview(page.html, url) : null;
  }
  return null;
}

/** Kept for a while, failures too: a link in a busy group is asked for by everyone in it. */
const CACHE_MS = 60 * 60 * 1000;
const CACHE_SIZE = 500;
const cache = new Map<string, { at: number; value: Promise<LinkPreview | null> }>();

/**
 * Some sites refuse to be read by a server (a 403 for anything that is not a browser). The card is still shown, built
 * from the address alone: the site's name, and the readable part of the path as the title.
 */
export function previewFromAddress(raw: string): LinkPreview | null {
  const url = allowedUrl(raw);
  if (!url) return null;
  const site = url.hostname.replace(/^www\./, "");
  const slug = url.pathname.split("/").filter(Boolean).pop() ?? "";
  let words = "";
  try {
    words = decodeURIComponent(slug);
  } catch {
    words = slug;
  }
  words = words
    .replace(/\.(html?|php|aspx?|cms)$/i, "")
    .replace(/[-_+]+/g, " ")
    .replace(/\s*\b\d{5,}\b\s*$/, "") // a trailing article number
    .trim();
  const title = words.length >= 8 ? words.charAt(0).toUpperCase() + words.slice(1) : site;
  return { url: url.toString(), title: title.slice(0, 200), description: null, image: null, siteName: site };
}

export function linkPreview(raw: string): Promise<LinkPreview | null> {
  const hit = cache.get(raw);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = fetchPreview(raw)
    .catch(() => null)
    .then((found) => found ?? previewFromAddress(raw));
  cache.delete(raw);
  cache.set(raw, { at: Date.now(), value });
  if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value as string);
  return value;
}
