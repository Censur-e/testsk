import { NextResponse } from "next/server"
import { getPlayers } from "@/lib/store"

// GET /api/players?serverId=<JobId>
// Sans serverId : joueurs de tous les serveurs.
export async function GET(req: Request) {
  const serverId = new URL(req.url).searchParams.get("serverId") || undefined
  return NextResponse.json({ players: await getPlayers(serverId) })
}
