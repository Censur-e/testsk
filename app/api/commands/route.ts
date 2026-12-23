import { NextResponse } from "next/server"
import { verifyPanelRequest, verifyRobloxRequest } from "@/lib/auth"
import {
  enqueueCommand,
  getPendingCommands,
  listCommands,
  getPlayer,
  listServers,
  appendLog,
} from "@/lib/store"
import type { CommandKind } from "@/lib/types"

export async function GET(req: Request) {
  const url = new URL(req.url)
  const pendingOnly = url.searchParams.get("pending") === "1"

  if (pendingOnly) {
    const auth = await verifyRobloxRequest(req)
    if (auth) return auth
    return NextResponse.json({ commands: await getPendingCommands() })
  }

  const auth = verifyPanelRequest(req)
  if (auth) return auth
  const serverId = url.searchParams.get("serverId") || undefined
  return NextResponse.json({ commands: await listCommands(50, serverId) })
}

export async function POST(req: Request) {
  const auth = verifyPanelRequest(req)
  if (auth) return auth

  let body: {
    kind?: CommandKind
    targetId?: string
    serverId?: string
    payload?: Record<string, unknown>
    issuedBy?: string
  }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 })
  }

  if (!body.kind) {
    return NextResponse.json({ error: "Missing 'kind'" }, { status: 400 })
  }

  // Une commande qui vise un joueur est automatiquement routee vers SON serveur,
  // sinon chaque serveur la recevrait et echouerait a trouver le joueur.
  let serverId = body.serverId
  if (!serverId && body.targetId && body.targetId !== "*") {
    const player = await getPlayer(body.targetId)
    if (!player) {
      return NextResponse.json({ error: "Joueur introuvable ou hors ligne" }, { status: 404 })
    }
    if (!player.serverId) {
      return NextResponse.json({ error: "Serveur du joueur inconnu" }, { status: 409 })
    }
    serverId = player.serverId
  }

  if (serverId) {
    const cmd = await enqueueCommand(body.kind, {
      targetId: body.targetId,
      serverId,
      payload: body.payload,
      issuedBy: body.issuedBy,
    })
    return NextResponse.json({ ok: true, command: cmd })
  }

  // Commande globale : une ligne par serveur en ligne (sinon le premier a
  // repondre l'acquitte et les autres ne la recoivent jamais).
  const onlineServers = (await listServers()).filter((s) => s.online)
  if (onlineServers.length === 0) {
    const cmd = await enqueueCommand(body.kind, {
      targetId: body.targetId,
      payload: body.payload,
      issuedBy: body.issuedBy,
    })
    return NextResponse.json({ ok: true, command: cmd })
  }

  const commands = []
  for (const s of onlineServers) {
    commands.push(
      await enqueueCommand(body.kind, {
        targetId: body.targetId,
        serverId: s.serverId,
        payload: body.payload,
        issuedBy: body.issuedBy,
        quiet: true,
      }),
    )
  }
  await appendLog({
    type: "info",
    text: `[CMD] ${body.kind} envoye a ${commands.length} serveur(s)`,
  })
  return NextResponse.json({ ok: true, command: commands[0], commands })
}
