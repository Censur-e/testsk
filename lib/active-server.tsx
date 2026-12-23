"use client"

import { createContext, useCallback, useContext, useMemo, useState } from "react"
import { useServers } from "./api"
import type { ServerInfo } from "./types"

// Serveur actif partage par tout le panel : le header permet d'en choisir un
// et chaque vue (dashboard, joueurs, monde, economie, executeur) est scopee
// sur celui-ci.
type ActiveServerContextValue = {
  servers: ServerInfo[]
  onlineServers: number
  isLoading: boolean
  activeServerId: string | null
  activeServer: ServerInfo | null
  setActiveServerId: (id: string) => void
}

const ActiveServerContext = createContext<ActiveServerContextValue | null>(null)

export function ActiveServerProvider({ children }: { children: React.ReactNode }) {
  const { servers, online, isLoading } = useServers()
  const [selectedId, setSelectedId] = useState<string | null>(null)

  // Le serveur choisi reste actif tant qu'il existe ; sinon on retombe sur le
  // premier serveur en ligne, puis sur le premier serveur connu.
  const activeServerId = useMemo(() => {
    if (selectedId && servers.some((s) => s.serverId === selectedId)) return selectedId
    return servers.find((s) => s.online)?.serverId ?? servers[0]?.serverId ?? null
  }, [selectedId, servers])

  const activeServer = useMemo(
    () => servers.find((s) => s.serverId === activeServerId) ?? null,
    [servers, activeServerId],
  )

  const setActiveServerId = useCallback((id: string) => setSelectedId(id), [])

  const value = useMemo(
    () => ({
      servers,
      onlineServers: online,
      isLoading,
      activeServerId,
      activeServer,
      setActiveServerId,
    }),
    [servers, online, isLoading, activeServerId, activeServer, setActiveServerId],
  )

  return <ActiveServerContext.Provider value={value}>{children}</ActiveServerContext.Provider>
}

export function useActiveServer() {
  const ctx = useContext(ActiveServerContext)
  if (!ctx) throw new Error("useActiveServer doit etre utilise dans <ActiveServerProvider>")
  return ctx
}
