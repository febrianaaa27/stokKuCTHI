import { NextResponse } from "next/server"

import { buildAppServiceUrl } from "@/lib/app-service"

export async function POST(request: Request) {
  let body: { username?: string; password?: string; portal?: string }
  try {
    body = await request.json()
  } catch {
    return NextResponse.json(
      { error: "Payload permintaan tidak valid." },
      { status: 400 }
    )
  }

  const targetPath =
    body?.portal === "sales" ? "api/auth/sales-login" : "api/auth/login"

  try {
    const upstream = await fetch(buildAppServiceUrl(targetPath), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: body?.username ?? "",
        password: body?.password ?? "",
      }),
      cache: "no-store",
    })

    const data = await upstream.json().catch(() => ({}))
    return NextResponse.json(data, { status: upstream.status })
  } catch {
    return NextResponse.json(
      { error: "Layanan backend StokKu (app) tidak dapat dijangkau." },
      { status: 502 }
    )
  }
}
