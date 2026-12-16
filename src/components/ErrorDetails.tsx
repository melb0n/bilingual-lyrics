"use client";

/**
 * Shown instead of a blank "Application error" page. It prints the error itself, so a crash in an
 * unusual browser (an in-app MIDI browser on iPad, say) can be reported with a screenshot.
 */
export default function ErrorDetails({ error, reset }: { error: Error & { digest?: string }; reset?: () => void }) {
  const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
  const resetStand = () => {
    try {
      localStorage.removeItem("music-stand");
    } catch {}
    location.reload();
  };
  return (
    <div
      style={{ padding: 24, fontFamily: "system-ui, sans-serif", maxWidth: 760, margin: "0 auto", color: "#222", background: "#f6f6f5" }}
    >
      <h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 8 }}>Something went wrong on this page</h1>
      <p style={{ marginBottom: 16 }}>Take a screenshot of this screen and send it, so it can be fixed.</p>
      <pre
        style={{
          whiteSpace: "pre-wrap",
          wordBreak: "break-word",
          fontSize: 13,
          background: "#fff",
          border: "1px solid #ddd",
          borderRadius: 8,
          padding: 12,
        }}
      >
        {`${error?.name ?? "Error"}: ${error?.message ?? String(error)}\n\n${(error?.stack ?? "")
          .split("\n")
          .filter((l) => !l.includes(error?.message ?? "\u0000"))
          .slice(0, 8)
          .join("\n")}${error?.digest ? `\n\ndigest: ${error.digest}` : ""}\n\n${ua}`}
      </pre>
      <div style={{ display: "flex", gap: 12, marginTop: 16, flexWrap: "wrap" }}>
        <button
          onClick={() => (reset ? reset() : location.reload())}
          style={{ padding: "10px 16px", borderRadius: 8, background: "#5b6cff", color: "#fff", border: 0 }}
        >
          Try again
        </button>
        <button onClick={resetStand} style={{ padding: "10px 16px", borderRadius: 8, background: "#fff", border: "1px solid #ccc" }}>
          Reset stand settings and reload
        </button>
      </div>
    </div>
  );
}
