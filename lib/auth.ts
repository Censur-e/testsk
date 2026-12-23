import { timingSafeEqual } from "node:crypto"
import { NextResponse } from "next/server"
import { supabaseAdmin } from "@/lib/supabase/admin"

// Cle partagee entre le script Roblox et le panel.
// Priorite a la variable d'environnement SKYDRIVE_SERVER_KEY ; sinon la cle
// est generee par le panel et persistee dans app_settings (ligne
// "roblox_server_key"), ce qui evite qu'une cle differente soit injectee a
// chaque visite de l'onglet Integration Roblox.
const SETTING_KEY = "roblox_server_key"

// Sans cache, la cle etait relue dans Supabase a chaque requete du script
// Roblox (toutes les 3 s par serveur). Garde en memoire par instance.
const KEY_CACHE_MS = 60_000
let cachedKey: { key: string; expiresAt: number } | null = null

export type ServerKeySource = "env" | "database"

function generateServerKey(): string {
  const bytes = new Uint8Array(24)
  crypto.getRandomValues(bytes)
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")
  return `sk_live_${hex}`
}

async function readStoredKey(): Promise<string | null> {
  const sb = supabaseAdmin()
  const { data, error } = await sb
    .from("app_settings")
    .select("value")
    .eq("key", SETTING_KEY)
    .maybeSingle()
  if (error) throw new Error(`app_settings: ${error.message}`)
  const value = data?.value as { key?: unknown } | null
  return typeof value?.key === "string" && value.key.length > 0 ? value.key : null
}

async function writeStoredKey(key: string): Promise<void> {
  const sb = supabaseAdmin()
  const { error } = await sb
    .from("app_settings")
    .upsert(
      { key: SETTING_KEY, value: { key }, updated_at: new Date().toISOString() },
      { onConflict: "key" },
    )
  if (error) throw new Error(`app_settings: ${error.message}`)
  cachedKey = { key, expiresAt: Date.now() + KEY_CACHE_MS }
}

/** Cle active : variable d'environnement si definie, sinon cle persistee. */
export async function getServerKey(): Promise<{ key: string; source: ServerKeySource } | null> {
  const envKey = process.env.SKYDRIVE_SERVER_KEY
  if (envKey) return { key: envKey, source: "env" }
  if (cachedKey && cachedKey.expiresAt > Date.now()) {
    return { key: cachedKey.key, source: "database" }
  }
  const stored = await readStoredKey()
  if (!stored) {
    cachedKey = null
    return null
  }
  cachedKey = { key: stored, expiresAt: Date.now() + KEY_CACHE_MS }
  return { key: stored, source: "database" }
}

/** Cle active, creee et persistee si aucune n'existe encore. */
export async function ensureServerKey(): Promise<{ key: string; source: ServerKeySource }> {
  const existing = await getServerKey()
  if (existing) return existing

  // ignoreDuplicates : si deux requetes arrivent en meme temps, la premiere
  // cle enregistree gagne et les deux reponses renvoient cette meme cle.
  const candidate = generateServerKey()
  const sb = supabaseAdmin()
  const { error } = await sb.from("app_settings").upsert(
    { key: SETTING_KEY, value: { key: candidate }, updated_at: new Date().toISOString() },
    { onConflict: "key", ignoreDuplicates: true },
  )
  if (error) throw new Error(`app_settings: ${error.message}`)

  const stored = await readStoredKey()
  const key = stored ?? candidate
  cachedKey = { key, expiresAt: Date.now() + KEY_CACHE_MS }
  return { key, source: "database" }
}

/** Remplace la cle persistee. Sans effet si SKYDRIVE_SERVER_KEY est definie. */
export async function rotateServerKey(): Promise<string> {
  const key = generateServerKey()
  await writeStoredKey(key)
  return key
}

function keysMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

export async function verifyRobloxRequest(req: Request): Promise<NextResponse | null> {
  let current: { key: string } | null
  try {
    current = await getServerKey()
  } catch {
    return NextResponse.json({ error: "Server key unavailable" }, { status: 503 })
  }
  if (!current) {
    return NextResponse.json(
      {
        error: "Server key not configured",
        hint: "Open the panel's Roblox integration tab once to generate the server key, then copy the script.",
      },
      { status: 503 },
    )
  }

  const provided = req.headers.get("x-skydrive-key")
  if (!provided || !keysMatch(provided, current.key)) {
    return NextResponse.json(
      {
        error: "Unauthorized",
        hint: "x-skydrive-key does not match the panel's server key. Copy the script again from the Roblox integration tab.",
      },
      { status: 401 },
    )
  }
  return null
}

// Le panel web (meme origine) n'est pas protege ici par defaut.
// En prod : ajouter une session NextAuth, Supabase Auth, ou cookie signe.
export function verifyPanelRequest(_req: Request): NextResponse | null {
  return null
}
