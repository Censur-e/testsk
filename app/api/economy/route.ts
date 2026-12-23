import { NextResponse } from "next/server"
import { adjustBalance, enqueueCommand, listEconomy, upsertEconomyBulk } from "@/lib/store"
import type { EconomyEntry } from "@/lib/types"

// GET /api/economy?serverId=<JobId>
export async function GET(req: Request) {
  const serverId = new URL(req.url).searchParams.get("serverId") || undefined
  return NextResponse.json({ economy: await listEconomy(serverId) })
}

// POST /api/economy
// - { serverId, bulk: [...] } : sync envoyee par un serveur Roblox
// - { serverId, userId, username, delta, reason } : ajustement depuis le panel
export async function POST(req: Request) {
  let body: {
    serverId?: string
    bulk?: EconomyEntry[]
    userId?: string
    username?: string
    delta?: number
    reason?: string
  }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  }

  const serverId = body.serverId?.trim()
  if (!serverId) {
    return NextResponse.json({ error: "Missing 'serverId'" }, { status: 400 })
  }

  if (Array.isArray(body.bulk)) {
    await upsertEconomyBulk(serverId, body.bulk)
    return NextResponse.json({ ok: true, count: body.bulk.length })
  }

  if (body.userId && body.username && typeof body.delta === "number") {
    const entry = await adjustBalance(serverId, body.userId, body.username, body.delta, body.reason)
    await enqueueCommand("set_money", {
      serverId,
      targetId: body.userId,
      payload: { delta: body.delta, reason: body.reason },
    })
    return NextResponse.json({ ok: true, entry })
  }

  return NextResponse.json({ error: "Invalid payload" }, { status: 400 })
}
