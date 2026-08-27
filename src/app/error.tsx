"use client";

import { useEffect } from "react";
import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // The digest is the only safe correlation handle; the stack stays server-side.
    console.error("Unhandled UI error", error.digest ?? error.message);
  }, [error]);

  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-4 px-6 text-center">
      <div className="flex size-14 items-center justify-center rounded-xl bg-panel">
        <TriangleAlert className="size-6 text-destructive" aria-hidden />
      </div>
      <h1 className="text-xl font-semibold">Đã có lỗi xảy ra</h1>
      <p className="max-w-md text-sm text-muted-foreground">
        Không tải được màn hình này. Thử lại, và nếu vẫn vậy thì kiểm tra xem ứng dụng có kết nối
        được tới MongoDB và kho media của nó không.
      </p>
      {error.digest ? (
        <p className="font-mono text-xs text-muted-foreground">Mã tham chiếu: {error.digest}</p>
      ) : null}
      <Button onClick={reset}>Thử lại</Button>
    </main>
  );
}
