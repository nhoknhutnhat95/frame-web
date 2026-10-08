"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/server/auth/client";
import { signInSchema, signUpSchema } from "@/schemas/auth";
import { APP_NAME } from "@/lib/constants";

type Mode = "sign-in" | "sign-up";

interface AuthFormProps {
  mode: Mode;
}

type FieldErrors = Partial<Record<"name" | "email" | "password", string>>;

const COPY = {
  "sign-in": {
    title: "Đăng nhập",
    subtitle: `Chào mừng trở lại ${APP_NAME}.`,
    submit: "Đăng nhập",
    switchPrompt: "Chưa có tài khoản?",
    switchLabel: "Tạo tài khoản",
    switchHref: "/sign-up",
  },
  "sign-up": {
    title: "Tạo tài khoản",
    subtitle: "Mở một dự án và duyệt công việc cùng đội của bạn.",
    submit: "Tạo tài khoản",
    switchPrompt: "Đã có tài khoản?",
    switchLabel: "Đăng nhập",
    switchHref: "/sign-in",
  },
} as const;

/**
 * Only a path within this app is followed after signing in.
 *
 * A `next` that starts with "//" or carries a scheme would be an open
 * redirect: land on our sign-in, hand over credentials, get sent somewhere
 * else entirely.
 */
export function safeRedirect(value: string | null): string {
  if (!value) return "/projects";
  if (!value.startsWith("/") || value.startsWith("//")) return "/projects";
  return value;
}

export function AuthForm({ mode }: AuthFormProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = safeRedirect(searchParams.get("next"));
  const [isPending, startTransition] = useTransition();
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const copy = COPY[mode];

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFormError(null);
    setFieldErrors({});

    const formData = new FormData(event.currentTarget);
    const raw = {
      name: String(formData.get("name") ?? ""),
      email: String(formData.get("email") ?? ""),
      password: String(formData.get("password") ?? ""),
    };

    const schema = mode === "sign-up" ? signUpSchema : signInSchema;
    const parsed = schema.safeParse(
      mode === "sign-up" ? raw : { email: raw.email, password: raw.password },
    );

    if (!parsed.success) {
      const errors: FieldErrors = {};
      for (const issue of parsed.error.issues) {
        const key = issue.path[0];
        if (key === "name" || key === "email" || key === "password") {
          errors[key] ??= issue.message;
        }
      }
      setFieldErrors(errors);
      return;
    }

    startTransition(async () => {
      const result =
        mode === "sign-up"
          ? await authClient.signUp.email({
              name: raw.name.trim(),
              email: parsed.data.email,
              password: parsed.data.password,
            })
          : await authClient.signIn.email({
              email: parsed.data.email,
              password: parsed.data.password,
            });

      if (result.error) {
        // Deliberately generic: a precise message would confirm whether a
        // login name is registered.
        setFormError(
          mode === "sign-up"
            ? "Không tạo được tài khoản đó. Thử một tên đăng nhập khác."
            : "Tên đăng nhập hoặc mật khẩu không khớp với tài khoản nào.",
        );
        return;
      }

      router.push(next);
      router.refresh();
    });
  }

  return (
    <form onSubmit={handleSubmit} className="flex w-full flex-col gap-5" noValidate>
      <div className="flex flex-col gap-1.5">
        <h1 className="text-2xl font-semibold tracking-tight">{copy.title}</h1>
        <p className="text-sm text-muted-foreground">{copy.subtitle}</p>
      </div>

      {formError ? (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {formError}
        </p>
      ) : null}

      {mode === "sign-up" ? (
        <div className="flex flex-col gap-2">
          <Label htmlFor="name">Họ tên</Label>
          <Input
            id="name"
            name="name"
            autoComplete="name"
            placeholder="Nguyễn Văn A"
            aria-invalid={Boolean(fieldErrors.name)}
            aria-describedby={fieldErrors.name ? "name-error" : undefined}
            disabled={isPending}
            required
          />
          {fieldErrors.name ? (
            <p id="name-error" className="text-xs text-destructive">
              {fieldErrors.name}
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="flex flex-col gap-2">
        <Label htmlFor="email">Tên đăng nhập</Label>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="email"
          placeholder="ban@congty.com"
          aria-invalid={Boolean(fieldErrors.email)}
          aria-describedby={fieldErrors.email ? "email-error" : undefined}
          disabled={isPending}
          required
        />
        {fieldErrors.email ? (
          <p id="email-error" className="text-xs text-destructive">
            {fieldErrors.email}
          </p>
        ) : null}
      </div>

      <div className="flex flex-col gap-2">
        <Label htmlFor="password">Mật khẩu</Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete={mode === "sign-up" ? "new-password" : "current-password"}
          placeholder={mode === "sign-up" ? "Ít nhất 8 ký tự" : "Mật khẩu của bạn"}
          aria-invalid={Boolean(fieldErrors.password)}
          aria-describedby={fieldErrors.password ? "password-error" : undefined}
          disabled={isPending}
          required
        />
        {fieldErrors.password ? (
          <p id="password-error" className="text-xs text-destructive">
            {fieldErrors.password}
          </p>
        ) : null}
      </div>

      <Button type="submit" disabled={isPending} className="w-full">
        {isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
        {copy.submit}
      </Button>

      <p className="text-center text-sm text-muted-foreground">
        {copy.switchPrompt}{" "}
        <Link
          href={
            next === "/projects"
              ? copy.switchHref
              : `${copy.switchHref}?next=${encodeURIComponent(next)}`
          }
          className="font-medium text-foreground hover:underline"
        >
          {copy.switchLabel}
        </Link>
      </p>
    </form>
  );
}
