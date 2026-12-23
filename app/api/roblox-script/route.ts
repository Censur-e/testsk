import { readFileSync } from "node:fs"
import { join } from "node:path"
import { NextResponse } from "next/server"
import { ensureServerKey, rotateServerKey, type ServerKeySource } from "@/lib/auth"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

// GET  /api/roblox-script?apiBase=https://mon-panel.vercel.app&format=lua
//   Renvoie le script Luau avec API_BASE + la cle serveur active.
// POST /api/roblox-script  { apiBase? }
//   Regenere la cle serveur persistee et renvoie le script correspondant.

type ServerKeyInfo = { key: string; source: ServerKeySource }

function normalizeBase(raw: string | null | undefined): string | null {
  const value = raw?.trim()
  if (!value) return null
  try {
    const url = new URL(value)
    if (url.protocol !== "http:" && url.protocol !== "https:") return null
    return url.origin
  } catch {
    return null
  }
}

function renderScript(apiBase: string, key: string): string | null {
  try {
    const filePath = join(process.cwd(), "roblox", "SkydrivePanelServer.server.lua")
    const content = readFileSync(filePath, "utf8")
    return content
      .replace(/local API_BASE = "[^"]*"/, `local API_BASE = ${JSON.stringify(apiBase)}`)
      .replace(/local SERVER_KEY = "[^"]*"/, `local SERVER_KEY = ${JSON.stringify(key)}`)
  } catch {
    return null
  }
}

function resolveApiBase(req: Request, override?: string | null): string {
  const url = new URL(req.url)
  return (
    normalizeBase(override) ??
    normalizeBase(url.searchParams.get("apiBase")) ??
    normalizeBase(process.env.SKYDRIVE_PUBLIC_URL) ??
    url.origin
  )
}

async function jsonPayload(req: Request, apiBase: string, keyInfo: ServerKeyInfo) {
  const script = renderScript(apiBase, keyInfo.key)
  if (!script) return NextResponse.json({ error: "Script introuvable" }, { status: 500 })
  return NextResponse.json({
    ok: true,
    script,
    apiBase,
    key: keyInfo.key,
    keySource: keyInfo.source,
    deploymentEnv: process.env.VERCEL_ENV ?? "development",
    productionUrl: process.env.VERCEL_PROJECT_PRODUCTION_URL ?? null,
  })
}

export async function GET(req: Request) {
  const url = new URL(req.url)
  const apiBase = resolveApiBase(req)

  try {
    const keyInfo = await ensureServerKey()
    if (url.searchParams.get("format") === "lua") {
      const script = renderScript(apiBase, keyInfo.key)
      if (!script) return NextResponse.json({ error: "Script introuvable" }, { status: 500 })
      return new NextResponse(script, {
        headers: {
          "Content-Type": "text/x-lua; charset=utf-8",
          "Content-Disposition": 'attachment; filename="SkydrivePanelServer.server.lua"',
        },
      })
    }
    return jsonPayload(req, apiBase, keyInfo)
  } catch (err) {
    console.error("[v0] roblox-script: cle serveur indisponible", err)
    return NextResponse.json(
      { error: "Server key unavailable", hint: "La base de donnees n'a pas repondu." },
      { status: 503 },
    )
  }
}

export async function POST(req: Request) {
  let apiBaseOverride: string | null = null
  try {
    const body = (await req.json()) as { apiBase?: string }
    apiBaseOverride = normalizeBase(body?.apiBase)
  } catch {
    // Corps vide ou invalide : on retombe sur l'URL de la requete.
  }
  const apiBase = resolveApiBase(req, apiBaseOverride)

  // Si la cle vient de SKYDRIVE_SERVER_KEY, la rotation en base n'aurait
  // aucun effet : on le signale plutot que de renvoyer une cle inutilisable.
  if (process.env.SKYDRIVE_SERVER_KEY) {
    return NextResponse.json(
      {
        error: "Server key is set by SKYDRIVE_SERVER_KEY",
        hint: "Change the environment variable to rotate this key.",
      },
      { status: 409 },
    )
  }

  try {
    const key = await rotateServerKey()
    return jsonPayload(req, apiBase, { key, source: "database" })
  } catch (err) {
    console.error("[v0] roblox-script: rotation de la cle impossible", err)
    return NextResponse.json({ error: "Server key unavailable" }, { status: 503 })
  }
}
