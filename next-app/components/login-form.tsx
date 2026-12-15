"use client"

import * as React from "react"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field"
import { Input } from "@/components/ui/input"

const BASE_PATH = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/+$/, "")

export function LoginForm({
  className,
  ...props
}: React.ComponentProps<"div">) {
  const [portal, setPortal] = React.useState<"sales" | "admin">("sales")
  const [username, setUsername] = React.useState("")
  const [password, setPassword] = React.useState("")
  const [error, setError] = React.useState<string | null>(null)
  const [successMsg, setSuccessMsg] = React.useState<string | null>(null)
  const [pending, setPending] = React.useState(false)

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault()
    setError(null)
    setSuccessMsg(null)

    if (!username.trim() || !password) {
      setError("Username dan password/PIN wajib diisi.")
      return
    }

    setPending(true)
    try {
      const res = await fetch(`${BASE_PATH}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: username.trim(), password, portal }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data?.error || "Login gagal. Periksa kredensial Anda.")
        return
      }
      setSuccessMsg(
        `Berhasil masuk sebagai ${data?.user?.nama || username.trim()}.`
      )
      setPassword("")
    } catch {
      setError("Tidak dapat terhubung ke server.")
    } finally {
      setPending(false)
    }
  }

  return (
    <div className={cn("flex flex-col gap-6", className)} {...props}>
      <Card>
        <CardHeader>
          <CardTitle>
            {portal === "admin" ? "Masuk ke Akun Admin" : "Masuk ke Akun Sales"}
          </CardTitle>
          <CardDescription>
            {portal === "admin"
              ? "Masukkan username dan password Admin untuk mengelola stok dan tim"
              : "Masukkan username dan PIN Sales yang sudah didaftarkan oleh Admin"}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} noValidate>
            <FieldGroup>
              <Field data-invalid={error ? "true" : undefined}>
                <FieldLabel htmlFor="username">Username / Email</FieldLabel>
                <Input
                  id="username"
                  type="text"
                  placeholder={
                    portal === "admin" ? "admin@stokku.co.id" : "rina.sales"
                  }
                  autoComplete="username"
                  value={username}
                  onChange={(e) => {
                    setUsername(e.target.value)
                    if (error) setError(null)
                  }}
                  aria-invalid={error ? "true" : undefined}
                  required
                />
              </Field>
              <Field data-invalid={error ? "true" : undefined}>
                <div className="flex items-center">
                  <FieldLabel htmlFor="password">
                    {portal === "admin" ? "Password" : "PIN Sales"}
                  </FieldLabel>
                  <a
                    href={portal === "admin" ? "/admin" : "/"}
                    className="ml-auto inline-block text-sm underline-offset-4 hover:underline"
                  >
                    {portal === "admin" ? "Lupa password?" : "Lupa PIN?"}
                  </a>
                </div>
                <Input
                  id="password"
                  type="password"
                  inputMode={portal === "sales" ? "numeric" : "text"}
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => {
                    const nextVal =
                      portal === "sales"
                        ? e.target.value.replace(/\D/g, "")
                        : e.target.value
                    setPassword(nextVal)
                    if (error) setError(null)
                  }}
                  aria-invalid={error ? "true" : undefined}
                  required
                />
              </Field>
              {error ? <FieldError>{error}</FieldError> : null}
              {successMsg ? (
                <FieldDescription>{successMsg}</FieldDescription>
              ) : null}
              <Field>
                <Button type="submit" disabled={pending}>
                  {pending
                    ? "Memproses..."
                    : portal === "admin"
                      ? "Masuk sebagai Admin"
                      : "Masuk sebagai Sales"}
                </Button>
                <Button
                  variant="outline"
                  type="button"
                  onClick={() => {
                    setPortal((prev) => (prev === "sales" ? "admin" : "sales"))
                    setError(null)
                    setSuccessMsg(null)
                    setPassword("")
                  }}
                >
                  {portal === "admin"
                    ? "Beralih ke Portal Sales"
                    : "Beralih ke Portal Admin"}
                </Button>
                <FieldDescription className="text-center">
                  Akun dikelola oleh Administrator StokKu
                </FieldDescription>
              </Field>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
    </div>
  )
}
