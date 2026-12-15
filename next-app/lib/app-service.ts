export function getAppServiceUrl(): string {
  const boundUrl = process.env.APP_URL?.trim()
  if (boundUrl) return boundUrl

  if (process.env.NODE_ENV !== "production") {
    return "http://127.0.0.1:5173"
  }

  throw new Error(
    "Missing APP_URL runtime binding to service 'app'. Ensure vercel.json declares bindings on 'next-app'."
  )
}

export function buildAppServiceUrl(pathname: string): URL {
  const base = getAppServiceUrl()
  const normalizedBase = base.endsWith("/") ? base : `${base}/`
  const normalizedPath = pathname.replace(/^\/+/, "")
  return new URL(normalizedPath, normalizedBase)
}
