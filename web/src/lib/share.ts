// Commands and paths the share UI copies or navigates to.
//
// Kept free of React so the download command can be tested without a browser:
// a wrong command is how an encrypted file becomes unreadable after the
// sender has already closed the tab.

/** Shell-quote a value so spaces and quotes cannot extend the command. */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

/** True when the share URL carries a client-side key in the fragment. */
export function isE2ELink(url: string): boolean {
  return /#k=[^#]+$/.test(url);
}

export interface ShareCommandInput {
  url: string;
  filename: string;
  /** Server-side OpenPGP encryption (X-Encrypt-Password). */
  encrypted: boolean;
  /** Decrypt with the fragment key, not with X-Decrypt-Password. */
  e2e?: boolean;
}

/**
 * The command a person can paste into a shell to get the file back.
 * End-to-end links use `send get`: curl drops the URL fragment, and the
 * server has never seen the key, so an X-Decrypt-Password header cannot work.
 * The password is always a placeholder: this command sits next to the link and
 * is copied and pasted together with it, so a real password here would travel
 * in the same message as the link it is meant to protect.
 */
export function downloadCommand(input: ShareCommandInput): string {
  if (input.e2e || isE2ELink(input.url)) {
    return `send get ${shellQuote(input.url)}`;
  }

  const file = shellQuote(input.filename);
  const url = shellQuote(input.url);

  if (input.encrypted) {
    return `curl -H ${shellQuote("X-Decrypt-Password: <password>")} ${url} -o ${file}`;
  }

  return `curl ${url} -o ${file}`;
}

/**
 * Path that always returns the stored bytes.
 * The bare /{token}/{filename} URL is the HTML preview when the browser
 * sends Accept: text/html and an empty Referer, which is exactly what a
 * privacy setting or a copied download link does.
 */
export function fileDownloadPath(token: string, filename: string): string {
  return `/get/${encodeURIComponent(token)}/${encodeURIComponent(filename)}`;
}

const downloadActions = new Set(["get", "download", "inline"]);

/**
 * Absolute share URLs open the HTML preview. A click from another page, such
 * as a collection, sends a different Referer, so the browser would save that
 * preview. This points at /get, which always returns the stored bytes.
 */
export function fileDownloadURL(shareURL: string): string {
  let parsed: URL;
  try {
    parsed = new URL(shareURL);
  } catch {
    return shareURL;
  }

  const parts = parsed.pathname.split("/").filter((part) => part.length > 0);
  if (parts.length < 2) return shareURL;

  const prefix = parts.slice(0, -2);
  if (prefix.length > 0 && downloadActions.has(prefix[prefix.length - 1])) {
    return shareURL;
  }

  let token: string;
  let filename: string;
  try {
    token = decodeURIComponent(parts[parts.length - 2]);
    filename = decodeURIComponent(parts[parts.length - 1]);
  } catch {
    return shareURL;
  }

  parsed.pathname =
    "/" + [...prefix, "get", token, filename].map((part) => encodeURIComponent(part)).join("/");
  parsed.hash = "";
  return parsed.toString();
}

/**
 * URL of the server-rendered QR image.
 * Returns null when the link has a fragment. The fragment is the decryption
 * key, and putting it in a query string sends it to the server, its logs,
 * and any cache of `/qr`. Those codes are drawn in the browser instead.
 */
export function qrImageURL(apiBase: string, url: string, size: number): string | null {
  if (url.includes("#")) return null;
  return `${apiBase}/qr?url=${encodeURIComponent(url)}&size=${size}`;
}
