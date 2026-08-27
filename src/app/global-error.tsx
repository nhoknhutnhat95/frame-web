"use client";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="vi">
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
        <h1 style={{ fontSize: "1.25rem", fontWeight: 600 }}>Lỗi ứng dụng</h1>
        <p style={{ color: "#949dad", fontSize: "0.875rem", maxWidth: "32rem" }}>
          Ứng dụng không khởi động được phần hiển thị. Xem log của máy chủ để biết chi tiết.
        </p>
        {error.digest ? (
          <p style={{ color: "#949dad", fontSize: "0.75rem" }}>Mã tham chiếu: {error.digest}</p>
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
          Thử lại
        </button>
      </body>
    </html>
  );
}
