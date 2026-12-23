import { NextResponse } from "next/server"
import { getPlayers, listServers, listBans, listCommands, listTriggers } from "@/lib/store"

// GET /api/stats?serverId=<JobId>
// Les compteurs (joueurs, commandes, ping, uptime) sont scopes au serveur
// demande. Les infos globales (serveurs en ligne, bans, triggers) restent
// disponibles pour le tableau de bord et la barre laterale.
export async function GET(req: Request) {
  const serverId = new URL(req.url).searchParams.get("serverId") || null

  const [allPlayers, servers, triggers, bans, commands] = await Promise.all([
    getPlayers(),
    listServers(),
    listTriggers(),
    listBans(),
    listCommands(200, serverId ?? undefined),
  ])

  const onlineServers = servers.filter((s) => s.online)
  const selected = serverId ? (servers.find((s) => s.serverId === serverId) ?? null) : null
  const target = selected ?? onlineServers[0] ?? servers[0] ?? null

  const players = serverId ? allPlayers.filter((p) => p.serverId === serverId) : allPlayers
  const activeTriggers = triggers.filter((t) => t.enabled).length
  const avgPing =
    players.length > 0 ? Math.round(players.reduce((a, p) => a + p.ping, 0) / players.length) : 0

  return NextResponse.json({
    serverId: target?.serverId ?? null,
    server: target
      ? {
          serverId: target.serverId,
          jobId: target.serverId,
          placeId: target.placeId,
          uptime: target.uptime,
          playerCount: target.playerCount,
          maxPlayers: target.maxPlayers,
          avgPing: target.avgPing,
          cpuUsage: target.cpuUsage,
          memoryMB: target.memoryMB,
          lastHeartbeat: target.lastHeartbeat,
        }
      : null,
    servers: {
      online: onlineServers.length,
      total: servers.length,
      players: allPlayers.length,
      capacity: onlineServers.reduce((acc, s) => acc + s.maxPlayers, 0),
    },
    counts: {
      players: players.length,
      activeTriggers,
      bans: bans.length,
      commandsLastHour: commands.filter((c) => c.createdAt > Date.now() - 3600_000).length,
    },
    avgPing,
    online: target ? target.online : onlineServers.length > 0,
  })
}
