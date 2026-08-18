"use client";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body
        style={{
          background: "#0d1018",
          color: "#f5f7fb",
          fontFamily: "system-ui, sans-serif",
          minHeight: "100vh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: "1rem",
          padding: "1.5rem",
          textAlign: "center",
        }}
      >
        <h1 style={{ fontSize: "1.25rem", fontWeight: 600 }}>Application error</h1>
        <p style={{ color: "#949dad", fontSize: "0.875rem", maxWidth: "32rem" }}>
          The application failed to start rendering. Check the server logs for details.
        </p>
        {error.digest ? (
          <p style={{ color: "#949dad", fontSize: "0.75rem" }}>Reference: {error.digest}</p>
        ) : null}
        <button
          onClick={reset}
          style={{
            background: "#6758ff",
            color: "#ffffff",
            border: "none",
            borderRadius: "0.5rem",
            padding: "0.5rem 1rem",
            fontSize: "0.875rem",
            cursor: "pointer",
          }}
        >
          Try again
        </button>
      </body>
    </html>
  );
}
