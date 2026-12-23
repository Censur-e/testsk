// Store central Skydrive Panel - PERSISTENT via Supabase
//
// Plusieurs serveurs Roblox (un par JobId) tournent en parallele. Les donnees
// "par serveur" sont identifiees par serverId (= JobId) :
//   - world_state (gravite, jour/nuit, acces...) : une ligne par serveur
//   - economy + economy_transactions : un solde par (serveur, joueur)
//   - live_players (snapshot remplace a chaque heartbeat)
//   - logs (console / chat du serveur)
//   - command_queue (file de commandes panel -> jeu, ciblee par serverId)
//   - servers (une ligne par serveur, rafraichie a chaque heartbeat)
//
// Restent globaux au panel :
//   - triggers (regles Si/Alors)
//   - bans (compte joueur, valables sur tous les serveurs)
//   - custom_commands (commandes personnalisees)
//
// Toutes les fonctions exportees sont async (IO reseau).
import { supabaseAdmin } from "./supabase/admin"
import type {
  Player,
  Trigger,
  TriggerIcon,
  ConsoleMessage,
  Command,
  CommandKind,
  WorldState,
  BanRecord,
  EconomyEntry,
  ServerStats,
  CustomCommand,
  CustomCommandInput,
  CustomCommandCategory,
  ServerInfo,
} from "./types"

const LOG_MAX = 500
const COMMAND_KEEP = 300
let lastCommandTrimAt = 0

function nowISOTime() {
  return new Date().toTimeString().slice(0, 8)
}

// ---------- helpers de mapping (snake_case <-> camelCase) ----------

function rowToPlayer(r: Record<string, unknown>): Player {
  return {
    id: String(r.id),
    username: String(r.username),
    avatar: String(r.avatar ?? ""),
    health: Number(r.health ?? 100),
    armor: Number(r.armor ?? 0),
    ping: Math.max(0, Number(r.ping ?? 0)),
    role: (r.role as Player["role"]) ?? "Joueur",
    position: {
      x: Number(r.position_x ?? 0),
      y: Number(r.position_y ?? 0),
      z: Number(r.position_z ?? 0),
    },
    money: Number(r.money ?? 0),
    kills: Number(r.kills ?? 0),
    deaths: Number(r.deaths ?? 0),
    playtime: String(r.playtime ?? "0m"),
    team: String(r.team ?? ""),
    items: Array.isArray(r.items) ? (r.items as string[]) : [],
    lastSeen: r.last_seen ? new Date(r.last_seen as string).getTime() : Date.now(),
    serverId: r.server_id ? String(r.server_id) : undefined,
  }
}

function playerToRow(p: Player) {
  return {
    id: p.id,
    username: p.username,
    avatar: p.avatar ?? "",
    health: p.health,
    armor: p.armor,
    ping: p.ping,
    role: p.role,
    position_x: p.position?.x ?? 0,
    position_y: p.position?.y ?? 0,
    position_z: p.position?.z ?? 0,
    money: p.money ?? 0,
    kills: p.kills ?? 0,
    deaths: p.deaths ?? 0,
    playtime: p.playtime ?? "0m",
    team: p.team ?? "",
    items: p.items ?? [],
    last_seen: new Date().toISOString(),
    server_id: p.serverId ?? null,
  }
}

function rowToTrigger(r: Record<string, unknown>): Trigger {
  return {
    id: String(r.id),
    name: String(r.name),
    condition: String(r.condition),
    action: String(r.action),
    enabled: Boolean(r.enabled),
    triggered: Number(r.triggered ?? 0),
    icon: (r.icon as TriggerIcon) ?? "zap",
    createdAt: r.created_at ? new Date(r.created_at as string).getTime() : Date.now(),
  }
}

function rowToLog(r: Record<string, unknown>): ConsoleMessage {
  const d = r.created_at ? new Date(r.created_at as string) : new Date()
  return {
    id: String(r.id),
    type: (r.type as ConsoleMessage["type"]) ?? "info",
    text: String(r.text),
    time: d.toTimeString().slice(0, 8),
    createdAt: d.getTime(),
  }
}

function rowToCommand(r: Record<string, unknown>): Command {
  return {
    id: String(r.id),
    kind: r.kind as CommandKind,
    targetId: (r.target_id as string) ?? undefined,
    serverId: (r.server_id as string) ?? undefined,
    payload: (r.payload as Record<string, unknown>) ?? undefined,
    createdAt: r.created_at ? new Date(r.created_at as string).getTime() : Date.now(),
    status: (r.status as Command["status"]) ?? "pending",
    ackedAt: r.acked_at ? new Date(r.acked_at as string).getTime() : undefined,
    error: (r.error as string) ?? undefined,
    issuedBy: (r.issued_by as string) ?? undefined,
  }
}

const DEFAULT_WORLD: WorldState = {
  gravity: 196.2,
  jumpHeight: 7.2,
  walkSpeed: 16,
  timeOfDay: 14,
  autoCycle: true,
  weather: "clear",
  pvpEnabled: true,
  friendlyFire: false,
  serverLocked: false,
  mapClosed: false,
  maintenanceMode: false,
  fallDamage: true,
  slowMotion: 1,
  maxPlayers: 30,
}

// Ligne modele : les nouveaux serveurs heritent de ces reglages.
const WORLD_TEMPLATE_ID = "__default__"

function rowToWorld(r: Record<string, unknown>): WorldState {
  return {
    gravity: Number(r.gravity ?? 196.2),
    jumpHeight: Number(r.jump_height ?? 7.2),
    walkSpeed: Number(r.walk_speed ?? 16),
    timeOfDay: Number(r.time_of_day ?? 14),
    autoCycle: Boolean(r.auto_cycle ?? true),
    weather: (r.weather as WorldState["weather"]) ?? "clear",
    pvpEnabled: Boolean(r.pvp_enabled ?? true),
    friendlyFire: Boolean(r.friendly_fire ?? false),
    serverLocked: Boolean(r.server_locked ?? false),
    mapClosed: Boolean(r.map_closed ?? false),
    maintenanceMode: Boolean(r.maintenance_mode ?? false),
    fallDamage: Boolean(r.fall_damage ?? true),
    slowMotion: Number(r.slow_motion ?? 1),
    maxPlayers: Number(r.max_players ?? 30),
  }
}

function worldToRow(w: WorldState, serverId: string) {
  return {
    server_id: serverId,
    gravity: w.gravity,
    jump_height: w.jumpHeight,
    walk_speed: w.walkSpeed,
    time_of_day: w.timeOfDay,
    auto_cycle: w.autoCycle,
    weather: w.weather,
    pvp_enabled: w.pvpEnabled,
    friendly_fire: w.friendlyFire,
    server_locked: w.serverLocked,
    map_closed: w.mapClosed,
    maintenance_mode: w.maintenanceMode,
    fall_damage: w.fallDamage,
    slow_motion: w.slowMotion,
    max_players: w.maxPlayers,
    updated_at: new Date().toISOString(),
  }
}

function rowToBan(r: Record<string, unknown>): BanRecord {
  return {
    userId: String(r.user_id),
    username: String(r.username),
    reason: String(r.reason ?? ""),
    bannedBy: String(r.banned_by ?? "Admin"),
    bannedAt: r.banned_at ? new Date(r.banned_at as string).getTime() : Date.now(),
    expiresAt: r.expires_at ? new Date(r.expires_at as string).getTime() : undefined,
  }
}

function rowToEconomy(r: Record<string, unknown>): EconomyEntry {
  return {
    userId: String(r.user_id),
    username: String(r.username),
    serverId: r.server_id ? String(r.server_id) : undefined,
    balance: Number(r.balance ?? 0),
    totalEarned: Number(r.total_earned ?? 0),
    totalSpent: Number(r.total_spent ?? 0),
    updatedAt: r.updated_at ? new Date(r.updated_at as string).getTime() : Date.now(),
  }
}

// ============ PLAYERS ============

// Un serveur deja constate vide n'a pas besoin d'un DELETE a chaque heartbeat :
// on retente la purge au plus toutes les 30 s (les orphelins de l'ancienne
// version mono-serveur sont nettoyes une seule fois dans upsertServer).
const EMPTY_PLAYERS_RETRY_MS = 30_000
const emptyPlayersClearedAt = new Map<string, number>()

export async function upsertPlayers(players: Player[], serverId?: string) {
  const sb = supabaseAdmin()

  if (players.length === 0) {
    if (!serverId) {
      await sb.from("live_players").delete().neq("id", "__none__")
      return
    }
    const last = emptyPlayersClearedAt.get(serverId) ?? 0
    if (Date.now() - last < EMPTY_PLAYERS_RETRY_MS) return
    await sb.from("live_players").delete().eq("server_id", serverId)
    emptyPlayersClearedAt.set(serverId, Date.now())
    return
  }

  if (serverId) emptyPlayersClearedAt.delete(serverId)

  const rows = players.map((p) => playerToRow({ ...p, serverId: serverId ?? p.serverId }))
  const ids = players.map((p) => p.id)
  await sb.from("live_players").upsert(rows, { onConflict: "id" })

  // Retire les joueurs absents du dernier heartbeat, uniquement pour ce serveur
  const del = sb
    .from("live_players")
    .delete()
    .not("id", "in", `(${ids.map((i) => `"${i}"`).join(",")})`)
  await (serverId ? del.eq("server_id", serverId) : del)
}

/** Joueurs en ligne. Sans serverId : tous les serveurs. */
export async function getPlayers(serverId?: string): Promise<Player[]> {
  const sb = supabaseAdmin()
  let q = sb.from("live_players").select("*")
  if (serverId) q = q.eq("server_id", serverId)
  const { data, error } = await q
  if (error || !data) return []
  return data.map(rowToPlayer)
}

export async function getPlayer(id: string): Promise<Player | undefined> {
  const sb = supabaseAdmin()
  const { data } = await sb.from("live_players").select("*").eq("id", id).maybeSingle()
  return data ? rowToPlayer(data) : undefined
}

// ============ TRIGGERS ============

export async function listTriggers(): Promise<Trigger[]> {
  const sb = supabaseAdmin()
  const { data } = await sb.from("triggers").select("*").order("created_at", { ascending: true })
  return (data ?? []).map(rowToTrigger)
}

export async function createTrigger(
  data: Omit<Trigger, "id" | "createdAt" | "triggered">,
): Promise<Trigger> {
  const sb = supabaseAdmin()
  const { data: row, error } = await sb
    .from("triggers")
    .insert({
      name: data.name,
      condition: data.condition,
      action: data.action,
      enabled: data.enabled,
      icon: data.icon,
      triggered: 0,
    })
    .select()
    .single()
  if (error || !row) throw new Error(error?.message ?? "insert failed")
  return rowToTrigger(row)
}

export async function updateTrigger(
  id: string,
  patch: Partial<Trigger>,
): Promise<Trigger | undefined> {
  const sb = supabaseAdmin()
  const snake: Record<string, unknown> = {}
  if (patch.name !== undefined) snake.name = patch.name
  if (patch.condition !== undefined) snake.condition = patch.condition
  if (patch.action !== undefined) snake.action = patch.action
  if (patch.enabled !== undefined) snake.enabled = patch.enabled
  if (patch.icon !== undefined) snake.icon = patch.icon
  if (patch.triggered !== undefined) snake.triggered = patch.triggered
  const { data, error } = await sb.from("triggers").update(snake).eq("id", id).select().maybeSingle()
  if (error || !data) return undefined
  return rowToTrigger(data)
}

export async function deleteTrigger(id: string): Promise<boolean> {
  const sb = supabaseAdmin()
  const { error } = await sb.from("triggers").delete().eq("id", id)
  return !error
}

export async function incrementTriggerCount(id: string) {
  const sb = supabaseAdmin()
  const { data } = await sb.from("triggers").select("triggered").eq("id", id).maybeSingle()
  if (!data) return
  await sb
    .from("triggers")
    .update({ triggered: Number(data.triggered ?? 0) + 1 })
    .eq("id", id)
}

// ============ LOGS ============

// Le trim parcourt toute la table (COUNT + DELETE) : on ne le lance pas a chaque
// insertion, seulement au plus toutes les 15 s.
const LOG_TRIM_CHECK_MS = 15_000
let lastLogTrimAt = 0

async function trimLogs(sb: ReturnType<typeof supabaseAdmin>) {
  if (Date.now() - lastLogTrimAt < LOG_TRIM_CHECK_MS) return
  lastLogTrimAt = Date.now()
  const { count } = await sb.from("logs").select("id", { count: "exact", head: true })
  if (!count || count <= LOG_MAX) return
  const { data: old } = await sb
    .from("logs")
    .select("id")
    .order("created_at", { ascending: true })
    .limit(count - LOG_MAX)
  if (old?.length) {
    await sb
      .from("logs")
      .delete()
      .in("id", old.map((o) => o.id))
  }
}

export async function appendLog(
  msg: Omit<ConsoleMessage, "id" | "time" | "createdAt">,
  serverId?: string,
) {
  const sb = supabaseAdmin()
  const { data } = await sb
    .from("logs")
    .insert({ type: msg.type, text: msg.text, server_id: serverId ?? null })
    .select()
    .maybeSingle()

  await trimLogs(sb)

  return data
    ? rowToLog(data)
    : {
        id: "ephemeral",
        type: msg.type,
        text: msg.text,
        time: nowISOTime(),
        createdAt: Date.now(),
      }
}

/**
 * Insertion groupee : un seul INSERT pour tous les logs arrives avec un
 * heartbeat (au lieu d'une requete + un trim par ligne).
 */
export async function appendLogs(
  msgs: { type: ConsoleMessage["type"]; text: string }[],
  serverId?: string,
): Promise<void> {
  if (msgs.length === 0) return
  const sb = supabaseAdmin()
  await sb
    .from("logs")
    .insert(msgs.map((m) => ({ type: m.type, text: m.text, server_id: serverId ?? null })))
  await trimLogs(sb)
}

/** Logs d'un serveur. Sans serverId : tous les logs. */
export async function listLogs(limit = 100, serverId?: string): Promise<ConsoleMessage[]> {
  const sb = supabaseAdmin()
  let q = sb.from("logs").select("*").order("created_at", { ascending: false }).limit(limit)
  if (serverId) q = q.eq("server_id", serverId)
  const { data } = await q
  // On veut l'ordre chronologique ascendant dans l'UI
  return (data ?? []).map(rowToLog).reverse()
}

// ============ COMMANDS ============

export async function enqueueCommand(
  kind: CommandKind,
  opts: {
    targetId?: string
    serverId?: string
    payload?: Record<string, unknown>
    issuedBy?: string
    quiet?: boolean
  } = {},
): Promise<Command> {
  const sb = supabaseAdmin()
  const { data, error } = await sb
    .from("command_queue")
    .insert({
      kind,
      target_id: opts.targetId ?? null,
      server_id: opts.serverId ?? null,
      payload: opts.payload ?? {},
      issued_by: opts.issuedBy ?? null,
      status: "pending",
    })
    .select()
    .single()
  if (error || !data) throw new Error(error?.message ?? "enqueue failed")
  if (!opts.quiet) {
    await appendLog(
      {
        type: "info",
        text: `[CMD] ${kind}${opts.targetId ? ` -> ${opts.targetId}` : ""}${opts.serverId ? ` @ ${opts.serverId.slice(0, 8)}` : ""} en file`,
      },
      opts.serverId,
    )
  }
  return rowToCommand(data)
}

/**
 * Commandes en attente pour un serveur donne.
 * Inclut les commandes ciblees sur CE serveur + les diffusions (server_id null).
 */
export async function getPendingCommands(serverId?: string): Promise<Command[]> {
  const sb = supabaseAdmin()
  let q = sb
    .from("command_queue")
    .select("*")
    .eq("status", "pending")
    .order("created_at", { ascending: true })
  if (serverId) q = q.or(`server_id.is.null,server_id.eq.${serverId}`)
  const { data } = await q.limit(100)
  return (data ?? []).map(rowToCommand)
}

// ============ SERVERS (multi-serveurs) ============

const SERVER_ONLINE_MS = 15_000

function rowToServer(r: Record<string, unknown>): ServerInfo {
  const last = r.last_heartbeat ? new Date(r.last_heartbeat as string).getTime() : 0
  return {
    serverId: String(r.server_id),
    placeId: String(r.place_id ?? ""),
    uptime: Number(r.uptime ?? 0),
    playerCount: Number(r.player_count ?? 0),
    maxPlayers: Number(r.max_players ?? 30),
    avgPing: Number(r.avg_ping ?? 0),
    cpuUsage: Number(r.cpu_usage ?? 0),
    memoryMB: Number(r.memory_mb ?? 0),
    firstSeen: r.first_seen ? new Date(r.first_seen as string).getTime() : 0,
    lastHeartbeat: last,
    online: Date.now() - last < SERVER_ONLINE_MS,
  }
}

// Serveurs deja rencontres par cette instance : les nettoyages d'heritage ne
// sont rejoues qu'une fois, pas a chaque heartbeat.
const seenServers = new Set<string>()

/** Enregistre / rafraichit un serveur (appele a chaque heartbeat). */
export async function upsertServer(s: ServerStats) {
  const sb = supabaseAdmin()
  const now = new Date().toISOString()
  const row = {
    server_id: s.jobId,
    place_id: s.placeId,
    uptime: s.uptime,
    player_count: s.playerCount,
    max_players: s.maxPlayers,
    avg_ping: s.avgPing,
    cpu_usage: s.cpuUsage,
    memory_mb: s.memoryMB,
    last_heartbeat: now,
  }
  // Un seul UPSERT au lieu d'un SELECT + UPDATE. first_seen n'est pas dans la
  // liste : Postgres applique son DEFAULT a l'insert et le preserve ensuite.
  await sb.from("servers").upsert(row, { onConflict: "server_id" })

  if (seenServers.has(s.jobId)) return
  seenServers.add(s.jobId)

  const cleanups: PromiseLike<unknown>[] = [
    // Lignes de l'ancienne version mono-serveur (joueurs sans serveur)
    sb.from("live_players").delete().is("server_id", null),
    // Premier serveur a se connecter : il reprend l'economie historique
    // saisie avant le passage en multi-serveurs (lignes server_id = '').
    sb.from("economy").update({ server_id: s.jobId }).eq("server_id", ""),
    sb.from("economy_transactions").update({ server_id: s.jobId }).eq("server_id", ""),
  ]
  // Ancien script : en Studio, game.JobId vide etait enregistre sous
  // "unknown". Ce serveur Studio le remplace, on retire la ligne fantome.
  if (s.jobId.startsWith("studio-")) cleanups.push(deleteServer("unknown"))
  await Promise.all(cleanups)
}

export async function listServers(): Promise<ServerInfo[]> {
  const sb = supabaseAdmin()
  const { data } = await sb
    .from("servers")
    .select("*")
    .order("last_heartbeat", { ascending: false })
    .limit(200)
  return (data ?? []).map(rowToServer)
}

/** Retire un serveur et toutes les donnees qui lui appartiennent. */
export async function deleteServer(serverId: string): Promise<boolean> {
  const sb = supabaseAdmin()
  const { error } = await sb.from("servers").delete().eq("server_id", serverId)
  if (error) return false
  await Promise.all([
    sb.from("live_players").delete().eq("server_id", serverId),
    sb.from("world_state").delete().eq("server_id", serverId),
    sb.from("economy").delete().eq("server_id", serverId),
    sb.from("economy_transactions").delete().eq("server_id", serverId),
    sb.from("logs").delete().eq("server_id", serverId),
    sb.from("command_queue").delete().eq("server_id", serverId),
  ])
  return true
}

export async function ackCommand(id: string, success: boolean, error?: string) {
  const sb = supabaseAdmin()
  await sb
    .from("command_queue")
    .update({
      status: success ? "acked" : "failed",
      acked_at: new Date().toISOString(),
      error: error ?? null,
    })
    .eq("id", id)

  // Trim : on garde les COMMAND_KEEP plus recentes (verification au plus
  // toutes les 15 s, pas a chaque acquittement).
  if (Date.now() - lastCommandTrimAt < LOG_TRIM_CHECK_MS) return
  lastCommandTrimAt = Date.now()
  const { count } = await sb.from("command_queue").select("id", { count: "exact", head: true })
  if (!count || count <= COMMAND_KEEP) return
  const toDelete = count - COMMAND_KEEP
  const { data: old } = await sb
    .from("command_queue")
    .select("id")
    .order("created_at", { ascending: true })
    .limit(toDelete)
  if (old?.length) {
    await sb
      .from("command_queue")
      .delete()
      .in("id", old.map((o) => o.id))
  }
}

/** Commandes recentes. Sans serverId : tous les serveurs. */
export async function listCommands(limit = 50, serverId?: string): Promise<Command[]> {
  const sb = supabaseAdmin()
  let q = sb.from("command_queue").select("*").order("created_at", { ascending: false }).limit(limit)
  if (serverId) q = q.eq("server_id", serverId)
  const { data } = await q
  return (data ?? []).map(rowToCommand)
}

// ============ WORLD (par serveur) ============

/**
 * Etat du monde d'un serveur. Chaque serveur a sa propre ligne ; si elle
 * n'existe pas encore, elle est creee a partir du modele '__default__'.
 */
export async function getWorld(serverId?: string): Promise<WorldState> {
  const sb = supabaseAdmin()
  const key = serverId || WORLD_TEMPLATE_ID
  const { data } = await sb.from("world_state").select("*").eq("server_id", key).maybeSingle()
  if (data) return rowToWorld(data)
  if (!serverId) return DEFAULT_WORLD

  const { data: template } = await sb
    .from("world_state")
    .select("*")
    .eq("server_id", WORLD_TEMPLATE_ID)
    .maybeSingle()
  const base = template ? rowToWorld(template) : DEFAULT_WORLD

  const { data: created } = await sb
    .from("world_state")
    .upsert(worldToRow(base, serverId), { onConflict: "server_id", ignoreDuplicates: true })
    .select()
    .maybeSingle()
  if (created) return rowToWorld(created)

  const { data: existing } = await sb
    .from("world_state")
    .select("*")
    .eq("server_id", serverId)
    .maybeSingle()
  return existing ? rowToWorld(existing) : base
}

export async function updateWorld(serverId: string, patch: Partial<WorldState>): Promise<WorldState> {
  const sb = supabaseAdmin()
  // S'assure que la ligne du serveur existe avant l'update
  await getWorld(serverId)
  const snake: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (patch.gravity !== undefined) snake.gravity = patch.gravity
  if (patch.jumpHeight !== undefined) snake.jump_height = patch.jumpHeight
  if (patch.walkSpeed !== undefined) snake.walk_speed = patch.walkSpeed
  if (patch.timeOfDay !== undefined) snake.time_of_day = patch.timeOfDay
  if (patch.autoCycle !== undefined) snake.auto_cycle = patch.autoCycle
  if (patch.weather !== undefined) snake.weather = patch.weather
  if (patch.pvpEnabled !== undefined) snake.pvp_enabled = patch.pvpEnabled
  if (patch.friendlyFire !== undefined) snake.friendly_fire = patch.friendlyFire
  if (patch.serverLocked !== undefined) snake.server_locked = patch.serverLocked
  if (patch.mapClosed !== undefined) snake.map_closed = patch.mapClosed
  if (patch.maintenanceMode !== undefined) snake.maintenance_mode = patch.maintenanceMode
  if (patch.fallDamage !== undefined) snake.fall_damage = patch.fallDamage
  if (patch.slowMotion !== undefined) snake.slow_motion = patch.slowMotion
  if (patch.maxPlayers !== undefined) snake.max_players = patch.maxPlayers

  await sb.from("world_state").update(snake).eq("server_id", serverId)
  return getWorld(serverId)
}

// ============ BANS ============

export async function listBans(): Promise<BanRecord[]> {
  const sb = supabaseAdmin()
  const { data } = await sb.from("bans").select("*").order("banned_at", { ascending: false })
  return (data ?? []).map(rowToBan)
}

export async function addBan(ban: BanRecord) {
  const sb = supabaseAdmin()
  await sb.from("bans").upsert(
    {
      user_id: ban.userId,
      username: ban.username,
      reason: ban.reason,
      banned_by: ban.bannedBy,
      banned_at: new Date(ban.bannedAt).toISOString(),
      expires_at: ban.expiresAt ? new Date(ban.expiresAt).toISOString() : null,
    },
    { onConflict: "user_id" },
  )
}

export async function removeBan(userId: string) {
  const sb = supabaseAdmin()
  await sb.from("bans").delete().eq("user_id", userId)
}

export async function isBanned(userId: string): Promise<BanRecord | undefined> {
  const sb = supabaseAdmin()
  const { data } = await sb.from("bans").select("*").eq("user_id", userId).maybeSingle()
  if (!data) return undefined
  const b = rowToBan(data)
  if (b.expiresAt && b.expiresAt < Date.now()) {
    await removeBan(userId)
    return undefined
  }
  return b
}

// ============ ECONOMY (par serveur) ============

/** Comptes economiques d'un serveur. Sans serverId : tous les serveurs. */
export async function listEconomy(serverId?: string): Promise<EconomyEntry[]> {
  const sb = supabaseAdmin()
  let q = sb.from("economy").select("*").order("balance", { ascending: false })
  if (serverId) q = q.eq("server_id", serverId)
  const { data } = await q
  return (data ?? []).map(rowToEconomy)
}

export async function upsertEconomyBulk(serverId: string, entries: EconomyEntry[]) {
  if (entries.length === 0) return
  const sb = supabaseAdmin()
  const rows = entries.map((e) => ({
    server_id: serverId,
    user_id: e.userId,
    username: e.username,
    balance: e.balance,
    total_earned: e.totalEarned,
    total_spent: e.totalSpent,
    updated_at: new Date().toISOString(),
  }))
  await sb.from("economy").upsert(rows, { onConflict: "server_id,user_id" })
}

export async function adjustBalance(
  serverId: string,
  userId: string,
  username: string,
  delta: number,
  reason?: string,
): Promise<EconomyEntry> {
  const sb = supabaseAdmin()
  const { data } = await sb
    .from("economy")
    .select("*")
    .eq("server_id", serverId)
    .eq("user_id", userId)
    .maybeSingle()
  const existing = data ? rowToEconomy(data) : null
  const next: EconomyEntry = {
    userId,
    username,
    serverId,
    balance: (existing?.balance ?? 0) + delta,
    totalEarned: (existing?.totalEarned ?? 0) + (delta > 0 ? delta : 0),
    totalSpent: (existing?.totalSpent ?? 0) + (delta < 0 ? Math.abs(delta) : 0),
    updatedAt: Date.now(),
  }
  await sb.from("economy").upsert(
    {
      server_id: serverId,
      user_id: next.userId,
      username: next.username,
      balance: next.balance,
      total_earned: next.totalEarned,
      total_spent: next.totalSpent,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "server_id,user_id" },
  )
  await sb.from("economy_transactions").insert({
    server_id: serverId,
    user_id: userId,
    username,
    delta,
    reason: reason ?? null,
  })
  return next
}

// ============ STATS ============

export async function setStats(s: ServerStats) {
  const sb = supabaseAdmin()
  await sb
    .from("server_state")
    .update({
      server_id: s.serverId,
      job_id: s.jobId,
      place_id: s.placeId,
      uptime: s.uptime,
      player_count: s.playerCount,
      max_players: s.maxPlayers,
      avg_ping: s.avgPing,
      cpu_usage: s.cpuUsage,
      memory_mb: s.memoryMB,
      last_heartbeat: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })
    .eq("id", 1)
}

// ============ CUSTOM COMMANDS ============

function rowToCustom(r: Record<string, unknown>): CustomCommand {
  return {
    id: String(r.id),
    name: String(r.name),
    description: String(r.description ?? ""),
    icon: String(r.icon ?? "zap"),
    color: String(r.color ?? "primary"),
    category: (r.category as CustomCommandCategory) ?? "player",
    orderIndex: Number(r.order_index ?? 0),
    inputs: Array.isArray(r.inputs) ? (r.inputs as CustomCommandInput[]) : [],
    luaCode: String(r.lua_code ?? ""),
    enabled: Boolean(r.enabled ?? true),
    confirmRequired: Boolean(r.confirm_required ?? false),
    createdAt: r.created_at ? new Date(r.created_at as string).getTime() : Date.now(),
    updatedAt: r.updated_at ? new Date(r.updated_at as string).getTime() : Date.now(),
  }
}

export async function listCustomCommands(category?: CustomCommandCategory): Promise<CustomCommand[]> {
  const sb = supabaseAdmin()
  let q = sb.from("custom_commands").select("*").order("order_index", { ascending: true })
  if (category) q = q.eq("category", category)
  const { data } = await q
  return (data ?? []).map(rowToCustom)
}

export async function getCustomCommand(id: string): Promise<CustomCommand | undefined> {
  const sb = supabaseAdmin()
  const { data } = await sb.from("custom_commands").select("*").eq("id", id).maybeSingle()
  return data ? rowToCustom(data) : undefined
}

export async function createCustomCommand(
  data: Omit<CustomCommand, "id" | "createdAt" | "updatedAt" | "orderIndex"> & {
    orderIndex?: number
  },
): Promise<CustomCommand> {
  const sb = supabaseAdmin()

  // Place a la fin par defaut
  let orderIndex = data.orderIndex
  if (orderIndex === undefined) {
    const { data: last } = await sb
      .from("custom_commands")
      .select("order_index")
      .eq("category", data.category)
      .order("order_index", { ascending: false })
      .limit(1)
      .maybeSingle()
    orderIndex = (last?.order_index ?? -1) + 1
  }

  const { data: row, error } = await sb
    .from("custom_commands")
    .insert({
      name: data.name,
      description: data.description,
      icon: data.icon,
      color: data.color,
      category: data.category,
      order_index: orderIndex,
      inputs: data.inputs,
      lua_code: data.luaCode,
      enabled: data.enabled,
      confirm_required: data.confirmRequired,
    })
    .select()
    .single()
  if (error || !row) throw new Error(error?.message ?? "insert failed")
  return rowToCustom(row)
}

export async function updateCustomCommand(
  id: string,
  patch: Partial<CustomCommand>,
): Promise<CustomCommand | undefined> {
  const sb = supabaseAdmin()
  const snake: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (patch.name !== undefined) snake.name = patch.name
  if (patch.description !== undefined) snake.description = patch.description
  if (patch.icon !== undefined) snake.icon = patch.icon
  if (patch.color !== undefined) snake.color = patch.color
  if (patch.category !== undefined) snake.category = patch.category
  if (patch.orderIndex !== undefined) snake.order_index = patch.orderIndex
  if (patch.inputs !== undefined) snake.inputs = patch.inputs
  if (patch.luaCode !== undefined) snake.lua_code = patch.luaCode
  if (patch.enabled !== undefined) snake.enabled = patch.enabled
  if (patch.confirmRequired !== undefined) snake.confirm_required = patch.confirmRequired
  const { data, error } = await sb
    .from("custom_commands")
    .update(snake)
    .eq("id", id)
    .select()
    .maybeSingle()
  if (error || !data) return undefined
  return rowToCustom(data)
}

export async function deleteCustomCommand(id: string): Promise<boolean> {
  const sb = supabaseAdmin()
  const { error } = await sb.from("custom_commands").delete().eq("id", id)
  return !error
}

export async function reorderCustomCommands(
  category: CustomCommandCategory,
  orderedIds: string[],
) {
  const sb = supabaseAdmin()
  // Applique les index dans l'ordre recu
  await Promise.all(
    orderedIds.map((id, idx) =>
      sb.from("custom_commands").update({ order_index: idx }).eq("id", id).eq("category", category),
    ),
  )
}

// ============ NETTOYAGE BASE DE DONNEES ============

export type CleanupTableKey = "logs" | "command_queue" | "live_players" | "economy_transactions"

export type CleanupConfig = {
  /** Retention en jours (0 = tout supprimer) */
  logs: number
  /** Retention en jours des commandes ackees (0 = tout supprimer) */
  command_queue: number
  /** Supprime les joueurs absents depuis plus de X minutes */
  live_players: number
  /** Retention en jours des transactions (0 = tout supprimer) */
  economy_transactions: number
}

export type CleanupResult = {
  table: CleanupTableKey
  deleted: number
  error?: string
}

export type DbTableStats = {
  table: CleanupTableKey
  label: string
  count: number
  oldest?: string // ISO date de la plus ancienne ligne
}

/** Compte les lignes de chaque table nettoyable + date de la plus ancienne */
export async function getDbStats(): Promise<DbTableStats[]> {
  const sb = supabaseAdmin()

  const [logs, cmds, players, txs] = await Promise.all([
    sb.from("logs").select("id, created_at", { count: "exact" }).order("created_at", { ascending: true }).limit(1),
    sb.from("command_queue").select("id, created_at", { count: "exact" }).order("created_at", { ascending: true }).limit(1),
    sb.from("live_players").select("id, last_seen", { count: "exact" }).order("last_seen", { ascending: true }).limit(1),
    sb.from("economy_transactions").select("id, created_at", { count: "exact" }).order("created_at", { ascending: true }).limit(1),
  ])

  return [
    {
      table: "logs",
      label: "Logs console",
      count: logs.count ?? 0,
      oldest: logs.data?.[0]?.created_at ?? undefined,
    },
    {
      table: "command_queue",
      label: "File de commandes",
      count: cmds.count ?? 0,
      oldest: cmds.data?.[0]?.created_at ?? undefined,
    },
    {
      table: "live_players",
      label: "Joueurs en ligne",
      count: players.count ?? 0,
      oldest: players.data?.[0]?.last_seen ?? undefined,
    },
    {
      table: "economy_transactions",
      label: "Transactions economie",
      count: txs.count ?? 0,
      oldest: txs.data?.[0]?.created_at ?? undefined,
    },
  ]
}

/** Purge les lignes selon la config de retention. Retourne le nombre de lignes supprimees par table. */
export async function runCleanup(config: CleanupConfig): Promise<CleanupResult[]> {
  const sb = supabaseAdmin()
  const results: CleanupResult[] = []

  // --- logs ---
  try {
    const cutoff = new Date(Date.now() - config.logs * 24 * 60 * 60 * 1000).toISOString()
    const { count, error } = await sb
      .from("logs")
      .delete({ count: "exact" })
      .lt("created_at", cutoff)
    results.push({ table: "logs", deleted: count ?? 0, error: error?.message })
  } catch (e) {
    results.push({ table: "logs", deleted: 0, error: String(e) })
  }

  // --- command_queue : seulement les commandes ackees (status != pending) ---
  try {
    const cutoff = new Date(Date.now() - config.command_queue * 24 * 60 * 60 * 1000).toISOString()
    const { count, error } = await sb
      .from("command_queue")
      .delete({ count: "exact" })
      .neq("status", "pending")
      .lt("created_at", cutoff)
    results.push({ table: "command_queue", deleted: count ?? 0, error: error?.message })
  } catch (e) {
    results.push({ table: "command_queue", deleted: 0, error: String(e) })
  }

  // --- live_players : joueurs absents depuis X minutes ---
  try {
    const cutoff = new Date(Date.now() - config.live_players * 60 * 1000).toISOString()
    const { count, error } = await sb
      .from("live_players")
      .delete({ count: "exact" })
      .lt("last_seen", cutoff)
    results.push({ table: "live_players", deleted: count ?? 0, error: error?.message })
  } catch (e) {
    results.push({ table: "live_players", deleted: 0, error: String(e) })
  }

  // --- economy_transactions ---
  try {
    const cutoff = new Date(Date.now() - config.economy_transactions * 24 * 60 * 60 * 1000).toISOString()
    const { count, error } = await sb
      .from("economy_transactions")
      .delete({ count: "exact" })
      .lt("created_at", cutoff)
    results.push({ table: "economy_transactions", deleted: count ?? 0, error: error?.message })
  } catch (e) {
    results.push({ table: "economy_transactions", deleted: 0, error: String(e) })
  }

  return results
}

/** Statistiques d'un serveur (ou du serveur le plus recent). */
export async function getStats(serverId?: string): Promise<ServerStats | null> {
  const sb = supabaseAdmin()
  let q = sb.from("servers").select("*").order("last_heartbeat", { ascending: false }).limit(1)
  if (serverId) q = q.eq("server_id", serverId)
  const { data } = await q.maybeSingle()
  if (!data) return null
  return {
    serverId: String(data.server_id),
    jobId: String(data.server_id),
    placeId: String(data.place_id ?? ""),
    uptime: Number(data.uptime ?? 0),
    playerCount: Number(data.player_count ?? 0),
    maxPlayers: Number(data.max_players ?? 30),
    avgPing: Number(data.avg_ping ?? 0),
    cpuUsage: Number(data.cpu_usage ?? 0),
    memoryMB: Number(data.memory_mb ?? 0),
    lastHeartbeat: data.last_heartbeat ? new Date(data.last_heartbeat as string).getTime() : 0,
  }
}
