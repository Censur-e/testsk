"use client"

import useSWR, { mutate as globalMutate } from "swr"
import type {
  Player,
  Trigger,
  ConsoleMessage,
  WorldState,
  BanRecord,
  EconomyEntry,
  ServerStats,
  CommandKind,
  Command,
  CustomCommand,
  CustomCommandCategory,
  ServerInfo,
} from "./types"

const fetcher = async (url: string) => {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  return res.json()
}

// Les donnees "par serveur" sont toujours demandees avec ?serverId=<JobId>.
// - serverId undefined : portee globale (tous les serveurs)
// - serverId null      : aucun serveur selectionne -> pas de requete
// - serverId string    : donnees du serveur selectionne
function scopedKey(path: string, serverId: string | null | undefined) {
  if (serverId === undefined) return path
  if (!serverId) return null
  const sep = path.includes("?") ? "&" : "?"
  return `${path}${sep}serverId=${encodeURIComponent(serverId)}`
}

// Revalide toutes les cles SWR qui commencent par `prefix` (toutes portees confondues).
function revalidate(prefix: string) {
  globalMutate((key) => typeof key === "string" && key.startsWith(prefix), undefined, {
    revalidate: true,
  })
}

// ============ HOOKS SWR ============
export function usePlayers(serverId?: string | null) {
  const { data, error, isLoading } = useSWR<{ players: Player[] }>(
    scopedKey("/api/players", serverId),
    fetcher,
    { refreshInterval: 3000 },
  )
  return { players: data?.players ?? [], isLoading, error }
}

export function useTriggers() {
  const { data, error, isLoading } = useSWR<{ triggers: Trigger[] }>("/api/triggers", fetcher, {
    refreshInterval: 8000,
  })
  return { triggers: data?.triggers ?? [], isLoading, error }
}

export function useLogs(limit = 100, serverId?: string | null) {
  const { data, error, isLoading } = useSWR<{ logs: ConsoleMessage[] }>(
    scopedKey(`/api/logs?limit=${limit}`, serverId),
    fetcher,
    { refreshInterval: 3000 },
  )
  return { logs: data?.logs ?? [], isLoading, error }
}

export function useWorld(serverId: string | null) {
  const { data, error, isLoading } = useSWR<{ world: WorldState }>(
    scopedKey("/api/world", serverId),
    fetcher,
    { refreshInterval: 5000 },
  )
  return { world: data?.world, isLoading, error }
}

export function useBans() {
  const { data, error, isLoading } = useSWR<{ bans: BanRecord[] }>("/api/bans", fetcher, {
    refreshInterval: 10_000,
  })
  return { bans: data?.bans ?? [], isLoading, error }
}

export function useEconomy(serverId: string | null) {
  const { data, error, isLoading } = useSWR<{ economy: EconomyEntry[] }>(
    scopedKey("/api/economy", serverId),
    fetcher,
    { refreshInterval: 8000 },
  )
  return { economy: data?.economy ?? [], isLoading, error }
}

export function useStats(serverId?: string | null) {
  const { data, error, isLoading } = useSWR<{
    serverId: string | null
    server: ServerStats | null
    servers: { online: number; total: number; players: number; capacity: number }
    counts: { players: number; activeTriggers: number; bans: number; commandsLastHour: number }
    avgPing: number
    online: boolean
  }>(scopedKey("/api/stats", serverId), fetcher, { refreshInterval: 5000 })
  return { stats: data, isLoading, error }
}

export function useServers() {
  const { data, error, isLoading, mutate } = useSWR<{ servers: ServerInfo[]; online: number }>(
    "/api/servers",
    fetcher,
    { refreshInterval: 5000 },
  )
  return { servers: data?.servers ?? [], online: data?.online ?? 0, isLoading, error, mutate }
}

export function useCommands(serverId?: string | null) {
  const { data, error, isLoading } = useSWR<{ commands: Command[] }>(
    scopedKey("/api/commands", serverId),
    fetcher,
    { refreshInterval: 4000 },
  )
  return { commands: data?.commands ?? [], isLoading, error }
}

// ============ MUTATIONS ============
export async function sendCommand(
  kind: CommandKind,
  opts: {
    targetId?: string
    serverId?: string
    payload?: Record<string, unknown>
    issuedBy?: string
  } = {},
) {
  const res = await fetch("/api/commands", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind, ...opts }),
  })
  if (!res.ok) {
    const detail = await res.json().catch(() => null)
    throw new Error(detail?.error ?? "Echec de l'envoi de la commande")
  }
  revalidate("/api/commands")
  return res.json() as Promise<{ ok: boolean; command: Command }>
}

export async function removeServer(serverId: string) {
  const res = await fetch(`/api/servers?id=${encodeURIComponent(serverId)}`, {
    method: "DELETE",
  })
  if (!res.ok) throw new Error("Echec de suppression du serveur")
  revalidate("/api/servers")
  revalidate("/api/stats")
  revalidate("/api/players")
  return res.json()
}

export async function executeLua(serverId: string, code: string, issuedBy?: string) {
  const res = await fetch("/api/execute", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ serverId, code, issuedBy }),
  })
  if (!res.ok) {
    const detail = await res.json().catch(() => null)
    throw new Error(detail?.error ?? "Echec de l'execution")
  }
  revalidate("/api/logs")
  return res.json()
}

export async function createTrigger(data: {
  name: string
  condition: string
  action: string
  enabled?: boolean
  icon?: string
}) {
  const res = await fetch("/api/triggers", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  })
  if (!res.ok) throw new Error("Echec de creation")
  revalidate("/api/triggers")
  return res.json()
}

export async function patchTrigger(id: string, patch: Partial<Trigger>) {
  const res = await fetch(`/api/triggers/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  })
  if (!res.ok) throw new Error("Echec de mise a jour")
  revalidate("/api/triggers")
  return res.json()
}

export async function removeTrigger(id: string) {
  const res = await fetch(`/api/triggers/${id}`, { method: "DELETE" })
  if (!res.ok) throw new Error("Echec de suppression")
  revalidate("/api/triggers")
  return res.json()
}

export async function patchWorld(serverId: string, patch: Partial<WorldState>) {
  const res = await fetch(`/api/world?serverId=${encodeURIComponent(serverId)}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  })
  if (!res.ok) {
    const detail = await res.json().catch(() => null)
    throw new Error(detail?.error ?? "Echec de mise a jour du monde")
  }
  revalidate("/api/world")
  revalidate("/api/commands")
  return res.json()
}

export async function adjustMoney(
  serverId: string,
  userId: string,
  username: string,
  delta: number,
  reason?: string,
) {
  const res = await fetch("/api/economy", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ serverId, userId, username, delta, reason }),
  })
  if (!res.ok) {
    const detail = await res.json().catch(() => null)
    throw new Error(detail?.error ?? "Echec de transfert")
  }
  revalidate("/api/economy")
  revalidate("/api/commands")
  return res.json()
}

// ============ CUSTOM COMMANDS ============
export function useCustomCommands(category?: CustomCommandCategory) {
  const url = category ? `/api/custom-commands?category=${category}` : "/api/custom-commands"
  const { data, error, isLoading, mutate } = useSWR<{ commands: CustomCommand[] }>(
    url,
    fetcher,
    { refreshInterval: 10_000 },
  )
  return { commands: data?.commands ?? [], isLoading, error, mutate }
}

export async function createCustomCommand(
  data: Omit<CustomCommand, "id" | "createdAt" | "updatedAt" | "orderIndex">,
) {
  const res = await fetch("/api/custom-commands", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(data),
  })
  if (!res.ok) throw new Error("Echec creation")
  revalidate("/api/custom-commands")
  return res.json() as Promise<{ ok: boolean; command: CustomCommand }>
}

export async function updateCustomCommand(id: string, patch: Partial<CustomCommand>) {
  const res = await fetch(`/api/custom-commands/${id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  })
  if (!res.ok) throw new Error("Echec mise a jour")
  revalidate("/api/custom-commands")
  return res.json()
}

export async function deleteCustomCommand(id: string) {
  const res = await fetch(`/api/custom-commands/${id}`, { method: "DELETE" })
  if (!res.ok) throw new Error("Echec suppression")
  revalidate("/api/custom-commands")
  return res.json()
}

export async function reorderCustomCommands(
  category: CustomCommandCategory,
  orderedIds: string[],
) {
  const res = await fetch("/api/custom-commands/reorder", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ category, orderedIds }),
  })
  if (!res.ok) throw new Error("Echec reorder")
  revalidate("/api/custom-commands")
  return res.json()
}

/** Execute une commande perso en envoyant le code Lua + inputs dans la payload */
export async function runCustomCommand(
  cmd: CustomCommand,
  inputs: Record<string, string>,
  targetId?: string,
  serverId?: string,
) {
  return sendCommand("custom", {
    targetId,
    serverId,
    payload: {
      commandId: cmd.id,
      commandName: cmd.name,
      luaCode: cmd.luaCode,
      inputs,
    },
    issuedBy: "Panel",
  })
}

export async function banPlayer(
  userId: string,
  username: string,
  reason?: string,
  durationMs?: number,
) {
  const res = await fetch("/api/bans", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ userId, username, reason, durationMs }),
  })
  if (!res.ok) throw new Error("Echec du ban")
  revalidate("/api/bans")
  return res.json()
}
