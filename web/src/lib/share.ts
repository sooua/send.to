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
  /** Password for this upload. Omitted from history; only the live result has it. */
  password?: string;
  /** Decrypt with the fragment key, not with X-Decrypt-Password. */
  e2e?: boolean;
}

/**
 * The command a person can paste into a shell to get the file back.
 * End-to-end links use `send get`: curl drops the URL fragment, and the
 * server has never seen the key, so an X-Decrypt-Password header cannot work.
 */
export function downloadCommand(input: ShareCommandInput): string {
  if (input.e2e || isE2ELink(input.url)) {
    return `send get ${shellQuote(input.url)}`;
  }

  const file = shellQuote(input.filename);
  const url = shellQuote(input.url);

  if (input.encrypted) {
    const secret = input.password && input.password.length > 0 ? input.password : "<password>";
    return `curl -H ${shellQuote(`X-Decrypt-Password: ${secret}`)} ${url} -o ${file}`;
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
