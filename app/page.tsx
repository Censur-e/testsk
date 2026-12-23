"use client"

import { useState } from "react"
import { AnimatedBackground } from "@/components/animated-background"
import { SkydriveSidebar, type ViewKey } from "@/components/skydrive-sidebar"
import { SkydriveHeader } from "@/components/skydrive-header"
import { DashboardView } from "@/components/views/dashboard-view"
import { PlayersView } from "@/components/views/players-view"
import { WorldControlView } from "@/components/views/world-control-view"
import { EconomyView } from "@/components/views/economy-view"
import { ExecutorView } from "@/components/views/executor-view"
import { TriggersView } from "@/components/views/triggers-view"
import { IntegrationView } from "@/components/views/integration-view"
import { SettingsView } from "@/components/views/settings-view"
import { ServersView } from "@/components/views/servers-view"
import { MobileNav } from "@/components/mobile-nav"
import { NoServerSelected } from "@/components/no-server-selected"
import { ActiveServerProvider, useActiveServer } from "@/lib/active-server"

// Vues qui pilotent un serveur precis : elles ont besoin d'un serveur actif.
const SERVER_SCOPED_VIEWS: ViewKey[] = ["dashboard", "players", "world", "economy", "executor"]

function Panel() {
  const [view, setView] = useState<ViewKey>("dashboard")
  const { activeServerId } = useActiveServer()
  const needsServer = SERVER_SCOPED_VIEWS.includes(view)

  return (
    <main className="relative min-h-screen text-foreground overflow-hidden">
      <AnimatedBackground />

      <div className="relative z-10 flex min-h-screen">
        <SkydriveSidebar active={view} onChange={setView} />

        <div className="flex-1 flex flex-col min-w-0 p-4 lg:pl-4 gap-4">
          <SkydriveHeader />
          <MobileNav active={view} onChange={setView} />

          <div className="flex-1 min-h-0 pb-4">
            {needsServer && !activeServerId ? (
              <NoServerSelected
                onOpenServers={() => setView("servers")}
                onOpenIntegration={() => setView("integration")}
              />
            ) : (
              <>
                {view === "dashboard" && <DashboardView />}
                {view === "servers" && <ServersView />}
                {view === "players" && <PlayersView />}
                {view === "world" && <WorldControlView key={activeServerId ?? "none"} />}
                {view === "economy" && <EconomyView key={activeServerId ?? "none"} />}
                {view === "executor" && <ExecutorView key={activeServerId ?? "none"} />}
                {view === "triggers" && <TriggersView />}
                {view === "integration" && <IntegrationView />}
                {view === "settings" && <SettingsView />}
              </>
            )}
          </div>
        </div>
      </div>
    </main>
  )
}

export default function Page() {
  return (
    <ActiveServerProvider>
      <Panel />
    </ActiveServerProvider>
  )
}
