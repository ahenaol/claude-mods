import { atom, read, update } from 'claude-code'
import type { Register } from 'claude-code'

import type { Guardian, Handoff, Miss, QuotaWindow } from '../types'
import {
  compactLimitOf,
  contextLimit,
  HANDOFF_PROMPT,
  HANDOFF_TTL_MS,
  legend,
  PACE_COLOR,
  WINDOWS,
  autoLeadMs,
  behindOf,
  cacheStatus,
  cacheGlyph,
  cacheLevel,
  formatSeconds,
  formatClock,
  hasHistory,
  isCommandText,
  contextHint,
  effortAfterCommand,
  formatModel,
  formatOutlook,
  formatSpan,
  formatTokens,
  handoffFile,
  showResumeWarm,
  isHighEffort,
  ttlMs,
  clockStartOf,
  describeCauses,
  isMiss,
  isTtl,
  missLines,
  padPercent,
  barRuns,
  formatShort,
  quotaView,
  parseHolidays,
  CHECK,
  JOIN_COLUMNS,
  ZONE_PREFIX,
  ZONE_PREFIX_CELLS,
  PRICE_KEEP,
  PRICE_MIN_SAMPLES,
  RATE_KEEP,
  RATE_MIN_SAMPLES,
  addSample,
  formatShare,
  learned,
  modelKey,
  priceSample,
  quotaSample,
  rewriteShare,
  shareStatus,
  usageUnits,
} from './logic'
import type { QuotaMark, Samples, Ttl } from './logic'

// Inicio del reloj de caché (ver readCache).
const lastEnd = atom({ plugin: 'cache-guardian', key: 'lastEnd' } as const, null as number | null)
const cacheTtl = atom({ plugin: 'cache-guardian', key: 'cacheTtl' } as const, '1h' as Ttl)
const recache = atom({ plugin: 'cache-guardian', key: 'recache' } as const, null as number | null)
const misses = atom({ plugin: 'cache-guardian', key: 'misses' } as const, [] as Miss[])
const tokens = atom({ plugin: 'cache-guardian', key: 'tokens' } as const, 0)
const isBusy = atom({ plugin: 'cache-guardian', key: 'isBusy' } as const, false)
const turns = atom({ plugin: 'cache-guardian', key: 'turns' } as const, 0)
const tick = atom({ plugin: 'cache-guardian', key: 'tick' } as const, 0)
const quota = atom({ plugin: 'cache-guardian', key: 'quota' } as const, [] as QuotaWindow[])
const handoff = atom({ plugin: 'cache-guardian', key: 'handoff' } as const, null as Handoff | null)
const isWriting = atom({ plugin: 'cache-guardian', key: 'isWriting' } as const, false)
const isAttaching = atom({ plugin: 'cache-guardian', key: 'isAttaching' } as const, false)
const isTaskDone = atom({ plugin: 'cache-guardian', key: 'isTaskDone' } as const, false)
const pending = atom({ plugin: 'cache-guardian', key: 'pending' } as const, null as Handoff | null)
const guardian = atom({ plugin: 'cache-guardian', key: 'guardian' } as const, null as Guardian | null)
const windowSize = atom({ plugin: 'cache-guardian', key: 'windowSize' } as const, 0)
// Umbral de la compactación automática (0: apagada o sin leer). Ver compactLimitOf en logic.ts.
const compactAt = atom({ plugin: 'cache-guardian', key: 'compactAt' } as const, 0)
const modelName = atom({ plugin: 'cache-guardian', key: 'modelName' } as const, '')
const effortLevel = atom({ plugin: 'cache-guardian', key: 'effortLevel' } as const, '')
const quotaAt = atom({ plugin: 'cache-guardian', key: 'quotaAt' } as const, 0)
// Conversación a la que pertenece el estado: cambia con /clear y con /resume, que no disparan session.start.
const sessionKey = atom({ plugin: 'cache-guardian', key: 'sessionKey' } as const, '')
// Carga dueña de los temporizadores: los de una carga anterior (antes de recargar la mod) se apagan solos.
const owner = atom({ plugin: 'cache-guardian', key: 'owner' } as const, '')
// Lo aprendido para expresar la reescritura en % de la ventana de 5 h (ver logic.ts).
const quotaRate = atom({ plugin: 'cache-guardian', key: 'quotaRate' } as const, null as number | null)
const prices = atom({ plugin: 'cache-guardian', key: 'prices' } as const, {} as Record<string, number>)

const PANE = 'cg-guardian'
const LOAD = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
// Lo que se guarda por conversación caduca a los 30 días.
const KEEP_MS = 30 * 24 * 3_600_000

// Opciones y estado del módulo (se reinician en cada recarga; lo persistente vive en $.state y $.store).
let cfg = {
  minTokens: 40000,
  softTokens: 100000,
  hardTokens: 150000,
  quotaWarn: 90,
  fullPercent: 85,
  longTurns: 30,
  autoHandoff: true,
  showQuota: true,
  showModel: true,
  weeklyDays: 'all',
  holidays: new Set<string>(),
}
// La próxima reescritura ya se avisó o la pidió el usuario (compactar, /model): el fallo se anota, sin aviso.
let isRewriteExpected = false
let warned = 0
let bypass = false
let autoTimer: { cancel: () => void } | null = null
// Conversación que acaba de terminar (/clear, /resume): mientras el motor no pase a la siguiente,
// sync no la restaura de nuevo.
let endedId = ''
// Si algún paso del turno en curso llegó a la API (renovó la caché).
let isStepAnswered = false
// Retomar limpio en curso: dos clics seguidos no limpian dos veces.
let isResuming = false
// /clear escrito a mano en curso: la conversación siguiente arranca limpia, sin ofrecer el handoff.
let isPlainClear = false
// Última lectura de la ventana de 5 h con el costo de la sesión: base de la próxima muestra de % por dólar.
let quotaBase: QuotaMark | null = null
// Costo y tokens del turno en curso, para aprender el precio por token. Solo sirve si respondió un único
// modelo y nada más cobró dentro del turno (compactación, búsqueda web del servidor).
let turnCost: { usd: number | null; units: number; models: Set<string>; isDirty: boolean } | null = null

// El último TTL que informó el motor, para cuando no informa (conversación retomada antes de su primera
// petición). Hasta la 3.15 se aprendía de las pausas (`cg.ttl.votes`, que prune borra).
const TTL_KEY = 'cg.ttl.engine'
const loadTtl = async ($: any): Promise<Ttl> => read($, cacheTtl)

// Tokens que reescribe el próximo mensaje con la caché fría: los del motor o, sin ellos (justo tras
// compactar, o retomada sin peticiones), los del contexto.
const rewriteTokens = async ($: any): Promise<number> => (await read($, recache)) ?? (await read($, tokens))

// Claves de $.store. La de carpeta guarda el último handoff para ofrecerlo al abrir una conversación
// nueva ahí; las de conversación guardan su propio handoff y cuándo respondió por última vez.
const folderKey = (cwd: string) => `cg.handoff.${cwd}`
const ownKey = (id: string) => `cg.ho.${id}`
const lastKey = (id: string) => `cg.last.${id}`
const RATE_KEY = 'cg.qrate'
// La cuota es de la cuenta, no de la conversación: la última medición de cualquier sesión.
const QUOTA_KEY = 'cg.quota'
const priceKey = (model: string) => `cg.price.${model}`

// `n`: turnos respondidos en la conversación, contados por la mod. `$.session.turns()` también cuenta
// las filas de los comandos (/clear, /effort, /handoff), así que no sirve para saber cuántos turnos
// no incluye un handoff. Falta en lo guardado antes de la versión 3.3.
type Last = { at: number; tokens: number; n?: number }

const asHandoff = (v: unknown): Handoff | null => (v && typeof v === 'object' ? (v as Handoff) : null)

// Un handoff vale 7 días. El de carpeta además se ofrece una sola vez.
const fresh = (h: Handoff | null, now: number): Handoff | null => (h && now - h.at < HANDOFF_TTL_MS ? h : null)
const offerable = (h: Handoff | null, now: number): Handoff | null => (h && !h.isConsumed ? fresh(h, now) : null)

const asSamples = (v: unknown): Samples | null =>
  v && typeof v === 'object' && Array.isArray((v as Samples).samples) ? (v as Samples) : null

// Costo acumulado de la sesión, en dólares; null donde el motor no lleva la cuenta (o al fallar).
const sessionUsd = async ($: any): Promise<number | null> => {
  const usd = (await $.session.usage().catch(() => null))?.cost?.usd

  return typeof usd === 'number' ? usd : null
}

// Pasa lo aprendido de $.store al estado que lee la franja. Corre antes de prune (que va al final del
// arranque), así que ignora por su cuenta lo caducado.
async function loadLearned($: any) {
  const now = await $.clock.now()
  const live = (v: unknown): Samples | null => {
    const s = asSamples(v)
    return s && now - s.at <= KEEP_MS ? s : null
  }
  const rate = learned(live(await $.store.get(RATE_KEY)), RATE_MIN_SAMPLES)
  await update($, quotaRate, () => rate)
  const out: Record<string, number> = {}
  for (const k of (await $.store.keys()) as string[]) {
    if (!k.startsWith('cg.price.')) continue
    const v = learned(live(await $.store.get(k)), PRICE_MIN_SAMPLES)
    if (v !== null) out[k.slice('cg.price.'.length)] = v
  }
  await update($, prices, () => out)
}

// Cuánto de la ventana de 5 h costaría reescribir `tk` tokens con el modelo activo; null sin datos.
async function shareOf($: any, tk: number): Promise<number | null> {
  const model = modelKey((await read($, modelName)) || '')
  const price = model ? ((await read($, prices))[model] ?? null) : null

  return rewriteShare(tk, await loadTtl($), price, await read($, quotaRate))
}

// " (≈6% de tu ventana de 5 h)", o nada si todavía no se sabe.
const shareSuffix = (share: number | null): string => (share === null ? '' : ` (${formatShare(share)} de tu ventana de 5 h)`)

// Guarda por conversación la última respuesta y los turnos, para que un --continue, un /resume o una
// recarga de la mod sepan si la caché sigue tibia y cuántos turnos lleva.
async function remember($: any) {
  const id = await read($, sessionKey)
  if (!id) return
  const last: Last = { at: (await read($, lastEnd)) ?? 0, tokens: await read($, tokens), n: await read($, turns) }
  await $.store.set(lastKey(id), last)
}

// La cuota solo llega con las respuestas de la API, así que una sesión quieta se queda con la de su
// última respuesta. Cada sesión publica la suya y adopta la de otra si es más reciente.
type SharedQuota = { windows: QuotaWindow[]; at: number }

async function shareQuota($: any, at: number) {
  const windows = await read($, quota)
  if (windows.length === 0) return
  const prev = (await $.store.get(QUOTA_KEY)) as SharedQuota | null
  if (prev && prev.at >= at) return
  await $.store.set(QUOTA_KEY, { windows, at } satisfies SharedQuota)
}

async function adoptQuota($: any) {
  const shared = (await $.store.get(QUOTA_KEY)) as SharedQuota | null
  if (!shared || !Array.isArray(shared.windows) || shared.windows.length === 0) return
  // La propia vale desde la última medición o la última respuesta (ver la zona de cuota de la franja).
  const own = Math.max(await read($, quotaAt), (await read($, lastEnd)) ?? 0)
  if (shared.at <= own) return
  await update($, quota, () => shared.windows)
  await update($, quotaAt, () => shared.at)
}

// La caché se renueva con cada solicitud que llega a la API. Es el respaldo: readCache lo corrige con
// el vencimiento del motor cuando lo hay.
async function touch($: any, at: number) {
  await update($, lastEnd, () => at)
  await remember($)
}

// Lo que dice el motor de la caché (4.0). Su vencimiento se guarda como inicio del reloj (vencimiento
// menos TTL), así la franja, el guardián y el handoff automático miden igual que antes. Sin dato del
// motor queda lo que hay: la última respuesta, guardada por conversación. Entre una conversación y la
// siguiente (/clear, /resume) no se lee: el dato podría ser de la que terminó.
async function readCache($: any, given?: unknown) {
  if (!(await read($, sessionKey))) return
  const pc = (given !== undefined ? given : (await $.session.usage().catch(() => null))?.promptCache) as
    | { expiresAt?: number; ttl?: unknown; recacheTokens?: number }
    | null
    | undefined
  if (!pc || typeof pc !== 'object') return
  if (isTtl(pc.ttl) && pc.ttl !== (await read($, cacheTtl))) {
    const ttl = pc.ttl
    await update($, cacheTtl, () => ttl)
    await $.store.set(TTL_KEY, ttl)
  }
  await update($, recache, () => (typeof pc.recacheTokens === 'number' ? pc.recacheTokens : null))
  const start = clockStartOf(pc)
  if (start === null || start === (await read($, lastEnd))) return
  await update($, lastEnd, () => start)
  await remember($)
  // Cualquier petición corre el vencimiento (también el handoff y las de dentro del turno).
  if (!(await read($, isBusy))) await scheduleAuto($)
}

// Umbral de compactación de esta sesión. El desglose 'summary' se estima en local, sin solicitudes,
// pero no es gratis: se lee al arrancar, tras compactar, tras /model y tras /autocompact, no en cada turno.
async function refreshCompactAt($: any) {
  const usage = await $.session.usage({ breakdown: 'summary' }).catch(() => null)
  const breakdown = usage?.context?.breakdown
  // Sin desglose (sesión sin enlazar, versión vieja) se conserva lo que había.
  if (breakdown) await update($, compactAt, () => compactLimitOf(breakdown))
}

// Estado de la conversación activa, leído del motor y de $.store. Se llama al arrancar, al recargar
// y cuando la conversación cambia sin session.start (/clear, /resume dentro de la sesión).
async function restore($: any) {
  const id = String(await $.session.id())
  const cwd = await $.session.cwd()
  const now = await $.clock.now()
  const messages = await $.session.messages()
  await update($, sessionKey, () => id)
  await update($, turns, () => 0)
  await update($, isTaskDone, () => false)
  await update($, recache, () => null)
  await update($, misses, () => [])
  isRewriteExpected = false
  warned = 0
  endedId = ''
  autoTimer?.cancel()
  autoTimer = null

  if (!hasHistory(messages)) {
    // Conversación nueva (al abrir claude o tras /clear): se ofrece el handoff de la carpeta, si no
    // hay ya uno en camino (el de Retomar limpio). Tras un /clear escrito a mano no se ofrece nada.
    await update($, lastEnd, () => null)
    await update($, tokens, () => 0)
    await update($, handoff, () => null)
    const isClean = isPlainClear
    isPlainClear = false
    const offer = isClean ? null : offerable(asHandoff(await $.store.get(folderKey(cwd))), now)
    if (offer && !(await read($, pending))) {
      await update($, pending, () => offer)
      await update($, isAttaching, () => false)
    }

    return
  }

  // Conversación con historia (--continue, --resume, /resume o recarga de la mod).
  await update($, pending, () => null)
  await update($, isAttaching, () => false)
  const last = (await $.store.get(lastKey(id))) as Last | null
  // Sin conteo propio (guardado antes de la 3.3) se parte del motor, la misma cuenta de esos handoffs.
  const legacy = Number(await $.session.turns().catch(() => NaN))
  await update($, turns, () =>
    typeof last?.n === 'number' ? last.n : Number.isFinite(legacy) ? legacy : messages.filter((m: any) => m.role === 'assistant').length,
  )
  const usage = await $.session.usage().catch(() => null)
  const tk =
    usage?.context?.tokens ??
    last?.tokens ??
    // Sin medición todavía: estimación gruesa (4 caracteres por token) para que el guardián actúe.
    Math.round(messages.reduce((sum: number, m: any) => sum + String(m.text ?? '').length, 0) / 4)
  await update($, tokens, () => tk)
  if (usage?.context?.window) await update($, windowSize, () => usage.context.window)
  // Sin registro de la última respuesta, la caché se da por fría: cuesta lo mismo equivocarse y no avisar.
  await update($, lastEnd, () => last?.at ?? 0)
  // Solo el handoff propio. El de carpeta sin conversación (versión anterior) no se adopta: puede ser
  // de otra, y sus turnos no se comparan con los de esta, así que la franja lo daba por al día.
  const own = fresh(asHandoff(await $.store.get(ownKey(id))), now)
  await update($, handoff, () => own)
  if (last) {
    const status = cacheStatus(last.at, await loadTtl($), now)
    if (status.kind === 'cold' && tk > cfg.minTokens) {
      $.ui.toast(
        `Caché fría: re-cachear ${formatTokens(tk)} tokens${shareSuffix(await shareOf($, tk))}. ` +
          (own ? 'Tienes handoff: prueba /retomar.' : 'Considera compactar.'),
        { timeoutMs: 9000 },
      )
    }
  }
  // Tras recargar la mod el motor ya sabe el vencimiento; al retomar, todavía no (queda la última respuesta).
  await readCache($)
  // Tras recargar la mod o retomar con la caché tibia, el handoff automático sigue en pie.
  await scheduleAuto($)
}

// Si la conversación cambió sin session.start, rehace el estado antes de usarlo. Devuelve false si
// el motor todavía no pasó a la conversación siguiente (restaurar ahora traería la que terminó).
async function sync($: any): Promise<boolean> {
  try {
    const id = String(await $.session.id())
    if (id === (await read($, sessionKey))) return true
    if (id === endedId && hasHistory(await $.session.messages())) return false
    await restore($)
  } catch {
    // Sin poder leer la conversación se sigue con el estado que hay: la franja y los mensajes no se caen.
  }

  return true
}

// Desde el dibujo y tras /clear o /resume: la puesta al día corre aparte, una sola a la vez, y se
// reintenta hasta que el motor haya pasado a la conversación siguiente (como mucho unos 10 s).
let isSyncQueued = false
function queueSync($: any, tries = 0) {
  if (isSyncQueued) return
  isSyncQueued = true
  $.clock.after(tries === 0 ? 0 : 250, async () => {
    let isSettled = true
    try {
      isSettled = await sync($)
    } finally {
      isSyncQueued = false
    }
    if (!isSettled && tries < 40) queueSync($, tries + 1)
  })
}

// Borra lo guardado que ya caducó y las claves de versiones anteriores (`cg.last./ruta`, `handoff:ruta`).
// Lo aprendido de la cuota también caduca: sin muestras en 30 días, el plan o los precios pudieron cambiar.
async function prune($: any) {
  const now = await $.clock.now()
  for (const k of (await $.store.keys()) as string[]) {
    if (k.startsWith('cg.last./') || k.startsWith('handoff:') || k === 'cg.ttl' || k === 'cg.ttl.votes') {
      await $.store.delete(k)
    } else if (
      k.startsWith('cg.last.') ||
      k.startsWith('cg.ho.') ||
      k.startsWith('cg.handoff.') ||
      k === RATE_KEY ||
      k.startsWith('cg.price.')
    ) {
      const v = (await $.store.get(k)) as { at?: number } | null
      if (!v || typeof v.at !== 'number' || now - v.at > KEEP_MS) await $.store.delete(k)
    }
  }
}

type Written = { ok: true; value: Handoff } | { ok: false; why: string }

const FORK_FAILURE: Record<string, string> = {
  'nothing-to-fork': 'la conversación todavía no tiene respuestas',
  'api-error': 'la API devolvió un error',
  'empty-reply': 'el modelo respondió vacío',
  aborted: 'se interrumpió',
}

// Escribe el handoff con una consulta aparte sobre la caché tibia y lo guarda en $.store y en disco.
async function writeHandoff($: any): Promise<Written> {
  // Un solo handoff a la vez: dos clics seguidos no lanzan dos consultas.
  // La marca se pone antes de cualquier espera, para que dos llamadas seguidas no pasen las dos.
  if (await read($, isWriting)) return { ok: false, why: 'ya se está escribiendo uno' }
  await update($, isWriting, () => true)
  try {
    // Se escribe para la conversación activa: si cambió sin que la mod se enterara, primero se rehace.
    await sync($)
    const id = await read($, sessionKey)
    if (!id) return { ok: false, why: 'la conversación está cambiando, prueba de nuevo en un momento' }
    // Los turnos se cuentan antes de la consulta: lo que llegue mientras tanto no queda incluido.
    const at = await read($, turns)
    const r = await $.model.fork({ prompt: HANDOFF_PROMPT })
    if (!r.isAnswered) {
      const status = r.reason === 'api-error' && r.status ? ` (${r.status})` : ''
      return { ok: false, why: `${FORK_FAILURE[r.reason] ?? r.reason}${status}` }
    }
    if (!r.text.trim()) return { ok: false, why: FORK_FAILURE['empty-reply']! }
    // La conversación cambió mientras se escribía (/clear, /resume): este handoff ya no es de la activa.
    if ((await read($, sessionKey)) !== id) return { ok: false, why: 'la conversación cambió mientras se escribía' }

    const cwd = await $.session.cwd()
    const now = await $.clock.now()
    const value: Handoff = { text: r.text.trim(), at: now, turns: at, cwd, sessionId: id, isConsumed: false }
    await $.store.set(ownKey(id), value)
    await $.store.set(folderKey(cwd), value)
    await update($, handoff, () => value)
    // La consulta leyó la caché: el reloj de vencimiento vuelve a empezar (medido en F1 de la 4.0).
    await touch($, now)
    await readCache($)
    try {
      const home = await $.env.get('HOME')
      const stamp = new Date(now).toLocaleString('es-CO', { hour12: false })
      await $.fs.write(`${home}/.claude/handoffs/${handoffFile(cwd)}`, `<!-- handoff · ${stamp} · ${cwd} -->\n\n${value.text}\n`)
    } catch {
      // La copia en disco es para leerla a mano; el handoff ya quedó guardado.
      $.ui.toast('Handoff guardado, pero no se pudo escribir su copia en ~/.claude/handoffs', { timeoutMs: 6000 })
    }

    return { ok: true, value }
  } finally {
    await update($, isWriting, () => false)
  }
}

// Para los botones y el automático: si falla, lo dice.
async function writeOrWarn($: any): Promise<Handoff | null> {
  const r = await writeHandoff($)
  if (!r.ok) $.ui.toast(`No se escribió el handoff: ${r.why}.`, { timeoutMs: 6000 })

  return r.ok ? r.value : null
}

async function consume($: any, h: Handoff) {
  // Solo se marca el de carpeta si sigue siendo este: uno más nuevo de otra conversación se respeta.
  const stored = asHandoff(await $.store.get(folderKey(h.cwd)))
  if (stored && stored.at === h.at) await $.store.set(folderKey(h.cwd), { ...stored, isConsumed: true })
  await update($, pending, () => null)
  await update($, isAttaching, () => false)
}

// El handoff con el que se limpia: si la caché está tibia y el guardado se quedó atrás (o no
// existe), lo reescribe primero, porque ahí releer el contexto sale barato.
type Fresh = { handoff: Handoff | null; why?: string }
async function freshHandoff($: any, current: Handoff | null): Promise<Fresh> {
  const status = cacheStatus(await read($, lastEnd), await loadTtl($), await $.clock.now())
  const isBehind = !current || behindOf(await read($, turns), current.turns) > 0
  if (status.kind !== 'warm' || !isBehind) return { handoff: current }

  const r = await writeHandoff($)

  return r.ok ? { handoff: r.value } : { handoff: current, why: r.why }
}

// /clear y deja el handoff listo para viajar con el próximo mensaje. Si no pudo ponerlo al día, no
// limpia: perder los últimos turnos no se decide en silencio.
async function resumeClean($: any, current: Handoff | null): Promise<{ ok: true } | { ok: false; text: string }> {
  if (isResuming) return { ok: false, text: 'Ya se está retomando.' }
  isResuming = true
  try {
    const f = await freshHandoff($, current)
    if (f.why) return { ok: false, text: `No se actualizó el handoff (${f.why}): la conversación sigue como estaba.` }
    const use = f.handoff
    if (!use) return { ok: false, text: 'No hay handoff y la caché está fría: usa Compactar.' }

    await $.command.run({ command: 'clear' })
    await update($, pending, () => use)
    await update($, isAttaching, () => true)

    return { ok: true }
  } finally {
    isResuming = false
  }
}

// Desde un botón: si no se pudo retomar, lo dice.
async function resumeOrWarn($: any, current: Handoff | null): Promise<boolean> {
  const r = await resumeClean($, current)
  if (!r.ok) $.ui.toast(r.text, { timeoutMs: 6000 })

  return r.ok
}

// Handoff automático: poco antes de que venza la caché, si hubo turnos nuevos. Se mide desde la
// última respuesta, no desde ahora: tras una recarga o un /resume la caché ya lleva rato corriendo.
async function scheduleAuto($: any) {
  // Un solo temporizador vivo: cada turno reemplaza el anterior.
  autoTimer?.cancel()
  autoTimer = null
  const end = await read($, lastEnd)
  if (!cfg.autoHandoff || end === null) return
  const ttl = await loadTtl($)
  const lead = autoLeadMs(ttl)
  const wait = Math.max(0, end + ttlMs(ttl) - lead - (await $.clock.now()))
  autoTimer = $.clock.after(wait, async () => {
    if ((await read($, owner)) !== LOAD) return
    const now = await $.clock.now()
    const status = cacheStatus(await read($, lastEnd), ttl, now)
    const h = await read($, handoff)
    const isNew = !h || behindOf(await read($, turns), h.turns) > 0
    if (
      status.kind === 'warm' &&
      status.leftMs <= lead + 5000 &&
      (await read($, tokens)) > cfg.minTokens &&
      isNew &&
      !(await read($, isBusy))
    ) {
      const done = await writeOrWarn($)
      if (done) $.ui.toast('Handoff guardado antes de que venciera la caché', { timeoutMs: 6000 })
    } else if (status.kind === 'warm' && status.leftMs > lead + 5000 && !(await read($, isBusy))) {
      // Una petición corrió el vencimiento mientras esperaba: se agenda de nuevo.
      await scheduleAuto($)
    }
  })
}

// Modelo y esfuerzo tras /effort o /model. Devuelve si el nivel salió de la respuesta del comando.
async function refreshModel($: any, command: string, args: string, output?: string): Promise<boolean> {
  try {
    const fromSession = String(await $.session.model())
    // Tras /effort el modelo no cambia: vale el resuelto por el último turno, que es la clave de modelSettings.
    const model = command === 'model' ? fromSession : (await read($, modelName)) || fromSession
    if (command === 'model') {
      await update($, modelName, () => model)
      // Cada modelo tiene su ventana y su umbral de compactación.
      await refreshCompactAt($)
    }
    const settings = await $.settings.read().catch(() => null)
    const level = effortAfterCommand({ command, args, output, model, settings })
    if (level) await update($, effortLevel, () => level)

    return Boolean(output && level)
  } catch {
    // Sin poder leerlo, el próximo turno lo corrige.
    return true
  }
}

// /effort y /model cambian lo que muestra la franja, pero turn.step no corre hasta el próximo
// mensaje: se refleja ya. Sin nivel en la respuesta (el selector de /effort puede no imprimir
// nada), la configuración puede guardarse un instante después: se vuelve a leer a los 3 s.
async function afterModelCommand($: any, e: { command: string; args: string }, output?: string) {
  const isSure = await refreshModel($, e.command, e.args, output)
  if (!isSure) $.clock.after(3000, () => refreshModel($, e.command, e.args))
}

// Muestra de % por dólar con cada lectura de la ventana de 5 h (ver quotaSample).
async function learnRate($: any, windows: readonly QuotaWindow[], usd: number | undefined, at: number) {
  const five = windows.find(w => w.kind === 'five_hour')
  if (!five?.resetsAt || typeof usd !== 'number') return
  const r = quotaSample(quotaBase, { percent: five.percentUsed, usd, at, resetsAt: five.resetsAt })
  quotaBase = r.base
  if (r.sample === null) return
  const next = addSample(asSamples(await $.store.get(RATE_KEY)), r.sample, at, RATE_KEEP)
  await $.store.set(RATE_KEY, next)
  await update($, quotaRate, () => learned(next, RATE_MIN_SAMPLES))
}

// Muestra de precio por token al cerrar un turno de un solo modelo, con lo que subió el costo de la sesión.
async function learnPrice($: any, at: number) {
  const t = turnCost
  turnCost = null
  if (!t || t.isDirty || t.usd === null || t.models.size !== 1) return
  const end = await sessionUsd($)
  if (end === null) return
  const sample = priceSample(end - t.usd, t.units)
  if (sample === null) return
  const model = [...t.models][0]!
  const next = addSample(asSamples(await $.store.get(priceKey(model))), sample, at, PRICE_KEEP)
  await $.store.set(priceKey(model), next)
  const value = learned(next, PRICE_MIN_SAMPLES)
  if (value !== null) await update($, prices, p => ({ ...p, [model]: value }))
}

// Un fallo de caché con la caché tibia: se anota en la conversación y, si nadie lo esperaba, se avisa
// con la causa que da el motor y lo que costó.
async function checkMiss($: any, before: { isWarm: boolean; causes?: string[] }, usage: any) {
  const isExpected = isRewriteExpected
  isRewriteExpected = false
  if (!before.isWarm || !isMiss(usage, cfg.minTokens)) return
  const pc = (await $.session.usage().catch(() => null))?.promptCache
  const cause = describeCauses(before.causes, pc?.lastMissCauses)
  const written = Number(usage.cache_creation_input_tokens)
  const share = await shareOf($, written)
  const miss: Miss = { at: await $.clock.now(), tokens: written, cause, share }
  await update($, misses, list => [...list, miss].slice(-20))
  if (!isExpected) {
    $.ui.toast(`La caché se reescribió (${cause}): ${formatTokens(written)} tokens${shareSuffix(share)}.`, { timeoutMs: 9000 })
  }
}

async function resend($: any, text: string) {
  bypass = true
  await $.prompt.submit({ text, asUser: true })
}

async function closeGuardian($: any) {
  await update($, guardian, () => null)
  await $.ui.close({ id: PANE })
}

export const register: Register = (on, options) => {
  cfg = {
    minTokens: Number(options.minTokens),
    softTokens: Number(options.softTokens),
    hardTokens: Number(options.hardTokens),
    quotaWarn: Number(options.quotaWarn),
    fullPercent: Number(options.fullPercent),
    longTurns: Number(options.longTurns),
    autoHandoff: Boolean(options.autoHandoff),
    showQuota: Boolean(options.showQuota),
    showModel: Boolean(options.showModel),
    weeklyDays: String(options.weeklyDays ?? 'all'),
    holidays: parseHolidays(String(options.holidays ?? '')),
  }

  // Una vez por proceso y en cada recarga de la mod; nunca tras /clear ni /resume (eso lo cubre sync).
  on('session.start', async ($, e, next) => {
    const result = await next(e)
    await update($, owner, () => LOAD)
    // Una recarga a mitad de un handoff deja la marca puesta y la carga anterior ya no la quita.
    await update($, isWriting, () => false)
    quotaBase = null
    turnCost = null
    await loadLearned($)
    const savedTtl = await $.store.get(TTL_KEY)
    if (isTtl(savedTtl)) await update($, cacheTtl, () => savedTtl)
    // El modelo antes que restore: su aviso de caché fría dice el % con el precio de este modelo.
    await update($, modelName, () => '')
    try {
      const current = String(await $.session.model())
      await update($, modelName, () => current)
    } catch {
      // Sin modelo todavía: se completa en el primer turno.
    }
    await restore($)
    await refreshCompactAt($)
    await adoptQuota($)
    await $.command.register({ name: 'guardian', description: 'Explica cómo leer la franja de caché, cuota y handoff' })
    await $.command.register({ name: 'handoff', description: 'Escribe el handoff de esta conversación ahora' })
    await $.command.register({
      name: 'retomar',
      description: 'Limpia la conversación y adjunta el handoff al próximo mensaje',
    })
    // Reloj: redibuja la franja cada minuto. El de una carga anterior se apaga al ver otro dueño.
    const clock = $.clock.every(60_000, async () => {
      if ((await read($, owner)) !== LOAD) return clock.cancel()
      await adoptQuota($)
      await update($, tick, n => n + 1)
    })
    // Segundero: solo redibuja en el último minuto de la caché (cuenta regresiva) y en el segundo en
    // que se enfría (la alerta sale sin esperar al reloj de un minuto).
    const seconds = $.clock.every(1000, async () => {
      if ((await read($, owner)) !== LOAD) return seconds.cancel()
      const end = await read($, lastEnd)
      if (end === null || (await read($, tokens)) <= cfg.minTokens) return
      const ttl = await loadTtl($)
      const s = cacheStatus(end, ttl, await $.clock.now())
      if ((s.kind === 'warm' && cacheLevel(s.leftMs, ttl) === 'last') || (s.kind === 'cold' && s.coldMs < 1000)) {
        await update($, tick, n => n + 1)
      }
    })
    await prune($)

    return result
  })

  on('session.end', async ($, e, next) => {
    // La conversación cambia sin session.start: el estado se rehace con la siguiente (sync).
    if (e.reason === 'clear' || e.reason === 'resume') {
      endedId = String(e.sessionId ?? (await read($, sessionKey)))
      await update($, sessionKey, () => '')
      await update($, lastEnd, () => null)
      await update($, handoff, () => null)
      await update($, tokens, () => 0)
      await update($, turns, () => 0)
      await update($, isTaskDone, () => false)
      await update($, recache, () => null)
      await update($, misses, () => [])
      autoTimer?.cancel()
      autoTimer = null
      isRewriteExpected = false
      warned = 0
      turnCost = null
      // Se rehace apenas el motor pase a la conversación siguiente.
      queueSync($)
    }

    return next(e)
  })

  // turn.start es solo del hilo principal (no trae agentId).
  on('turn.start', async ($, e, next) => {
    isStepAnswered = false
    await update($, isBusy, () => true)
    await update($, isTaskDone, () => false)
    turnCost = { usd: await sessionUsd($), units: 0, models: new Set(), isDirty: false }

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (e.agentId) return result

    await sync($)
    const now = await $.clock.now()
    await update($, isBusy, () => false)
    // Conteo propio, guardado por conversación: sobrevive a --continue, /resume y recargas.
    await update($, turns, prev => prev + 1)
    // Un turno que murió en un error de la API sin ninguna respuesta no renovó la caché.
    if (e.reason !== 'error' || isStepAnswered) {
      await touch($, now)
      await readCache($)
      await shareQuota($, now)
      await scheduleAuto($)
    } else {
      await remember($)
    }
    await learnPrice($, now)

    return result
  })

  // Modelo y esfuerzo del turno en curso (el motor los resuelve en cada solicitud), y el detector de
  // fallos: una petición del hilo principal que reescribe la mitad o más con la caché tibia.
  on('turn.step', async function* ($, e, next) {
    let before: { isWarm: boolean; causes?: string[] } | null = null
    if (!e.agentId) {
      await update($, modelName, () => e.model)
      await update($, effortLevel, () => (e.effort === undefined ? '' : String(e.effort)))
      const status = cacheStatus(await read($, lastEnd), await loadTtl($), await $.clock.now())
      const pc = (await $.session.usage().catch(() => null))?.promptCache
      before = { isWarm: status.kind === 'warm', causes: pc?.lastMissCauses }
    }
    const result = yield* next(e)
    if (before && result.usage) await checkMiss($, before, result.usage)
    if (!e.agentId && result.usage) isStepAnswered = true
    // Todo lo que respondió dentro del turno, subagentes incluidos, para el precio por token.
    if (turnCost && result.usage) {
      turnCost.units += usageUnits(result.usage, await loadTtl($))
      turnCost.models.add(modelKey(String(result.usage.model ?? e.model)))
    }
    if (turnCost && result.serverToolUses?.length) turnCost.isDirty = true

    return result
  })

  // Una compactación dentro del turno cobra sin pasar por turn.step: ese turno no sirve para el precio.
  on('session.compact', async ($, e, next) => {
    if (turnCost) turnCost.isDirty = true
    // La petición que sigue escribe la conversación compactada: es lo esperado, no un fallo que avisar.
    isRewriteExpected = true
    const result = await next(e)
    // /autocompact cambia el umbral; tras compactar es buen momento para releerlo.
    await refreshCompactAt($)

    return result
  })

  // Tokens y cuota llegan empujados por el motor.
  on('session.measure', async ($, e, next) => {
    const tk = e.context.tokens ?? 0
    await update($, tokens, () => tk)
    if (e.rateLimits.length > 0) {
      await update($, quota, () => e.rateLimits)
      const at = await $.clock.now()
      await update($, quotaAt, () => at)
      await shareQuota($, at)
      await learnRate($, e.rateLimits, e.cost?.usd, at)
    }
    await update($, windowSize, () => e.context.window)
    if (e.changed.includes('promptCache')) await readCache($, e.promptCache)
    if (tk < cfg.softTokens) {
      // Tras compactar o limpiar, los avisos vuelven a estar disponibles.
      warned = 0
    } else if (tk >= cfg.hardTokens && warned < 2) {
      warned = 2
      $.ui.toast(
        `${formatTokens(cfg.hardTokens)}: cada turno re-lee todo. Al cambiar de tarea, /handoff y /retomar.`,
        { timeoutMs: 8000 },
      )
    } else if (warned < 1) {
      warned = 1
      $.ui.toast(`${formatTokens(cfg.softTokens)}: buen momento para un handoff si la tarea cambia.`, {
        timeoutMs: 8000,
      })
    }

    return next(e)
  })

  // Tras un git commit con éxito y contexto grande, sugiere empezar limpio.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const result = await next(e)
    const command = String(e.command ?? '')
    if (/\bgit\s+commit\b/.test(command) && !result.isError && (await read($, tokens)) > cfg.minTokens) {
      await update($, isTaskDone, () => true)
    }

    return result
  })

  on('prompt.submit', async ($, e, next) => {
    await sync($)
    const now = await $.clock.now()
    const ttl = await loadTtl($)
    const end = await read($, lastEnd)
    const tk = await read($, tokens)
    const status = cacheStatus(end, ttl, now)
    const rt = await rewriteTokens($)

    const isCommand = isCommandText(e.text.trimStart())
    const isTyped = e.origin.kind === 'composer'

    // El handoff pendiente viaja con el próximo mensaje de verdad (un comando como /model o !ls no lo
    // gasta), pero solo si se eligió: Continuar desde ahí, Retomar limpio o /retomar. Ofrecido y no
    // elegido, el primer mensaje escrito lo da por visto: se ofrece una sola vez.
    const attach = async (event: typeof e) => {
      const h = await read($, pending)
      if (!h || isCommand) return event
      if (!(await read($, isAttaching))) {
        if (isTyped) await consume($, h)

        return event
      }

      await consume($, h)

      return {
        ...event,
        context: [
          ...(event.context ?? []),
          `Contexto de la sesión anterior (handoff, ${new Date(h.at).toLocaleString('es-CO', { hour12: false })}):\n\n${h.text}`,
        ],
      }
    }

    const isGuardable =
      isTyped &&
      !bypass &&
      !e.attachments?.length &&
      !isCommand &&
      status.kind === 'cold' &&
      tk > cfg.minTokens

    if (!isGuardable) {
      bypass = false

      return next(await attach(e))
    }

    // Guardián del regreso: retiene el mensaje y deja elegir.
    const h = fresh(await read($, handoff), now)
    const missed = h ? behindOf(await read($, turns), h.turns) : 0
    await update($, guardian, () => ({
      text: e.text,
      coldMs: status.kind === 'cold' ? status.coldMs : 0,
      tokens: rt,
      hasHandoff: Boolean(h),
      missedTurns: missed,
    }))
    const placed = await $.ui.open({ id: PANE, title: 'Caché fría', focus: true, closeOnEscape: true, rows: 9 })
    if (!placed.isPlaced) {
      // Sin panel no hay forma de elegir: el mensaje sigue su curso y no se pierde.
      await update($, guardian, () => null)
      $.ui.toast(`Caché fría: este mensaje re-cachea ${formatTokens(rt)} tokens${shareSuffix(await shareOf($, rt))} (sin panel para elegir).`, {
        timeoutMs: 8000,
      })

      return next(await attach(e))
    }

    return { drop: 'Caché fría: elige cómo continuar en el panel.' }
  })

  // Panel del guardián.
  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e, next) => {
    const g = await read($, guardian)
    if (!g) return next(e)

    const { Box, Button, Text } = $.ui.resolve(e)
    const saved = fresh(await read($, handoff), await $.clock.now())
    const share = await shareOf($, g.tokens)

    // Cuadro de diálogo de DOS (3.15.0): doble línea en el color de la caché fría. El borde suma dos
    // filas al panel (rows: 9). Lleva margen lateral y no vertical: el borde ya separa.
    return (
      <Box flexDirection="column" borderStyle="double" borderColor="error" paddingX={1}>
        <Text color="inactive">
          ○ {g.coldMs > KEEP_MS ? 'La caché está fría' : `La caché venció hace ${formatSpan(g.coldMs)}`}. Enviar así
          re-cachea {formatTokens(g.tokens)} tokens{shareSuffix(share)}.
        </Text>
        <Text dimColor>
          {g.hasHandoff
            ? `Handoff listo: retomar limpio re-cachea solo unos pocos miles de tokens.` +
              (g.missedTurns > 0 ? ` No incluye los últimos ${g.missedTurns} turnos.` : '')
            : 'No hay handoff: compactar re-lee una vez y deja el contexto liviano.'}
        </Text>
        <Text dimColor>Tu mensaje: "{g.text.length > 60 ? `${g.text.slice(0, 60)}…` : g.text}"</Text>
        <Box>
          {saved ? (
            <Button
              key="clean"
              label="Retomar limpio"
              hotkey="1"
              variant="primary"
              onPress={async () => {
                await closeGuardian($)
                if (await resumeOrWarn($, saved)) await resend($, g.text)
                else await $.prompt.fill({ text: g.text })
              }}
            />
          ) : null}
          <Button
            key="compact"
            label="Compactar y enviar"
            hotkey="2"
            variant={saved ? undefined : 'primary'}
            onPress={async () => {
              await closeGuardian($)
              await $.session.compact()
              await resend($, g.text)
            }}
          />
          <Button
            key="send"
            label="Enviar igual"
            hotkey="3"
            onPress={async () => {
              await closeGuardian($)
              await resend($, g.text)
            }}
          />
          <Button
            key="cancel"
            label="Cancelar"
            hotkey="4"
            role="dismiss"
            onPress={async () => {
              await closeGuardian($)
              await $.prompt.fill({ text: g.text })
            }}
          />
        </Box>
      </Box>
    )
  })

  // Esc sobre el panel devuelve el mensaje al prompt, sin perderlo.
  on('ui.close', { id: PANE }, async ($, e, next) => {
    const g = await read($, guardian)
    if (g) {
      await update($, guardian, () => null)
      await $.prompt.fill({ text: g.text })
    }

    return next(e)
  })

  on('command.run', { command: 'handoff' }, async ($, e, next) => {
    await sync($)
    const ttl = await loadTtl($)
    const status = cacheStatus(await read($, lastEnd), ttl, await $.clock.now())
    const r = await writeHandoff($)
    if (!r.ok) return { text: `No se escribió el handoff: ${r.why}.` }

    const warn = status.kind === 'cold' ? '\n(La caché estaba fría: esta vez costó re-leer el contexto.)' : ''
    const at = new Date(r.value.at).toLocaleTimeString('es-CO', { hour12: false })

    return { text: `${CHECK} handoff ${at}\n\n${r.value.text}${warn}` }
  })

  on('command.run', { command: 'retomar' }, async ($, e, next) => {
    await sync($)
    const saved = fresh(await read($, handoff), await $.clock.now())
    const r = await resumeClean($, saved)

    return { text: r.ok ? `${CHECK} El handoff irá con tu próximo mensaje.` : r.text.replace('usa Compactar', 'usa /compact') }
  })

  // /clear escrito a mano: conversación nueva y limpia. No actualiza el handoff (esa consulta gasta
  // tokens) ni lo ofrece después; el handoff guardado sigue disponible para la próxima sesión. Para
  // empezar con handoff están Retomar limpio y /retomar, cuyo /clear viene de la mod y lo adjunta.
  on('command.run', { command: 'clear' }, async ($, e, next) => {
    if (e.origin?.kind === 'plugin') return next(e)

    isPlainClear = true
    await update($, pending, () => null)
    await update($, isAttaching, () => false)

    return next(e)
  })

  on('command.run', { command: 'effort' }, async ($, e, next) => {
    const result = await next(e)
    await afterModelCommand($, e, result.text)

    return result
  })

  // /model reescribe la caché entera (medido): con la caché tibia y contexto grande, se avisa el costo
  // al cambiar, y el fallo de la próxima petición se anota sin repetir el aviso. /effort no la rompe
  // (medido en F1 de la 4.0), así que no avisa.
  on('command.run', { command: 'model' }, async ($, e, next) => {
    const from = String(await $.session.model().catch(() => ''))
    const result = await next(e)
    await afterModelCommand($, e, result.text)
    const to = String(await $.session.model().catch(() => ''))
    if (from && to && from !== to) {
      const status = cacheStatus(await read($, lastEnd), await loadTtl($), await $.clock.now())
      const rt = await rewriteTokens($)
      if (status.kind === 'warm' && rt > cfg.minTokens) {
        isRewriteExpected = true
        $.ui.toast(`Cambiaste de modelo: tu próximo mensaje reescribe ${formatTokens(rt)} tokens${shareSuffix(await shareOf($, rt))}.`, {
          timeoutMs: 8000,
        })
      }
    }

    return result
  })

  // /autocompact mueve el umbral. Su selector puede guardar un instante después: se relee a los 3 s.
  on('command.run', { command: 'autocompact' }, async ($, e, next) => {
    const result = await next(e)
    await refreshCompactAt($)
    $.clock.after(3000, () => refreshCompactAt($))

    return result
  })

  on('command.run', { command: 'guardian' }, async ($, e, next) => {
    const model = (await read($, modelName)) || ''
    const rate = asSamples(await $.store.get(RATE_KEY))
    const price = model ? asSamples(await $.store.get(priceKey(modelKey(model)))) : null
    const status = shareStatus({
      rateSamples: rate?.samples.length ?? 0,
      priceSamples: price?.samples.length ?? 0,
      model: model ? modelKey(model) : '',
    })

    const lines = missLines(await read($, misses), await $.clock.now())

    return { text: `${legend(cfg)}\n\n${lines}\n\n${status}` }
  })

  // Franja sobre el prompt, en dos zonas de posición fija para que nada salte de lugar:
  //   1. Cuenta (arriba): cuota de 5 h y semanal. Es contexto ambiental, cambia despacio.
  //   2. Sesión (abajo, pegada al prompt): modelo, contexto, caché, handoff, aviso y botones.
  //      Es lo que se decide antes de escribir, por eso queda junto al cursor.
  // Una pieza, un color con un solo significado; la etiqueta y las unidades van atenuadas.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)

    await read($, tick) // suscribe al reloj de un minuto
    const { Box, Button, Text } = $.ui.resolve(e)
    // Conversación cambiada y estado aún sin rehacer: no se muestran datos de la anterior.
    const id = await $.session.id().catch(() => null)
    const isStale = id !== null && String(id) !== (await read($, sessionKey))
    if (isStale) queueSync($)
    const now = await $.clock.now()
    const ttl = await loadTtl($)
    const end = isStale ? null : await read($, lastEnd)
    const tk = isStale ? 0 : await read($, tokens)
    const win = contextLimit(await read($, windowSize), await read($, compactAt))
    const busy = Boolean(e.props.isWorking) || (await read($, isBusy))
    const saved = isStale ? null : fresh(await read($, handoff), now)
    const savedAt = saved ? formatClock(saved.at, now) : ''
    const pend = await read($, pending)
    const writing = await read($, isWriting)
    const attaching = await read($, isAttaching)
    const taskDone = await read($, isTaskDone)
    const turnsNow = await read($, turns)
    const model = cfg.showModel ? await read($, modelName) : ''
    const effort = cfg.showModel ? await read($, effortLevel) : ''
    const status = cacheStatus(end, ttl, now)
    const big = tk > cfg.minTokens
    const behind = saved ? behindOf(turnsNow, saved.turns) : 0
    const isWide = Number(e.props.bodyColumns ?? 80) >= 100
    const hint = big
      ? contextHint({
          tokens: tk,
          window: win,
          soft: cfg.softTokens,
          fullPercent: cfg.fullPercent,
          taskDone,
          turnsSinceHandoff: saved ? behind : turnsNow,
          longTurns: cfg.longTurns,
        })
      : null
    // La alerta escala con la urgencia y solo con costo real (contexto sobre minTokens, sin turno en curso).
    const level = status.kind === 'warm' ? cacheLevel(status.leftMs, ttl) : null
    const isCold = big && !busy && status.kind === 'cold'
    const isLast = big && !busy && level === 'last'

    // Separador de piezas: `│` atenuado. La marca de la barra es `▼`, que no compite con él.
    // En la terminal va con un espacio a cada lado: las reglas de las zonas ya separan las filas.
    const isTerminal = e.surface === 'terminal'
    const sepText = isTerminal ? ' │ ' : '  │  '
    const sep = (k: string) => (
      <Text key={k} dimColor>
        {sepText}
      </Text>
    )
    const columns = Number(e.props.bodyColumns ?? 80)

    // Título de zona del look retro: "── CUOTA ── ". Con la caché fría se atenúa como el resto.
    const zone = (which: keyof typeof ZONE_PREFIX) => {
      const [lead, title, tail] = ZONE_PREFIX[which]
      return (
        <Text key={`z-${which}`}>
          <Text dimColor>{lead}</Text>
          <Text bold={!isCold} color={isCold ? undefined : 'claude'} dimColor={isCold}>
            {title}
          </Text>
          <Text dimColor>{tail}</Text>
        </Text>
      )
    }
    const indent = <Text key="z-indent">{' '.repeat(ZONE_PREFIX_CELLS)}</Text>

    // ── Zona 1: cuota ──
    // El % es el de la última respuesta: session.measure solo se dispara si una ventana se mueve un
    // punto entero, así que la frescura la da la última respuesta, no la última medición.
    const measuredAt = Math.max(await read($, quotaAt), end ?? 0)
    const windows = (cfg.showQuota ? await read($, quota) : []).filter(w => WINDOWS[w.kind] && w.resetsAt)
    // Fuera de la terminal la letra no es de ancho fijo: "5h" y "sem" ocupan distinto y las barras no
    // arrancaban en el mismo punto. Ahí las etiquetas van en una columna aparte y las barras siempre
    // apiladas, para compararlas de un vistazo.
    const isJoined = isTerminal && columns >= JOIN_COLUMNS
    const quotaParts = windows.map(w => {
      const spec = WINDOWS[w.kind]!
      const label = isJoined || !isTerminal ? spec.label.trim() : spec.label
      const workdays = w.kind === 'seven_day' && cfg.weeklyDays === 'workdays' ? { holidays: cfg.holidays } : null
      const v = quotaView(w.percentUsed, Date.parse(w.resetsAt!), spec.ms, now, measuredAt, cfg.quotaWarn, workdays)
      if (v.kind === 'renewed') {
        return { key: w.kind, label, body: <Text key={`${w.kind}b`} dimColor>renovada</Text> }
      }
      const tone = PACE_COLOR[v.tone]
      const outlook = formatOutlook(v.projected, v.dryMs, v.isFloor)
      const runs = barRuns(v.real, v.ideal, isJoined ? 10 : 12)
      const pct = `${padPercent(v.real).trim()}%`
      const left = ` · ↻ ${formatShort(v.leftMs)}`

      return {
        key: w.kind,
        label,
        body: (
        <Text key={`${w.kind}b`}>
          {runs.map((run, i) =>
            // La barra es el tiempo, en el color de acento (el mismo del avance de un sprint), y la
            // marca `▼` el consumo, en el color del ritmo. Fuera de la terminal el tiempo va neutro.
            run.kind === 'fill' ? (
              <Text key={String(i)} color={isTerminal ? 'claude' : undefined}>
                {run.text}
              </Text>
            ) : run.kind === 'mark' ? (
              <Text key={String(i)} color={tone} bold>
                {run.text}
              </Text>
            ) : (
              <Text key={String(i)} dimColor>
                {run.text}
              </Text>
            ),
          )}
          <Text> </Text>
          {v.isStale ? <Text dimColor>~</Text> : null}
          <Text>{pct}</Text>
          <Text dimColor> → </Text>
          <Text color={tone}>{outlook}</Text>
          <Text dimColor>{left}</Text>
        </Text>
        ),
      }
    })
    // En la terminal, etiqueta y barra en el mismo texto (ancho fijo: "5h " ya alinea con "sem").
    const quotaPiece = (q: (typeof quotaParts)[number]) => (
      <Text key={q.key}>
        <Text dimColor>{q.label} </Text>
        {q.body}
      </Text>
    )
    const QUOTA_JOIN = ' ─ '
    const quotaRows =
      quotaParts.length === 0
        ? []
        : !isTerminal
          ? [
              <Box key="quota" columnGap={1}>
                <Box flexDirection="column" flexShrink={0}>
                  {quotaParts.map(q => (
                    <Text key={`${q.key}l`} dimColor>
                      {q.label}
                    </Text>
                  ))}
                </Box>
                <Box flexDirection="column">{quotaParts.map(q => q.body)}</Box>
              </Box>,
            ]
          : isJoined
            ? [
                <Box key="quota">
                  <Text wrap="truncate-end">
                    {zone('quota')}
                    {quotaParts.flatMap((q, i) =>
                      i > 0
                        ? [
                            <Text key={`qs${i}`} dimColor>
                              {QUOTA_JOIN}
                            </Text>,
                            quotaPiece(q),
                          ]
                        : [quotaPiece(q)],
                    )}
                  </Text>
                </Box>,
              ]
            : quotaParts.map((q, i) => (
                <Box key={`quota${i}`}>
                  <Text wrap="truncate-end">
                    {i === 0 ? zone('quota') : indent}
                    {quotaPiece(q)}
                  </Text>
                </Box>
              ))

    // ── Zona 2: sesión ──
    const info: any[] = []
    const add = (el: any) => info.push(el)
    if (model || effort) {
      add(
        <Text key="model" dimColor={isCold || !isHighEffort(effort)}>
          <Text dimColor>{model ? formatModel(model) : ''}</Text>
          {model && effort ? <Text dimColor> · </Text> : null}
          {effort ? (
            <Text color={isHighEffort(effort) && !isCold ? 'warning' : undefined} dimColor={isCold || !isHighEffort(effort)}>
              {effort}
            </Text>
          ) : null}
        </Text>,
      )
    }
    if (tk > 0) {
      // Con la caché fría todo lo demás se atenúa: el único color de la línea es el de la alerta.
      const ctxColor = isCold ? undefined : hint?.kind === 'full' ? 'error' : hint?.kind === 'heavy' ? 'warning' : undefined
      const amount = win > 0 ? `${formatTokens(tk)}/${formatTokens(win)}` : formatTokens(tk)
      const ctxPct = win > 0 ? ` ${Math.round((tk / win) * 100)}%` : ''
      add(
        <Text key="ctx">
          <Text color={ctxColor} dimColor={isCold}>{amount}</Text>
          {ctxPct ? <Text color={ctxColor} dimColor={!ctxColor}>{ctxPct}</Text> : null}
        </Text>,
      )
    }
    if (big) {
      // El círculo se vacía con la vida de la caché (● ◕ ◑ ◔ ○); en el último minuto, pastilla con segundos.
      const cache = busy
        ? { dot: '●', color: 'suggestion', text: 'caché en uso' }
        : status.kind === 'warm'
          ? { dot: cacheGlyph(status.leftMs, ttl), color: level === 'calm' ? 'success' : 'warning', text: `caché vence en ${formatShort(status.leftMs)}` }
          : status.kind === 'cold'
            ? { dot: '○', color: 'error', text: status.coldMs > KEEP_MS ? 'caché fría' : `caché fría hace ${formatShort(status.coldMs)}` }
            : null
      if (isLast && status.kind === 'warm') {
        const pill = ` VENCE EN ${formatSeconds(status.leftMs)} `
        add(
          <Text key="cache" backgroundColor="yellow" color="black" bold>
            {pill}
          </Text>,
        )
      } else if (cache) {
        // Escribir el handoff consulta la conversación y eso renueva la caché: sin decirlo, el plazo
        // parece saltar hacia atrás con la sesión quieta.
        const isRenewed = !busy && status.kind === 'warm' && saved !== null && end === saved.at
        const renewed = isRenewed ? (isWide ? ' · renovada por el handoff' : ' · por handoff') : ''
        add(
          <Text key="cache">
            <Text color={cache.color} bold={isCold}>
              {cache.dot} {cache.text}
            </Text>
            {renewed ? <Text dimColor>{renewed}</Text> : null}
          </Text>,
        )
      }
    }
    if (writing) {
      add(
        <Text key="ho" dimColor>
          ◌ escribiendo handoff…
        </Text>,
      )
    } else if (saved && big) {
      add(
        <Text key="ho">
          <Text color={isCold ? undefined : 'success'} dimColor={isCold}>{CHECK}</Text>
          <Text dimColor> handoff {savedAt}</Text>
          {behind > 0 ? <Text color={isCold ? undefined : 'warning'} dimColor={isCold}> +{behind}</Text> : null}
        </Text>,
      )
    }
    if (hint && hint.kind !== 'heavy') {
      add(
        <Text key="hint" color={isCold ? undefined : 'warning'} dimColor={isCold}>
          {hint.text}
        </Text>,
      )
    }

    // Botones: solo con algo que decidir.
    const buttons = []
    if (!busy && big) {
      if (status.kind === 'warm') {
        // Handoff: sin uno, cuando hay un aviso; con uno, apenas le falte un turno. Ofrecerlo no
        // cuesta nada y con la caché tibia escribirlo es lo más barato que va a salir.
        const needsHandoff = saved ? behind > 0 : Boolean(hint)
        if (!writing && needsHandoff) {
          buttons.push(
            <Button
              key="handoff"
              label={saved ? 'Actualizar handoff' : 'Handoff ahora'}
              hotkey="h"
              variant={isLast ? 'primary' : undefined}
              onPress={() => void writeOrWarn($)}
            />,
          )
        }
      }
      // Una sola regla y un solo botón para los dos estados de la caché.
      const showClean = status.kind === 'warm' ? showResumeWarm(hint, Boolean(saved), behind) : status.kind === 'cold' && Boolean(saved)
      if (showClean) {
        buttons.push(
          <Button
            key="clean"
            label="Retomar limpio"
            hotkey="r"
            variant={isCold ? 'primary' : undefined}
            onPress={() => void resumeOrWarn($, saved)}
          />,
        )
      }
      if (status.kind === 'cold') {
        buttons.push(
          <Button
            key="compact"
            label="Compactar"
            hotkey="c"
            variant={showClean ? undefined : 'primary'}
            onPress={() => void $.session.compact()}
          />,
        )
      }
    }

    // Conversación vacía con handoff pendiente: ocupa la zona de sesión, que aún no tiene datos.
    const offer = tk === 0 && pend && !attaching
    if (offer) {
      const offerText = `◆ handoff de esta carpeta, de hace ${formatShort(now - pend.at)}`
      add(
        <Text key="offer" color="suggestion">
          {offerText}
        </Text>,
      )
      buttons.push(
        <Button key="resume" label="Continuar desde ahí" hotkey="r" onPress={() => update($, isAttaching, () => true)} />,
        <Button key="drop" label="Descartar" hotkey="x" onPress={() => consume($, pend)} />,
      )
    }
    if (attaching) {
      add(
        <Text key="attach" color="success">
          {CHECK} el handoff irá con tu próximo mensaje
        </Text>,
      )
    }

    if (quotaRows.length === 0 && info.length === 0 && buttons.length === 0) return next(e)

    // Caché fría con contexto grande: una línea propia que dice el costo. Llega casi siempre mientras no
    // estás, así que la línea extra no mueve nada que estés leyendo.
    // Con el % aprendido, el costo va primero: es lo que se decide, y la línea se corta por el final.
    const rt = isStale ? tk : ((await read($, recache)) ?? tk)
    const share = isCold ? await shareOf($, rt) : null
    const banner = isCold ? (
      <Box key="banner">
        <Text backgroundColor="red" color="black" bold wrap={e.surface === 'terminal' ? 'truncate-end' : 'wrap'}>
          {share === null
            ? ` ▲ Tu próximo mensaje reescribe ${formatTokens(rt)} tokens de contexto a precio completo `
            : ` ▲ Tu próximo mensaje cuesta ${formatShare(share)} de tu 5h: reescribe ${formatTokens(rt)} tokens de contexto `}
        </Text>
      </Box>
    ) : null

    // En la app de escritorio y el móvil el texto y los botones se miden en píxeles, no en celdas: la
    // fila calculada para la terminal no cabe y los botones se salían por la derecha. Ahí los botones
    // van en su propia fila, debajo de los datos, y los datos pasan a la línea siguiente si no caben.
    const pieces = info.flatMap((p, i) => (i > 0 ? [sep(`ss${i}`), p] : [p]))

    // Una línea en blanco arriba separa la franja del transcript (respuestas, avisos del motor).
    if (!isTerminal) {
      return (
        <Box flexDirection="column" marginTop={1}>
          {quotaRows}
          {banner}
          {info.length > 0 ? (
            <Box key="session">
              <Text wrap="wrap">{pieces}</Text>
            </Box>
          ) : null}
          {buttons.length > 0 ? (
            <Box key="buttons" flexWrap="wrap" columnGap={1} rowGap={1} marginTop={1}>
              {buttons}
            </Box>
          ) : null}
        </Box>
      )
    }

    return (
      <Box flexDirection="column" marginTop={1}>
        {quotaRows}
        {banner}
        {info.length > 0 || buttons.length > 0 ? (
          <Box key="session" justifyContent="space-between" columnGap={2}>
            <Box flexShrink={1}>
              <Text wrap="truncate-end">
                {zone('session')}
                {pieces}
              </Text>
            </Box>
            {buttons.length > 0 ? (
              <Box flexShrink={0} columnGap={1}>
                {buttons}
              </Box>
            ) : null}
          </Box>
        ) : null}
      </Box>
    )
  })
}
