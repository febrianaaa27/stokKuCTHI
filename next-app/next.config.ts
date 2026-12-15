import path from "node:path"
import { fileURLToPath } from "node:url"
import type { NextConfig } from "next"

const serviceDir = path.dirname(fileURLToPath(import.meta.url))
const rawBasePath = process.env.NEXT_PUBLIC_BASE_PATH?.trim() || ""
const basePath =
  rawBasePath && rawBasePath !== "/"
    ? `/${rawBasePath.replace(/^\/+|\/+$/g, "")}`
    : undefined

const nextConfig: NextConfig = {
  turbopack: {
    root: serviceDir,
  },
  ...(basePath ? { basePath } : {}),
}

export default nextConfig
