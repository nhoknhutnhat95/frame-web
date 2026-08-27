import Link from "next/link";
import { FileQuestion } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-4 px-6 text-center">
      <div className="flex size-14 items-center justify-center rounded-xl bg-panel">
        <FileQuestion className="size-6 text-muted-foreground" aria-hidden />
      </div>
      <h1 className="text-xl font-semibold">Không tìm thấy trang</h1>
      <p className="max-w-md text-sm text-muted-foreground">
        Trang bạn tìm không tồn tại, hoặc bạn không có quyền xem nó.
      </p>
      <Button asChild>
        <Link href="/projects">Về danh sách dự án</Link>
      </Button>
    </main>
  );
}
