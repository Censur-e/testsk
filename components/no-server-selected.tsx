"use client"

import { ServerOff, FileCode, ArrowRight } from "lucide-react"

type Props = {
  onOpenServers: () => void
  onOpenIntegration: () => void
}

export function NoServerSelected({ onOpenServers, onOpenIntegration }: Props) {
  return (
    <div className="glass rounded-2xl px-6 py-16 flex flex-col items-center text-center gap-4">
      <div className="h-14 w-14 rounded-2xl glass-subtle flex items-center justify-center">
        <ServerOff className="h-6 w-6 text-muted-foreground" />
      </div>
      <div>
        <h2 className="text-lg font-medium">Aucun serveur selectionne</h2>
        <p className="text-sm text-muted-foreground mt-1 max-w-md mx-auto leading-relaxed">
          Cette vue agit sur un serveur precis. Des qu&apos;un serveur Roblox lance le script, il
          apparait dans le selecteur en haut a droite et devient automatiquement le serveur actif.
        </p>
      </div>
      <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
        <button
          onClick={onOpenServers}
          className="flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium bg-gradient-to-r from-primary to-accent text-white hover:opacity-90 transition-opacity"
        >
          Voir les serveurs
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={onOpenIntegration}
          className="flex items-center gap-2 rounded-xl px-4 py-2 text-sm glass-subtle hover:bg-white/[0.06] transition-colors"
        >
          <FileCode className="h-3.5 w-3.5" />
          Installer le script Roblox
        </button>
      </div>
    </div>
  )
}
