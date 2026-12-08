// QR image for a share link.
//
// Links without a fragment use the server's /qr endpoint. A fragment is the
// end-to-end decryption key: it must be drawn here, because a request to
// /qr?url= would put the key in the query string.
import { useEffect, useState } from "react";
import { qrImageURL } from "../lib/share";

interface ShareQrProps {
  url: string;
  alt: string;
  failedLabel: string;
  apiBase?: string;
  size?: number;
}

export default function ShareQr({ url, alt, failedLabel, apiBase = "", size = 220 }: ShareQrProps) {
  const remote = qrImageURL(apiBase, url, size);
  const [src, setSrc] = useState<string | null>(remote);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (remote) return;

    let cancelled = false;
    import("qrcode")
      .then((QR) => QR.toDataURL(url, { width: size, margin: 1, errorCorrectionLevel: "M" }))
      .then((data) => {
        if (!cancelled) setSrc(data);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });

    return () => {
      cancelled = true;
    };
  }, [remote, url, size]);

  if (remote) {
    return <img src={remote} alt={alt} width={size} height={size} />;
  }

  if (failed) {
    return (
      <p className="text-[13px] text-muted" role="alert">
        {failedLabel}
      </p>
    );
  }

  if (!src) {
    return (
      <div role="img" aria-label={alt} aria-busy="true" style={{ width: size, height: size }} />
    );
  }

  return <img src={src} alt={alt} width={size} height={size} />;
}
