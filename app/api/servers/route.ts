import { NextResponse } from "next/server"
import { verifyPanelRequest } from "@/lib/auth"
import { listServers, deleteServer } from "@/lib/store"

// GET /api/servers - tous les serveurs connus, avec statut en ligne / hors ligne
export async function GET() {
  const servers = await listServers()
  return NextResponse.json({
    servers,
    online: servers.filter((s) => s.online).length,
  })
}

// DELETE /api/servers?id=<JobId> - retire un serveur (et ses joueurs) de la liste
export async function DELETE(req: Request) {
  const auth = verifyPanelRequest(req)
  if (auth) return auth

  const id = new URL(req.url).searchParams.get("id")
  if (!id) return NextResponse.json({ error: "Missing 'id'" }, { status: 400 })

  const ok = await deleteServer(id)
  if (!ok) return NextResponse.json({ error: "Delete failed" }, { status: 500 })
  return NextResponse.json({ ok: true })
}
