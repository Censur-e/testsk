"use client"

import { useMemo, useState } from "react"
import type { Player, ServerInfo } from "@/lib/types"
import { useServers, usePlayers, sendCommand, removeServer } from "@/lib/api"
import { useActiveServer } from "@/lib/active-server"
import { cn, describeServer } from "@/lib/utils"
import { PromptDialog, type PromptField } from "@/components/prompt-dialog"
import { PlayerSlideOver } from "@/components/player-slide-over"
import {
  Search,
  Server,
  ServerOff,
  Users,
  Wifi,
  Cpu,
  MemoryStick,
  Clock,
  Megaphone,
  UserX,
  RotateCw,
  PowerOff,
  Trash2,
  ChevronRight,
  Copy,
  Check,
  Loader2,
  Activity,
  MapPin,
} from "lucide-react"

type ServerAction = "announce" | "kick-all" | "shutdown" | "restart"

function fmtUptime(sec: number) {
  if (!sec || sec < 0) return "-"
  const d = Math.floor(sec / 86400)
  const h = Math.floor((sec % 86400) / 3600)
  const m = Math.floor((sec % 3600) / 60)
  if (d > 0) return `${d}j ${h}h`
  if (h > 0) return `${h}h ${m}m`
  return `${m}m`
}

function fmtAgo(ts: number) {
  const s = Math.max(0, Math.floor((Date.now() - ts) / 1000))
  if (s < 60) return `il y a ${s}s`
  if (s < 3600) return `il y a ${Math.floor(s / 60)}m`
  if (s < 86400) return `il y a ${Math.floor(s / 3600)}h`
  return `il y a ${Math.floor(s / 86400)}j`
}

function pingTone(ping: number) {
  if (ping < 60) return "text-emerald-400"
  if (ping < 150) return "text-yellow-400"
  return "text-red-400"
}

const actionConfig: Record<
  ServerAction,
  { title: string; description: string; confirmLabel: string; tone: "default" | "danger" | "warning"; fields: PromptField[] }
> = {
  announce: {
    title: "Annonce sur ce serveur",
    description: "Le message s'affiche pour les joueurs de ce serveur uniquement.",
    confirmLabel: "Envoyer",
    tone: "default",
    fields: [
      { key: "message", label: "Message", type: "textarea", placeholder: "Ex : Evenement dans 5 minutes", required: true },
      { key: "durationSec", label: "Duree (secondes)", type: "number", defaultValue: 8, min: 1, max: 60 },
    ],
  },
  "kick-all": {
    title: "Expulser tous les joueurs",
    description: "Les joueurs de ce serveur sont deconnectes. Les admins peuvent etre conserves.",
    confirmLabel: "Expulser",
    tone: "warning",
    fields: [
      { key: "reason", label: "Raison", type: "textarea", placeholder: "Ex : Redemarrage technique", required: true },
      {
        key: "keepAdmins",
        label: "Conserver les admins",
        type: "select",
        defaultValue: "true",
        options: [
          { value: "true", label: "Oui (recommande)" },
          { value: "false", label: "Non - tout le monde" },
        ],
      },
    ],
  },
  shutdown: {
    title: "Arreter ce serveur",
    description: "Ferme le serveur proprement. Les joueurs seront expulses.",
    confirmLabel: "Arreter",
    tone: "danger",
    fields: [
      { key: "reason", label: "Raison", type: "textarea", placeholder: "Ex : Maintenance", required: true },
      { key: "countdownSec", label: "Compte a rebours (secondes)", type: "number", defaultValue: 10, min: 0, max: 300 },
    ],
  },
  restart: {
    title: "Redemarrer ce serveur",
    description: "Relance le serveur apres un compte a rebours.",
    confirmLabel: "Redemarrer",
    tone: "warning",
    fields: [
      { key: "reason", label: "Raison", type: "text", placeholder: "Ex : Patch 1.2", required: true },
      { key: "countdownSec", label: "Compte a rebours (secondes)", type: "number", defaultValue: 30, min: 5, max: 600 },
    ],
  },
}

export function ServersView() {
  const { servers, isLoading } = useServers()
  const { players } = usePlayers()
  // Le serveur actif est partage avec tout le panel (selecteur du header).
  const { activeServerId: activeId, activeServer, setActiveServerId } = useActiveServer()

  const [query, setQuery] = useState("")
  const [selectedPlayer, setSelectedPlayer] = useState<Player | null>(null)
  const [copied, setCopied] = useState(false)
  const [pending, setPending] = useState<{ type: ServerAction; serverId: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const activePlayers = useMemo(
    () => players.filter((p) => p.serverId === activeId),
    [players, activeId],
  )

  const trimmed = query.trim()
  const searchResults = useMemo(() => {
    if (!trimmed) return []
    const q = trimmed.toLowerCase()
    return players
      .filter((p) => p.username.toLowerCase().includes(q) || p.id === trimmed)
      .slice(0, 8)
  }, [players, trimmed])

  const totals = useMemo(() => {
    const onlineServers = servers.filter((s) => s.online)
    return {
      online: onlineServers.length,
      total: servers.length,
      players: players.length,
      capacity: onlineServers.reduce((acc, s) => acc + s.maxPlayers, 0),
      avgPing:
        players.length > 0
          ? Math.round(players.reduce((acc, p) => acc + p.ping, 0) / players.length)
          : 0,
    }
  }, [servers, players])

  const copyJobId = async () => {
    if (!activeServer) return
    try {
      await navigator.clipboard.writeText(activeServer.serverId)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      setCopied(false)
    }
  }

  const runAction = async (type: ServerAction, serverId: string, values: Record<string, string>) => {
    if (type === "announce") {
      await sendCommand("announce", {
        serverId,
        payload: { message: values.message, durationSec: Number(values.durationSec || 8) },
        issuedBy: "Panel",
      })
    } else if (type === "kick-all") {
      await sendCommand("kick_all", {
        serverId,
        payload: { reason: values.reason, keepAdmins: values.keepAdmins === "true" },
        issuedBy: "Panel",
      })
    } else if (type === "shutdown") {
      await sendCommand("server_shutdown", {
        serverId,
        payload: { reason: values.reason, countdownSec: Number(values.countdownSec || 10) },
        issuedBy: "Panel",
      })
    } else {
      await sendCommand("server_restart", {
        serverId,
        payload: { reason: values.reason, countdownSec: Number(values.countdownSec || 30) },
        issuedBy: "Panel",
      })
    }
  }

  const handleDelete = async (serverId: string) => {
    setBusy(serverId)
    try {
      await removeServer(serverId)
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      <div className="space-y-6">
        {/* En-tete + recherche joueur */}
        <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">Serveurs</h1>
            <p className="text-sm text-muted-foreground mt-1">
              {totals.online} serveur{totals.online > 1 ? "s" : ""} en ligne
              {totals.total > totals.online ? ` · ${totals.total - totals.online} hors ligne` : ""} ·{" "}
              {totals.players} joueur{totals.players > 1 ? "s" : ""} connecte{totals.players > 1 ? "s" : ""}
            </p>
          </div>

          <div className="relative w-full xl:w-[420px]">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Rechercher un joueur et trouver son serveur..."
              aria-label="Rechercher un joueur"
              className="w-full glass-subtle rounded-xl pl-10 pr-3 py-2.5 text-sm focus:outline-none focus:border-primary/50"
            />

            {trimmed.length > 0 && (
              <div className="absolute z-30 mt-2 w-full rounded-xl overflow-hidden border border-white/10 bg-popover/95 backdrop-blur-xl shadow-[0_20px_60px_-20px_rgba(0,0,0,0.8)]">
                {searchResults.length === 0 ? (
                  <div className="px-4 py-6 text-center">
                    <div className="text-sm text-foreground/80">Aucun joueur trouve</div>
                    <div className="text-xs text-muted-foreground mt-1">
                      {players.length === 0
                        ? "Aucun joueur connecte pour le moment."
                        : "Verifie le pseudo ou l'ID Roblox. Les joueurs hors ligne n'apparaissent pas."}
                    </div>
                  </div>
                ) : (
                  <ul className="divide-y divide-white/5 max-h-80 overflow-y-auto custom-scrollbar">
                    {searchResults.map((p) => {
                      const srv = servers.find((s) => s.serverId === p.serverId)
                      return (
                        <li key={p.id}>
                          <button
                            onClick={() => {
                              if (p.serverId) setActiveServerId(p.serverId)
                              setSelectedPlayer(p)
                              setQuery("")
                            }}
                            className="w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-white/[0.04] transition-colors"
                          >
                            <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-primary/30 to-accent/30 border border-white/10 flex items-center justify-center text-[11px] font-bold shrink-0">
                              {p.username.slice(0, 2).toUpperCase()}
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="text-sm font-medium truncate">{p.username}</div>
                              <div className="text-[11px] text-muted-foreground flex items-center gap-1.5">
                                <MapPin className="h-3 w-3" />
                                {p.serverId ? (
                                  <span className="font-mono">{describeServer(p.serverId, srv?.placeId).label}</span>
                                ) : (
                                  "Serveur inconnu"
                                )}
                                {srv && !srv.online && <span className="text-orange-400">· hors ligne</span>}
                              </div>
                            </div>
                            <span className={cn("text-xs font-mono tabular-nums", pingTone(p.ping))}>
                              {p.ping}ms
                            </span>
                            <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Bandeau de synthese */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <SummaryTile label="Serveurs actifs" value={`${totals.online}/${totals.total}`} icon={Server} tone="online" />
          <SummaryTile label="Joueurs" value={String(totals.players)} icon={Users} />
          <SummaryTile label="Capacite" value={String(totals.capacity)} icon={Activity} />
          <SummaryTile label="Ping moyen" value={`${totals.avgPing}ms`} icon={Wifi} />
        </div>

        {/* Master / detail */}
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)] gap-4 items-start">
          {/* Liste des serveurs */}
          <div className="glass rounded-2xl overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/5 bg-white/[0.02]">
              <span className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">
                Tous les serveurs
              </span>
              <span className="text-[10px] font-mono text-muted-foreground">{servers.length}</span>
            </div>

            {isLoading && servers.length === 0 ? (
              <div className="py-14 flex items-center justify-center gap-2 text-muted-foreground text-sm">
                <Loader2 className="h-4 w-4 animate-spin text-primary" />
                Chargement...
              </div>
            ) : servers.length === 0 ? (
              <div className="py-14 px-6 text-center">
                <div className="h-12 w-12 mx-auto rounded-2xl glass-subtle flex items-center justify-center">
                  <ServerOff className="h-5 w-5 text-muted-foreground" />
                </div>
                <div className="text-sm font-medium text-foreground/80 mt-3">Aucun serveur enregistre</div>
                <div className="text-xs text-muted-foreground mt-1 leading-relaxed">
                  Des qu&apos;un serveur Roblox lance le script, il apparait ici avec son identifiant.
                </div>
              </div>
            ) : (
              <ul className="divide-y divide-white/5 max-h-[620px] overflow-y-auto custom-scrollbar">
                {servers.map((s) => (
                  <li key={s.serverId}>
                    <button
                      onClick={() => setActiveServerId(s.serverId)}
                      className={cn(
                        "w-full px-4 py-3.5 text-left transition-colors relative",
                        activeId === s.serverId ? "bg-primary/[0.08]" : "hover:bg-white/[0.03]",
                      )}
                    >
                      {activeId === s.serverId && (
                        <span className="absolute left-0 top-1/2 -translate-y-1/2 h-8 w-[2px] rounded-r-full bg-gradient-to-b from-primary to-accent" />
                      )}
                      <div className="flex items-center gap-3">
                        <span
                          className={cn(
                            "h-2 w-2 rounded-full shrink-0",
                            s.online ? "bg-emerald-400 pulse-dot" : "bg-slate-500",
                          )}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-mono text-foreground/90 truncate">
                              {describeServer(s.serverId, s.placeId).label}
                            </span>
                            {!s.online && (
                              <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded border border-white/10 text-muted-foreground">
                                hors ligne
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-muted-foreground mt-0.5 flex items-center gap-2">
                            <span className="tabular-nums">
                              {s.playerCount}/{s.maxPlayers} joueurs
                            </span>
                            <span className={cn("font-mono tabular-nums", s.online ? pingTone(s.avgPing) : "")}>
                              {s.avgPing}ms
                            </span>
                          </div>
                        </div>
                        <div className="w-16 shrink-0">
                          <div className="h-1 rounded-full bg-white/5 overflow-hidden">
                            <div
                              className={cn(
                                "h-full rounded-full",
                                s.online
                                  ? "bg-gradient-to-r from-primary to-accent"
                                  : "bg-slate-600",
                              )}
                              style={{
                                width: `${Math.min(100, (s.playerCount / Math.max(1, s.maxPlayers)) * 100)}%`,
                              }}
                            />
                          </div>
                        </div>
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Detail du serveur selectionne */}
          {activeServer ? (
            <div className="space-y-4">
              <div className="glass rounded-2xl p-5">
                <div className="flex items-start justify-between gap-4 flex-wrap">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Server className="h-4 w-4 text-primary" />
                      <span className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">
                        Serveur actif du panel
                      </span>
                    </div>
                    <div className="flex items-center gap-2 mt-2">
                      <span
                        className="text-lg font-mono font-medium truncate"
                        title={activeServer.serverId}
                      >
                        {describeServer(activeServer.serverId, activeServer.placeId).label}
                      </span>
                      <button
                        onClick={copyJobId}
                        aria-label="Copier l'identifiant du serveur"
                        className="h-7 w-7 rounded-lg glass-subtle flex items-center justify-center hover:bg-white/[0.08] transition-colors shrink-0"
                      >
                        {copied ? (
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                      </button>
                    </div>
                    <div className="text-[11px] text-muted-foreground mt-1">
                      Place {activeServer.placeId || "-"} · demarre {fmtAgo(activeServer.firstSeen)}
                    </div>
                  </div>

                  <div
                    className={cn(
                      "flex items-center gap-1.5 text-[11px] font-medium px-2.5 py-1 rounded-lg border",
                      activeServer.online
                        ? "text-emerald-400 border-emerald-500/30 bg-emerald-500/10"
                        : "text-muted-foreground border-white/10 bg-white/5",
                    )}
                  >
                    <span
                      className={cn(
                        "h-1.5 w-1.5 rounded-full",
                        activeServer.online ? "bg-emerald-400 pulse-dot" : "bg-slate-500",
                      )}
                    />
                    {activeServer.online ? "En ligne" : `Hors ligne · ${fmtAgo(activeServer.lastHeartbeat)}`}
                  </div>
                </div>

                {/* Occupation */}
                <div className="mt-5">
                  <div className="flex items-center justify-between text-xs mb-1.5">
                    <span className="text-muted-foreground">Occupation</span>
                    <span className="font-mono tabular-nums">
                      {activeServer.playerCount}/{activeServer.maxPlayers}
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/5 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-primary to-accent transition-all duration-500"
                      style={{
                        width: `${Math.min(100, (activeServer.playerCount / Math.max(1, activeServer.maxPlayers)) * 100)}%`,
                      }}
                    />
                  </div>
                </div>

                {/* Metriques */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-5">
                  <Metric icon={Clock} label="Uptime" value={fmtUptime(activeServer.uptime)} />
                  <Metric
                    icon={Wifi}
                    label="Ping"
                    value={`${activeServer.avgPing}ms`}
                    valueClass={pingTone(activeServer.avgPing)}
                  />
                  <Metric icon={MemoryStick} label="Memoire" value={`${Math.round(activeServer.memoryMB)} MB`} />
                  <Metric icon={Cpu} label="CPU" value={`${Math.round(activeServer.cpuUsage)}%`} />
                </div>

                {/* Actions */}
                <div className="flex flex-wrap gap-2 mt-5 pt-4 border-t border-white/5">
                  <ActionButton
                    icon={Megaphone}
                    label="Annonce"
                    disabled={!activeServer.online}
                    onClick={() => setPending({ type: "announce", serverId: activeServer.serverId })}
                  />
                  <ActionButton
                    icon={UserX}
                    label="Expulser tous"
                    disabled={!activeServer.online}
                    onClick={() => setPending({ type: "kick-all", serverId: activeServer.serverId })}
                  />
                  <ActionButton
                    icon={RotateCw}
                    label="Redemarrer"
                    tone="warning"
                    disabled={!activeServer.online}
                    onClick={() => setPending({ type: "restart", serverId: activeServer.serverId })}
                  />
                  <ActionButton
                    icon={PowerOff}
                    label="Arreter"
                    tone="danger"
                    disabled={!activeServer.online}
                    onClick={() => setPending({ type: "shutdown", serverId: activeServer.serverId })}
                  />
                  {!activeServer.online && (
                    <ActionButton
                      icon={busy === activeServer.serverId ? Loader2 : Trash2}
                      label="Retirer de la liste"
                      tone="danger"
                      spinning={busy === activeServer.serverId}
                      onClick={() => handleDelete(activeServer.serverId)}
                    />
                  )}
                </div>
              </div>

              {/* Joueurs du serveur */}
              <div className="glass rounded-2xl overflow-hidden">
                <div className="flex items-center justify-between px-5 py-3 border-b border-white/5 bg-white/[0.02]">
                  <span className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">
                    Joueurs sur ce serveur
                  </span>
                  <span className="text-[10px] font-mono text-muted-foreground">{activePlayers.length}</span>
                </div>

                {activePlayers.length === 0 ? (
                  <div className="py-10 text-center text-xs text-muted-foreground">
                    Aucun joueur sur ce serveur.
                  </div>
                ) : (
                  <ul className="divide-y divide-white/5 max-h-[360px] overflow-y-auto custom-scrollbar">
                    {activePlayers.map((p) => (
                      <li key={p.id}>
                        <button
                          onClick={() => setSelectedPlayer(p)}
                          className="w-full flex items-center gap-3 px-5 py-3 hover:bg-white/[0.03] transition-colors text-left group"
                        >
                          <div className="h-9 w-9 rounded-xl bg-gradient-to-br from-white/10 to-white/5 border border-white/10 flex items-center justify-center text-[11px] font-bold shrink-0">
                            {p.username.slice(0, 2).toUpperCase()}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-medium truncate">{p.username}</div>
                            <div className="text-[11px] text-muted-foreground truncate">
                              {p.team || "Sans equipe"} · {p.playtime}
                            </div>
                          </div>
                          <span className={cn("text-xs font-mono tabular-nums", pingTone(p.ping))}>
                            {p.ping}ms
                          </span>
                          <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:translate-x-0.5 transition-transform" />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          ) : (
            <div className="glass rounded-2xl py-20 flex flex-col items-center justify-center gap-3 text-muted-foreground">
              <div className="h-12 w-12 rounded-2xl glass-subtle flex items-center justify-center">
                <Server className="h-5 w-5" />
              </div>
              <div className="text-sm">Selectionne un serveur pour voir ses joueurs et agir dessus</div>
            </div>
          )}
        </div>
      </div>

      {/* Dialogues d'action */}
      {pending && (
        <PromptDialog
          open
          title={actionConfig[pending.type].title}
          description={`${actionConfig[pending.type].description} (${describeServer(pending.serverId).label})`}
          fields={actionConfig[pending.type].fields}
          confirmLabel={actionConfig[pending.type].confirmLabel}
          tone={actionConfig[pending.type].tone}
          onClose={() => setPending(null)}
          onSubmit={async (values) => {
            await runAction(pending.type, pending.serverId, values)
          }}
        />
      )}

      <PlayerSlideOver
        player={selectedPlayer}
        allPlayers={activePlayers.filter((p) => p.id !== selectedPlayer?.id)}
        onClose={() => setSelectedPlayer(null)}
      />
    </>
  )
}

function SummaryTile({
  label,
  value,
  icon: Icon,
  tone,
}: {
  label: string
  value: string
  icon: React.ElementType
  tone?: "online"
}) {
  return (
    <div className="glass rounded-xl px-4 py-3 flex items-center gap-3">
      <div
        className={cn(
          "h-9 w-9 rounded-lg flex items-center justify-center border border-white/10",
          tone === "online" ? "bg-emerald-500/10 text-emerald-400" : "bg-white/5 text-primary",
        )}
      >
        <Icon className="h-4 w-4" />
      </div>
      <div className="min-w-0">
        <div className="text-[10px] uppercase tracking-wider text-muted-foreground font-medium">{label}</div>
        <div className="text-base font-semibold tabular-nums leading-tight">{value}</div>
      </div>
    </div>
  )
}

function Metric({
  icon: Icon,
  label,
  value,
  valueClass,
}: {
  icon: React.ElementType
  label: string
  value: string
  valueClass?: string
}) {
  return (
    <div className="glass-subtle rounded-xl px-3 py-2.5">
      <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-muted-foreground font-medium">
        <Icon className="h-3 w-3" />
        {label}
      </div>
      <div className={cn("text-sm font-medium tabular-nums mt-1", valueClass)}>{value}</div>
    </div>
  )
}

function ActionButton({
  icon: Icon,
  label,
  onClick,
  disabled,
  tone,
  spinning,
}: {
  icon: React.ElementType
  label: string
  onClick: () => void
  disabled?: boolean
  tone?: "danger" | "warning"
  spinning?: boolean
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled || spinning}
      className={cn(
        "flex items-center gap-2 rounded-xl px-3 py-2 text-sm border transition-all",
        "disabled:opacity-40 disabled:cursor-not-allowed",
        tone === "danger"
          ? "border-red-500/25 bg-red-500/10 text-red-300 hover:bg-red-500/15"
          : tone === "warning"
            ? "border-yellow-500/25 bg-yellow-500/10 text-yellow-300 hover:bg-yellow-500/15"
            : "border-white/10 bg-white/[0.04] text-foreground/85 hover:bg-white/[0.08]",
      )}
    >
      <Icon className={cn("h-3.5 w-3.5", spinning && "animate-spin")} />
      {label}
    </button>
  )
}
