import { NextResponse } from "next/server"
import { verifyRobloxRequest } from "@/lib/auth"
import { upsertPlayers, upsertServer, getPendingCommands, appendLog, getWorld } from "@/lib/store"
import type { Player, ServerStats } from "@/lib/types"

// POST /api/heartbeat
// Appele par chaque serveur Roblox toutes les ~3 secondes.
// Chaque serveur est identifie par son JobId et ne voit que ses commandes.
export async function POST(req: Request) {
  const auth = await verifyRobloxRequest(req)
  if (auth) return auth

  let body: {
    serverId?: string
    jobId?: string
    placeId?: string
    uptime?: number
    maxPlayers?: number
    cpuUsage?: number
    memoryMB?: number
    players?: Player[]
    logs?: { type: "info" | "success" | "error" | "warning" | "chat"; text: string }[]
  }

  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  }

  // En Studio, game.JobId est vide : on derive un identifiant stable depuis le
  // PlaceId au lieu d'enregistrer tout le monde sous "unknown".
  const placeId = body.placeId && body.placeId !== "unknown" ? body.placeId : ""
  const jobId = (body.jobId || body.serverId || "").trim() || (placeId ? `studio-${placeId}` : "studio")
  const players = Array.isArray(body.players) ? body.players : []

  // Les joueurs sont rattaches a CE serveur uniquement
  await upsertPlayers(players, jobId)

  if (Array.isArray(body.logs)) {
    for (const l of body.logs.slice(-50)) {
      if (l?.text && l?.type) await appendLog({ type: l.type, text: l.text }, jobId)
    }
  }

  const pingValues = players.map((p) => Math.max(0, p.ping || 0))
  const avgPing =
    pingValues.length > 0
      ? Math.round(pingValues.reduce((acc, ping) => acc + ping, 0) / pingValues.length)
      : 0

  const stats: ServerStats = {
    serverId: jobId,
    jobId,
    placeId: placeId || "unknown",
    uptime: body.uptime ?? 0,
    playerCount: players.length,
    maxPlayers: body.maxPlayers ?? 30,
    avgPing,
    cpuUsage: body.cpuUsage ?? 0,
    memoryMB: body.memoryMB ?? 0,
    lastHeartbeat: Date.now(),
  }
  await upsertServer(stats)

  // Ce serveur ne recoit que ses commandes + les diffusions
  const pending = await getPendingCommands(jobId)
  // Etat du monde propre a ce serveur (applique par le script au demarrage)
  const world = await getWorld(jobId)

  return NextResponse.json({
    ok: true,
    receivedAt: Date.now(),
    serverId: jobId,
    commands: pending,
    world,
  })
}
