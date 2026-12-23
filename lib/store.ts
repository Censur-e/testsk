// Store central Skydrive Panel - PERSISTENT via Supabase
//
// Un seul jeu = un seul PlaceId. Toutes les donnees vivent dans Supabase :
//   - triggers (regles Si/Alors persistantes)
//   - bans (liste de bannissement persistante, survit au redemarrage du jeu)
//   - economy (argent des joueurs, meme quand ils sont offline)
//   - world_state (gravite, jour/nuit, meteo ...) en singleton
//   - server_state (stats en singleton)
//   - live_players (snapshot remplace a chaque heartbeat)
//   - command_queue (file de commandes panel -> jeu)
//   - logs (console / chat)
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
    balance: Number(r.balance ?? 0),
    totalEarned: Number(r.total_earned ?? 0),
    totalSpent: Number(r.total_spent ?? 0),
    updatedAt: r.updated_at ? new Date(r.updated_at as string).getTime() : Date.now(),
  }
}

function rowToStats(r: Record<string, unknown>): ServerStats {
  return {
    serverId: String(r.server_id ?? "unknown"),
    jobId: String(r.job_id ?? "unknown"),
    placeId: String(r.place_id ?? "unknown"),
    uptime: Number(r.uptime ?? 0),
    playerCount: Number(r.player_count ?? 0),
    maxPlayers: Number(r.max_players ?? 30),
    avgPing: Number(r.avg_ping ?? 0),
    cpuUsage: Number(r.cpu_usage ?? 0),
    memoryMB: Number(r.memory_mb ?? 0),
    lastHeartbeat: r.last_heartbeat ? new Date(r.last_heartbeat as string).getTime() : 0,
  }
}

// ============ PLAYERS ============

export async function upsertPlayers(players: Player[], serverId?: string) {
  const sb = supabaseAdmin()

  // Les lignes sans serveur viennent de l'ancienne version mono-serveur : on les purge
  const purgeOrphans = () => sb.from("live_players").delete().is("server_id", null)

  if (players.length === 0) {
    // Le serveur n'a plus personne : on ne vide que SES joueurs
    if (serverId) {
      await sb.from("live_players").delete().eq("server_id", serverId)
      await purgeOrphans()
    } else {
      await sb.from("live_players").delete().neq("id", "__none__")
    }
    return
  }

  const rows = players.map((p) => playerToRow({ ...p, serverId: serverId ?? p.serverId }))
  const ids = players.map((p) => p.id)
  await sb.from("live_players").upsert(rows, { onConflict: "id" })

  // Retire les joueurs absents du dernier heartbeat, uniquement pour ce serveur
  const del = sb
    .from("live_players")
    .delete()
    .not("id", "in", `(${ids.map((i) => `"${i}"`).join(",")})`)
  await (serverId ? del.eq("server_id", serverId) : del)
  await purgeOrphans()
}

export async function getPlayers(): Promise<Player[]> {
  const sb = supabaseAdmin()
  const { data, error } = await sb.from("live_players").select("*")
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

export async function appendLog(msg: Omit<ConsoleMessage, "id" | "time" | "createdAt">) {
  const sb = supabaseAdmin()
  const { data } = await sb
    .from("logs")
    .insert({ type: msg.type, text: msg.text })
    .select()
    .maybeSingle()

  // Garde-fou : trim au-dela de LOG_MAX
  const { count } = await sb.from("logs").select("id", { count: "exact", head: true })
  if (count && count > LOG_MAX) {
    const toDelete = count - LOG_MAX
    const { data: old } = await sb
      .from("logs")
      .select("id")
      .order("created_at", { ascending: true })
      .limit(toDelete)
    if (old?.length) {
      await sb
        .from("logs")
        .delete()
        .in("id", old.map((o) => o.id))
    }
  }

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

export async function listLogs(limit = 100): Promise<ConsoleMessage[]> {
  const sb = supabaseAdmin()
  const { data } = await sb
    .from("logs")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit)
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
    await appendLog({
      type: "info",
      text: `[CMD] ${kind}${opts.targetId ? ` -> ${opts.targetId}` : ""}${opts.serverId ? ` @ ${opts.serverId.slice(0, 8)}` : ""} en file`,
    })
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
  const { data: existing } = await sb
    .from("servers")
    .select("server_id")
    .eq("server_id", s.jobId)
    .maybeSingle()
  if (existing) {
    await sb.from("servers").update(row).eq("server_id", s.jobId)
  } else {
    await sb.from("servers").insert({ ...row, first_seen: now })
  }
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

export async function deleteServer(serverId: string): Promise<boolean> {
  const sb = supabaseAdmin()
  const { error } = await sb.from("servers").delete().eq("server_id", serverId)
  if (error) return false
  await sb.from("live_players").delete().eq("server_id", serverId)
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

  // Trim : on garde les COMMAND_KEEP plus recentes
  const { count } = await sb.from("command_queue").select("id", { count: "exact", head: true })
  if (count && count > COMMAND_KEEP) {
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
}

export async function listCommands(limit = 50): Promise<Command[]> {
  const sb = supabaseAdmin()
  const { data } = await sb
    .from("command_queue")
    .select("*")
    .order("created_at", { ascending: false })
    .limit(limit)
  return (data ?? []).map(rowToCommand)
}

// ============ WORLD ============

export async function getWorld(): Promise<WorldState> {
  const sb = supabaseAdmin()
  const { data } = await sb.from("world_state").select("*").eq("id", 1).maybeSingle()
  if (!data) {
    return {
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
  }
  return rowToWorld(data)
}

export async function updateWorld(patch: Partial<WorldState>): Promise<WorldState> {
  const sb = supabaseAdmin()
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

  await sb.from("world_state").update(snake).eq("id", 1)
  return getWorld()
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

// ============ ECONOMY ============

export async function listEconomy(): Promise<EconomyEntry[]> {
  const sb = supabaseAdmin()
  const { data } = await sb.from("economy").select("*").order("balance", { ascending: false })
  return (data ?? []).map(rowToEconomy)
}

export async function upsertEconomyBulk(entries: EconomyEntry[]) {
  if (entries.length === 0) return
  const sb = supabaseAdmin()
  const rows = entries.map((e) => ({
    user_id: e.userId,
    username: e.username,
    balance: e.balance,
    total_earned: e.totalEarned,
    total_spent: e.totalSpent,
    updated_at: new Date().toISOString(),
  }))
  await sb.from("economy").upsert(rows, { onConflict: "user_id" })
}

export async function adjustBalance(
  userId: string,
  username: string,
  delta: number,
  reason?: string,
): Promise<EconomyEntry> {
  const sb = supabaseAdmin()
  const { data } = await sb.from("economy").select("*").eq("user_id", userId).maybeSingle()
  const existing = data ? rowToEconomy(data) : null
  const next: EconomyEntry = {
    userId,
    username,
    balance: (existing?.balance ?? 0) + delta,
    totalEarned: (existing?.totalEarned ?? 0) + (delta > 0 ? delta : 0),
    totalSpent: (existing?.totalSpent ?? 0) + (delta < 0 ? Math.abs(delta) : 0),
    updatedAt: Date.now(),
  }
  await sb.from("economy").upsert(
    {
      user_id: next.userId,
      username: next.username,
      balance: next.balance,
      total_earned: next.totalEarned,
      total_spent: next.totalSpent,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id" },
  )
  await sb.from("economy_transactions").insert({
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

export async function getStats(): Promise<ServerStats | null> {
  const sb = supabaseAdmin()
  const { data } = await sb.from("server_state").select("*").eq("id", 1).maybeSingle()
  if (!data || !data.last_heartbeat) return null
  return rowToStats(data)
}
