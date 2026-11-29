// FilePreview — the landing page a share link opens in a browser.
//
// The server routes GET /{token}/{filename} here for HTML clients, then serves
// this page unchanged; everything below is derived client-side from the URL
// plus a HEAD request, which the server answers without spending a download
// from the file's Max-Downloads budget.
import { useState, useCallback, useEffect, useRef } from "react";
import {
  File as FileIcon,
  Download,
  Copy,
  Check,
  QrCode,
  Lock,
  Eye,
  EyeOff,
  AlertCircle,
  Loader2,
  ShieldCheck,
} from "lucide-react";
import { translations, defaultLang, type Lang } from "../i18n/translations";
import { decrypt, keyFromFragment, DecryptError } from "../lib/e2e";
import { downloadCommand, fileDownloadPath } from "../lib/share";

interface FileInfo {
  token: string;
  filename: string;
  url: string;
  contentType: string;
  size: number;
  remainingDownloads: string;
  remainingDays: string;
  encrypted: boolean;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  const k = 1024;
  const sizes = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fall through
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

function useI18n() {
  const [lang, setLang] = useState<Lang>(defaultLang);
  useEffect(() => {
    const w = window as any;
    const l = w.__LANG__ || localStorage.getItem("lang") || defaultLang;
    if (l in translations) setLang(l as Lang);
  }, []);
  return useCallback(
    (key: string): string => translations[lang]?.[key] ?? translations.en[key] ?? key,
    [lang]
  );
}

/** Split /{token}/{filename} — or /get/{token}/{filename} — out of the path. */
function parseLocation(pathname: string): { token: string; filename: string } | null {
  try {
    const segments = pathname.replace(/^\/+/, "").split("/").filter(Boolean);
    const offset = ["download", "get", "inline"].includes(segments[0]) ? 1 : 0;

    if (segments.length < offset + 2) return null;

    return {
      token: segments[offset],
      filename: decodeURIComponent(segments.slice(offset + 1).join("/")),
    };
  } catch {
    return null;
  }
}

function headerFlag(value: string | null): boolean {
  return value === "1" || value === "true";
}

export default function FilePreview() {
  const t = useI18n();
  const [info, setInfo] = useState<FileInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [showQr, setShowQr] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [working, setWorking] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ name: string; url: string } | null>(null);
  const busyRef = useRef(false);

  // End-to-end encrypted links carry their key in the fragment, which the
  // browser keeps to itself. Everything below happens on this machine.
  const [e2eKey, setE2eKey] = useState<Uint8Array | null>(null);
  const [e2eProgress, setE2eProgress] = useState(0);
  const [e2eError, setE2eError] = useState<string | null>(null);

  useEffect(() => {
    try {
      setE2eKey(keyFromFragment(window.location.hash));
    } catch {
      setE2eKey(null);
      setE2eError(t("preview.e2eNoKeyHint"));
    }
  }, [t]);

  // A decrypted file lives in an object URL; release it when we are done.
  useEffect(() => {
    const url = saved?.url;
    return () => {
      if (url) URL.revokeObjectURL(url);
    };
  }, [saved]);

  useEffect(() => {
    const parsed = parseLocation(window.location.pathname);
    if (!parsed) {
      setError(t("preview.badLink"));
      return;
    }

    const url = `${window.location.origin}/${parsed.token}/${encodeURIComponent(parsed.filename)}`;
    const controller = new AbortController();

    // HEAD does not consume a download, so opening the preview cannot burn the
    // recipient's only allowed fetch. Encryption is a header, not a guess from
    // the stored content type — every password-protected file is text/plain,
    // and so is an ordinary .txt.
    fetch(url, { method: "HEAD", signal: controller.signal })
      .then((res) => {
        if (!res.ok) throw new Error(String(res.status));
        const contentType = res.headers.get("Content-Type") || "application/octet-stream";
        const encrypted = headerFlag(res.headers.get("X-Encrypted"));
        const original = Number(res.headers.get("X-Original-Size") || 0);
        setInfo({
          token: parsed.token,
          filename: parsed.filename,
          url,
          contentType,
          size: original > 0 ? original : Number(res.headers.get("Content-Length") || 0),
          remainingDownloads: res.headers.get("X-Remaining-Downloads") || "n/a",
          remainingDays: res.headers.get("X-Remaining-Days") || "n/a",
          encrypted,
        });
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        setError(t("preview.unavailable"));
      });

    return () => controller.abort();
  }, [t]);

  const rememberDownload = useCallback((name: string, blob: Blob) => {
    const url = URL.createObjectURL(blob);
    setSaved({ name, url });
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }, []);

  // One in-flight fetch. A second click before the first returns would spend
  // a second download from a file that may only allow one.
  const openFile = useCallback(async () => {
    if (!info || busyRef.current) return;
    if (info.encrypted && password === "") {
      setActionError(t("preview.passwordRequired"));
      return;
    }

    busyRef.current = true;
    setWorking(true);
    setActionError(null);
    setE2eError(null);

    try {
      const headers: Record<string, string> = { Accept: "application/octet-stream" };
      if (info.encrypted) headers["X-Decrypt-Password"] = password;

      const res = await fetch(fileDownloadPath(info.token, info.filename), { headers });
      if (res.status === 404) throw new Error("missing");
      if (!res.ok) throw new Error(info.encrypted ? "decrypt" : "fetch");

      if (e2eKey) {
        const ciphertext = new Uint8Array(await res.arrayBuffer());
        const { meta, blob } = await decrypt(ciphertext, e2eKey, (done, total) =>
          setE2eProgress(total > 0 ? Math.round((done / total) * 100) : 0)
        );
        rememberDownload(meta.name || info.filename, blob);
      } else {
        rememberDownload(info.filename, await res.blob());
      }
    } catch (err) {
      if (err instanceof DecryptError) {
        setActionError(t("preview.e2eFailedHint"));
      } else if (err instanceof Error && err.message === "missing") {
        setActionError(t("preview.unavailableHint"));
      } else if (info.encrypted) {
        setActionError(t("preview.passwordWrong"));
      } else {
        setActionError(t("preview.unavailableHint"));
      }
    } finally {
      busyRef.current = false;
      setWorking(false);
    }
  }, [info, password, e2eKey, t, rememberDownload]);

  const copy = useCallback(async (text: string, key: string) => {
    if (await copyText(text)) {
      setCopied(key);
      setTimeout(() => setCopied(null), 2000);
    }
  }, []);

  if (error) {
    return (
      <div className="rounded-3xl border border-border bg-surface p-12 text-center">
        <div className="mx-auto mb-6 flex h-14 w-14 items-center justify-center rounded-2xl bg-[#b533330a] text-[#b53333]">
          <AlertCircle className="h-6 w-6" strokeWidth={1.5} />
        </div>
        <p className="font-serif mb-2 text-[24px] font-medium text-primary">{error}</p>
        <p className="mb-8 text-[15px] text-muted">{t("preview.unavailableHint")}</p>
        <a href="/" className="btn btn-primary">
          {t("error.backHome")}
        </a>
      </div>
    );
  }

  if (!info) {
    return (
      <div
        className="flex items-center justify-center rounded-3xl border border-border bg-surface p-16"
        role="status"
        aria-live="polite"
        aria-label={t("preview.loading")}
      >
        <Loader2 className="h-6 w-6 animate-spin text-[#c96442]" strokeWidth={1.5} />
      </div>
    );
  }

  // The stored bytes are ciphertext, so nothing can be previewed or linked
  // to directly until it has been decrypted here in the browser.
  const isE2E = e2eKey !== null || window.location.hash.length > 1;

  // The full link, key fragment included — that is what the recipient needs.
  const shareURL = info.url + window.location.hash;

  const command = downloadCommand({
    url: isE2E ? shareURL : info.url,
    filename: info.filename,
    encrypted: info.encrypted,
    password: password || undefined,
    e2e: isE2E,
  });

  const isImage = !isE2E && info.contentType.startsWith("image/");
  const isVideo = info.contentType.startsWith("video/");
  const isAudio = info.contentType.startsWith("audio/");
  const isMedia = isImage || isVideo || isAudio;

  // Rendering media issues a real GET, which does spend a download. When the
  // upload has a limited budget, make that the recipient's explicit choice
  // rather than a side effect of opening the link.
  const limited = info.remainingDownloads !== "n/a";
  const showMedia = isMedia && (!limited || revealed);

  return (
    <div className="rounded-3xl border border-border bg-surface p-8 shadow-[0_4px_24px_rgba(0,0,0,0.04)]">
      <div className="mb-6 flex min-w-0 flex-wrap items-center gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#c9644214] text-[#c96442]">
          <FileIcon className="h-5 w-5" strokeWidth={1.5} />
        </div>
        <div className="min-w-0 flex-1">
          <h1
            className="font-serif truncate text-[24px] font-medium text-primary"
            title={info.filename}
          >
            {info.filename}
          </h1>
          <p className="text-[13px] text-muted">
            {formatBytes(info.size)}
            {info.encrypted ? (
              <> · {t("preview.encrypted")}</>
            ) : (
              <>
                {" "}
                · <span className="font-mono">{info.contentType}</span>
              </>
            )}
          </p>
        </div>
      </div>

      <div className="mb-6 flex flex-wrap gap-x-6 gap-y-2 rounded-xl border border-border bg-background px-4 py-3 text-[13px] text-muted">
        <span>
          {t("preview.downloadsLeft")}:{" "}
          <span className="text-primary">
            {limited ? info.remainingDownloads : t("upload.maxDownloadsUnlimited")}
          </span>
        </span>
        <span>
          {t("preview.daysLeft")}:{" "}
          <span className="text-primary">
            {info.remainingDays === "n/a" ? t("upload.expiryNever") : info.remainingDays}
          </span>
        </span>
      </div>

      {isMedia && (
        <div className="mb-6 overflow-hidden rounded-xl border border-border bg-background">
          {showMedia ? (
            <>
              {isImage && (
                <img
                  src={`/inline/${info.token}/${encodeURIComponent(info.filename)}`}
                  alt={info.filename}
                  className="mx-auto max-h-[520px] w-auto max-w-full"
                />
              )}
              {isVideo && (
                <video
                  src={`/inline/${info.token}/${encodeURIComponent(info.filename)}`}
                  controls
                  className="mx-auto max-h-[520px] w-full"
                >
                  {/* Uploaded media carries no caption data; an empty track
                      declares that explicitly rather than omitting it. */}
                  <track kind="captions" />
                </video>
              )}
              {isAudio && (
                <audio
                  src={`/inline/${info.token}/${encodeURIComponent(info.filename)}`}
                  controls
                  className="w-full p-4"
                >
                  <track kind="captions" />
                </audio>
              )}
            </>
          ) : (
            <button
              onClick={() => setRevealed(true)}
              className="flex w-full flex-col items-center gap-2 px-6 py-12 text-muted transition-colors hover:text-primary"
            >
              <Eye className="h-6 w-6" strokeWidth={1.5} />
              <span className="text-[15px]">{t("preview.reveal")}</span>
              <span className="text-[12px] text-muted-dark">{t("preview.revealNote")}</span>
            </button>
          )}
        </div>
      )}

      {isE2E && !e2eKey ? (
        <div className="mb-6 rounded-xl border border-[#5a8a4a33] bg-[#5a8a4a0a] p-5">
          <div className="mb-3 flex items-center gap-2 text-[13px] font-medium text-[#5a8a4a]">
            <ShieldCheck className="h-4 w-4" strokeWidth={1.5} />
            {t("preview.e2eTitle")}
          </div>
          <p className="mb-1 text-[15px] text-primary">{t("preview.e2eNoKey")}</p>
          <p className="text-[13px] text-muted">{e2eError ?? t("preview.e2eNoKeyHint")}</p>
        </div>
      ) : saved ? (
        <div className="mb-6">
          <a
            href={saved.url}
            download={saved.name}
            className="btn btn-primary w-full justify-center"
          >
            <Download className="h-4 w-4" strokeWidth={1.75} />
            <span>{saved.name}</span>
          </a>
          {isE2E && <p className="mt-3 text-[12px] text-muted-dark">{t("preview.e2eReady")}</p>}
        </div>
      ) : info.encrypted || isE2E ? (
        <form
          className="mb-6 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void openFile();
          }}
        >
          {isE2E && (
            <div className="flex items-center gap-2 text-[13px] font-medium text-[#5a8a4a]">
              <ShieldCheck className="h-4 w-4" strokeWidth={1.5} />
              {t("preview.e2eTitle")}
            </div>
          )}
          {info.encrypted && (
            <div>
              <label
                htmlFor="preview-password"
                className="mb-2 block text-[13px] font-medium text-primary"
              >
                {t("preview.passwordLabel")}
              </label>
              <div className="flex gap-2">
                <input
                  id="preview-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-xl border border-border bg-background px-4 py-2.5 font-mono text-[14px] text-primary outline-none focus:border-[#c96442]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  className="flex w-12 shrink-0 items-center justify-center rounded-xl border border-border bg-surface-light text-muted"
                  aria-label={showPassword ? t("upload.passwordHide") : t("upload.passwordShow")}
                >
                  {showPassword ? (
                    <EyeOff className="h-4 w-4" strokeWidth={1.5} />
                  ) : (
                    <Eye className="h-4 w-4" strokeWidth={1.5} />
                  )}
                </button>
              </div>
            </div>
          )}
          <button
            type="submit"
            className="btn btn-primary w-full justify-center"
            disabled={working}
            aria-busy={working}
          >
            {working ? (
              <Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.75} />
            ) : isE2E ? (
              <ShieldCheck className="h-4 w-4" strokeWidth={1.75} />
            ) : (
              <Lock className="h-4 w-4" strokeWidth={1.75} />
            )}
            <span>
              {working
                ? t("preview.decrypting")
                : isE2E
                  ? t("preview.e2eDownload")
                  : t("preview.passwordSubmit")}
            </span>
          </button>
          {working && e2eProgress > 0 && (
            <p className="text-[13px] text-muted">
              {t("preview.e2eDecrypting")} {e2eProgress}%
            </p>
          )}
          {actionError && (
            <p className="text-[13px] text-[#b53333]" role="alert">
              {actionError}
            </p>
          )}
        </form>
      ) : (
        <a
          href={fileDownloadPath(info.token, info.filename)}
          className="btn btn-primary mb-6 w-full justify-center"
          download={info.filename}
        >
          <Download className="h-4 w-4" strokeWidth={1.75} />
          <span>{t("preview.download")}</span>
        </a>
      )}

      <div className="space-y-4">
        <div>
          <label className="mb-2 block text-[13px] font-medium text-primary">
            {t("upload.shareLink")}
          </label>
          <div className="flex gap-2">
            <code
              className="flex-1 truncate rounded-xl border border-border bg-background px-4 py-3 font-mono text-[13px] text-primary"
              title={shareURL}
            >
              {shareURL}
            </code>
            <button
              onClick={() => copy(shareURL, "url")}
              className="flex w-12 shrink-0 items-center justify-center rounded-xl border border-border bg-surface-light text-muted transition-colors hover:text-primary"
              aria-label={t("upload.copyLink")}
            >
              {copied === "url" ? (
                <Check className="h-4 w-4 text-[#5a8a4a]" strokeWidth={2} />
              ) : (
                <Copy className="h-4 w-4" strokeWidth={1.5} />
              )}
            </button>
          </div>
        </div>

        <div>
          <label className="mb-2 block text-[13px] font-medium text-primary">
            {isE2E
              ? t("upload.e2eCmd")
              : info.encrypted
                ? t("upload.decryptCmd")
                : t("upload.downloadCmd")}
          </label>
          <div className="flex gap-2">
            <code className="flex-1 overflow-x-auto whitespace-nowrap rounded-xl border border-border bg-background px-4 py-3 font-mono text-[13px] text-primary">
              {command}
            </code>
            <button
              onClick={() => copy(command, "curl")}
              className="flex w-12 shrink-0 items-center justify-center rounded-xl border border-border bg-surface-light text-muted transition-colors hover:text-primary"
              aria-label={t("upload.copyCurl")}
            >
              {copied === "curl" ? (
                <Check className="h-4 w-4 text-[#5a8a4a]" strokeWidth={2} />
              ) : (
                <Copy className="h-4 w-4" strokeWidth={1.5} />
              )}
            </button>
          </div>
        </div>

        <div>
          <button
            onClick={() => setShowQr((v) => !v)}
            className="flex items-center gap-2 rounded-lg px-2 py-1 text-[13px] text-muted transition-colors hover:text-primary"
            aria-expanded={showQr}
          >
            <QrCode className="h-4 w-4" strokeWidth={1.5} />
            {showQr ? t("upload.qrHide") : t("upload.qrShow")}
          </button>

          {showQr && (
            <div className="mt-3 flex justify-center rounded-xl border border-border bg-white p-4">
              <img
                src={`/qr?url=${encodeURIComponent(shareURL)}&size=220`}
                alt={t("upload.qrAlt")}
                width={220}
                height={220}
                loading="lazy"
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
