import { NextResponse } from "next/server"
import { getPlayers, listServers, listBans, listCommands, listTriggers } from "@/lib/store"

export async function GET() {
  const [players, servers, triggers, bans, commands] = await Promise.all([
    getPlayers(),
    listServers(),
    listTriggers(),
    listBans(),
    listCommands(50),
  ])

  const onlineServers = servers.filter((s) => s.online)
  const primary = onlineServers[0] ?? servers[0] ?? null

  const activeTriggers = triggers.filter((t) => t.enabled).length
  const avgPing =
    players.length > 0 ? Math.round(players.reduce((a, p) => a + p.ping, 0) / players.length) : 0

  return NextResponse.json({
    server: primary
      ? {
          serverId: primary.serverId,
          jobId: primary.serverId,
          placeId: primary.placeId,
          uptime: primary.uptime,
          playerCount: primary.playerCount,
          maxPlayers: primary.maxPlayers,
          avgPing: primary.avgPing,
          cpuUsage: primary.cpuUsage,
          memoryMB: primary.memoryMB,
          lastHeartbeat: primary.lastHeartbeat,
        }
      : null,
    servers: {
      online: onlineServers.length,
      total: servers.length,
      players: players.length,
      capacity: onlineServers.reduce((acc, s) => acc + s.maxPlayers, 0),
    },
    counts: {
      players: players.length,
      activeTriggers,
      bans: bans.length,
      commandsLastHour: commands.filter((c) => c.createdAt > Date.now() - 3600_000).length,
    },
    avgPing,
    online: onlineServers.length > 0,
  })
}
