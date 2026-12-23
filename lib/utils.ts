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
