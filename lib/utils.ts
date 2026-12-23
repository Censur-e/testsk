import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

// JobId Roblox lisible : debut + fin pour distinguer deux serveurs proches
export function shortJobId(id?: string | null) {
  if (!id) return "------"
  return id.length > 12 ? `${id.slice(0, 8)}…${id.slice(-4)}` : id
}

const STUDIO_PREFIX = "studio-"

export type ServerIdentity = {
  kind: "studio" | "live"
  label: string // nom complet : "Studio local" / "Serveur #a1b2c3d4…9f0e"
  tag: string // forme courte utilisee apres le mot "serveur" : "Studio local" / "#a1b2c3d4…9f0e"
  placeId: string | null
}

// Le script Roblox envoie game.JobId comme identifiant. En Studio, Roblox le
// laisse vide : le panel enregistre alors "studio-<PlaceId>" (les scripts plus
// anciens envoyaient "unknown"). Les deux cas s'affichent comme un Studio local.
export function describeServer(serverId?: string | null, placeId?: string | null): ServerIdentity {
  const id = (serverId ?? "").trim()
  const cleanPlace = placeId && placeId !== "unknown" ? placeId : null
  const studioPlace = id.startsWith(STUDIO_PREFIX) ? id.slice(STUDIO_PREFIX.length) : ""
  if (studioPlace || id === "" || id === "unknown") {
    return { kind: "studio", label: "Studio local", tag: "Studio local", placeId: studioPlace || cleanPlace }
  }
  return {
    kind: "live",
    label: `Serveur #${shortJobId(id)}`,
    tag: `#${shortJobId(id)}`,
    placeId: cleanPlace,
  }
}
