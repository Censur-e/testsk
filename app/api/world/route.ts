import { NextResponse } from "next/server"
import { enqueueCommand, getWorld, updateWorld } from "@/lib/store"
import type { WorldState } from "@/lib/types"

export async function GET(req: Request) {
  const serverId = new URL(req.url).searchParams.get("serverId") || undefined
  return NextResponse.json({ world: await getWorld(serverId), serverId: serverId ?? null })
}

// PATCH /api/world?serverId=<JobId>
// Modifie le monde du serveur selectionne et lui envoie la commande set_world.
export async function PATCH(req: Request) {
  const serverId = new URL(req.url).searchParams.get("serverId")
  if (!serverId) {
    return NextResponse.json({ error: "Missing 'serverId'" }, { status: 400 })
  }

  let body: Partial<WorldState>
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  }

  const updated = await updateWorld(serverId, body)
  await enqueueCommand("set_world", { serverId, payload: body as Record<string, unknown> })
  return NextResponse.json({ ok: true, world: updated })
}
