import { expect, test } from 'claude-code/testing'

import {
  workMs,
  workIdealPercent,
  workDryMs,
  parseHolidays,
  cacheGlyph,
  compactLimitOf,
  contextLimit,
  cacheLevel,
  cacheStatus,
  formatSeconds,
  contextHint,
  effortAfterCommand,
  formatModel,
  formatOutlook,
  dryMs,
  formatSpan,
  formatTokens,
  handoffFile,
  showResumeWarm,
  idealPercent,
  clockStartOf,
  describeCauses,
  isMiss,
  missLines,
  paceOf,
  quotaView,
  barRuns,
  formatShort,
  padPercent,
  projectedPercent,
  minIdealFor,
  WEEKLY_MIN_IDEAL,
  quotaBar,
  behindOf,
  formatClock,
  hasHistory,
  isCommandText,
} from '../hooks/logic'

const MIN = 60_000
const HOUR = 60 * MIN

test('el ideal avanza lineal con el tiempo transcurrido de la ventana', () => {
  const now = 1_000_000_000
  expect(idealPercent(now + 5 * HOUR, 5 * HOUR, now)).toBe(0)
  expect(idealPercent(now + 2.5 * HOUR, 5 * HOUR, now)).toBe(50)
  expect(idealPercent(now, 5 * HOUR, now)).toBe(100)
  // Fuera de la ventana se acota a 0..100.
  expect(idealPercent(now + 6 * HOUR, 5 * HOUR, now)).toBe(0)
  expect(idealPercent(now - HOUR, 5 * HOUR, now)).toBe(100)
})

test('la proyección al renovar sale del % real y del ideal', () => {
  expect(Math.round(projectedPercent(19, 24))).toBe(79)
  expect(projectedPercent(50, 50)).toBe(100)
  // En el primer 5 % de la ventana el denominador tiene piso: 3 % a 4 % del tiempo da 60 %, no 75 %.
  expect(projectedPercent(3, 4)).toBe(60)
  // La semanal tiene piso de 20 %: 11 % a 5 % del tiempo da 55 %, igual que a 20 %.
  expect(Math.round(projectedPercent(11, 5.1, WEEKLY_MIN_IDEAL))).toBe(55)
  expect(Math.round(projectedPercent(11, 20, WEEKLY_MIN_IDEAL))).toBe(55)
  // Recién renovada (ideal 0) no divide por cero.
  expect(projectedPercent(2, 0, WEEKLY_MIN_IDEAL)).toBe(10)
})

test('al inicio de la semana la proyección es una cota inferior, no un silencio', () => {
  const H = 3_600_000
  const WEEK = 7 * 24 * H
  const now = 1_000 * H
  // Ráfaga: 11 % a las 9 h de la semana da ≥55 %, en verde (antes de 3.9.0 daba −3d 18h).
  const rafaga = quotaView(11, now + WEEK - 9 * H, WEEK, now, now, 90)
  expect(rafaga.kind === 'live' && Math.round(rafaga.projected)).toBe(55)
  expect(rafaga.kind === 'live' && rafaga.isFloor).toBe(true)
  expect(rafaga.kind === 'live' && rafaga.tone).toBe('holgado')
  expect(rafaga.kind === 'live' && formatOutlook(rafaga.projected, rafaga.dryMs, rafaga.isFloor)).toBe('≥55%')
  // Consumo alto: 50 % a las 30 h de la semana. En 3.9.0 quedaba verde y sin flecha; ahora ≥250 %, rojo.
  const alto = quotaView(50, now + WEEK - 30 * H, WEEK, now, now, 90)
  expect(alto.kind === 'live' && alto.tone).toBe('excede')
  expect(alto.kind === 'live' && formatOutlook(alto.projected, alto.dryMs, alto.isFloor)).toBe('sin cuota ≥4d 4h')
  // Pasado el 20 %, la regla de tres es la de siempre: 11 % a 34 h da 54 %, sin piso.
  const firme = quotaView(11, now + WEEK - 34 * H, WEEK, now, now, 90)
  expect(firme.kind === 'live' && Math.round(firme.projected)).toBe(54)
  expect(firme.kind === 'live' && firme.isFloor).toBe(false)
  // Con 25 % a 34 h de la semana se proyecta 124 %: −1d 8h, en rojo.
  const alerta = quotaView(25, now + WEEK - 34 * H, WEEK, now, now, 90)
  expect(alerta.kind === 'live' && alerta.tone).toBe('excede')
  expect(alerta.kind === 'live' && formatShort(alerta.dryMs ?? 0)).toBe('1d 8h')
  expect(minIdealFor(5 * H)).toBe(5)
  expect(minIdealFor(WEEK)).toBe(20)
})

test('con déficit, la flecha dice cuánto tiempo quedarías sin cuota', () => {
  const H = 3_600_000
  const WEEK = 7 * 24 * H
  // 135 % en la semanal: te quedas ~1d 19h sin cuota (la del ejemplo de la ayuda).
  expect(formatShort(dryMs(135, WEEK))).toBe('1d 19h')
  expect(Math.round(dryMs(280, WEEK) / H)).toBe(108)
  expect(dryMs(100, WEEK)).toBe(0)
  expect(dryMs(40, WEEK)).toBe(0)
  expect(formatOutlook(79.2, null)).toBe('79%')
  expect(formatOutlook(135, dryMs(135, WEEK))).toBe('sin cuota 1d 19h')
  // Sin tope: 450 % ya no es ">200", es tiempo.
  expect(formatOutlook(450, dryMs(450, 5 * H))).toBe('sin cuota 3h 53m')
})

test('el déficit de ruido sigue en % y amarillo; agotada, el déficit es lo que falta', () => {
  const H = 3_600_000
  const now = 100 * H
  // 18 % a 54 min de una ventana de 5 h: 101 %, ~3 min secos, por debajo del umbral.
  const justo = quotaView(18, now + 5 * H - 54 * 60_000, 5 * H, now, now, 90)
  expect(justo.kind === 'live' && justo.dryMs).toBeNull()
  expect(justo.kind === 'live' && justo.tone).toBe('cerca')
  // 60 % a las 2 h: 150 %, 1h 40m sin cuota.
  const corto = quotaView(60, now + 3 * H, 5 * H, now, now, 90)
  expect(corto.kind === 'live' && corto.tone).toBe('excede')
  expect(corto.kind === 'live' && formatShort(corto.dryMs ?? 0)).toBe('1h 40m')
  // Agotada: coincide con el tiempo al reinicio, incluso antes de que haya proyección.
  const agotada = quotaView(100, now + 2 * H, 7 * 24 * H, now, now, 90)
  expect(agotada.kind === 'live' && agotada.dryMs).toBe(2 * H)
  const temprana = quotaView(100, now + 4.9 * H, 5 * H, now, now, 90)
  expect(temprana.kind === 'live' && temprana.isFloor).toBe(true)
  expect(temprana.kind === 'live' && temprana.dryMs).toBe(4.9 * H)
  expect(temprana.kind === 'live' && temprana.tone).toBe('excede')
})

test('el color sigue la proyección: holgura, cerca del límite o sin cuota', () => {
  expect(paceOf(19, 79, 80)).toBe('holgado')
  expect(paceOf(40, 80, 80)).toBe('cerca')
  expect(paceOf(60, 100, 80)).toBe('cerca')
  // Hasta un déficit del 5 % de la ventana (≈105 %) es ruido: amarillo, no rojo.
  expect(paceOf(60, 101, 80)).toBe('cerca')
  expect(paceOf(60, 105, 80)).toBe('cerca')
  expect(paceOf(60, 106, 80)).toBe('excede')
  // Sin proyección usa el % real.
  expect(paceOf(30, null, 80)).toBe('holgado')
  expect(paceOf(90, null, 80)).toBe('cerca')
})

test('la barra rellena hasta el ideal y el punto marca el real', () => {
  const bar = quotaBar(25, 50, 12)
  expect(bar.length).toBe(13)
  expect(bar[3]).toBe('▼')
  expect(bar.startsWith('━━━')).toBe(true)
  expect(bar.endsWith('─')).toBe(true)
  // Al 100 % el punto queda al final, después de la última celda.
  expect(quotaBar(100, 0, 12)[12]).toBe('▼')
  // El punto va entre celdas: una diferencia menor a una celda sigue viéndose.
  expect(quotaBar(23.8, 30, 10)).toBe('━━▼━───────')
  // Vas adelantado: el punto queda más allá del final de la barra.
  expect(quotaBar(50, 20, 10)).toBe('━━───▼─────')
})

test('el reloj de caché distingue tibia de fría', () => {
  expect(cacheStatus(null, '1h', 0)).toEqual({ kind: 'empty' })
  expect(cacheStatus(0, '1h', 10 * MIN)).toEqual({ kind: 'warm', leftMs: 50 * MIN })
  expect(cacheStatus(0, '5m', 2 * HOUR)).toEqual({ kind: 'cold', coldMs: 2 * HOUR - 5 * MIN })
})

test('el inicio del reloj sale del vencimiento del motor', () => {
  expect(clockStartOf({ expiresAt: 2 * HOUR, ttl: '1h' })).toBe(HOUR)
  expect(clockStartOf({ expiresAt: 10 * MIN, ttl: '5m' })).toBe(5 * MIN)
  // Sin vencimiento (nada en caché) o sin dato del motor: no hay inicio.
  expect(clockStartOf({ ttl: '1h' })).toBeNull()
  expect(clockStartOf(null)).toBeNull()
})

const use = (written: number, read: number) => ({
  input_tokens: 10,
  output_tokens: 100,
  cache_read_input_tokens: read,
  cache_creation_input_tokens: written,
})

test('un fallo reescribe la mitad o más de una entrada grande', () => {
  // Un vencimiento real reescribe del 60 al 80 %: el comienzo del prompt sigue en caché.
  expect(isMiss(use(70_000, 30_000), 40_000)).toBe(true)
  expect(isMiss(use(1_500, 98_000), 40_000)).toBe(false)
  // Zona gris (30 a 50 %): no se afirma.
  expect(isMiss(use(40_000, 60_000), 40_000)).toBe(false)
  // Contexto chico: no cuesta como para avisar.
  expect(isMiss(use(20_000, 5_000), 40_000)).toBe(false)
})

test('la causa del fallo sale del motor, salvo que no haya cambiado', () => {
  expect(describeCauses(undefined, ['model_changed', 'effort_changed'])).toBe('cambio de modelo, cambio de esfuerzo')
  expect(describeCauses(['ttl_expired_1h'], ['tools_changed'])).toBe('cambiaron las herramientas')
  // La lista no se borra tras un acierto: igual que antes puede ser la de un fallo anterior.
  expect(describeCauses(['model_changed'], ['model_changed'])).toBe('causa no informada')
  expect(describeCauses(['model_changed'], undefined)).toBe('causa no informada')
  // Una causa nueva que el mod no conoce se muestra tal cual.
  expect(describeCauses(undefined, ['algo_nuevo'])).toBe('algo_nuevo')
})

test('/guardian lista los fallos con su costo', () => {
  expect(missLines([], 0)).toBe('Fallos de caché en esta conversación: ninguno.')
  const text = missLines([{ at: 0, tokens: 113_000, cause: 'cambio de modelo', share: 5.2 }], 0)
  expect(text).toMatch(/\(1\)/)
  expect(text).toMatch(/cambio de modelo · 113k tokens \(≈5% de tu 5h\)/)
})

test('formatea tiempos y la ruta del handoff', () => {
  expect(padPercent(3)).toBe('  3')
  expect(padPercent(17.6)).toBe(' 18')
  expect(padPercent(100)).toBe('100')
  expect(formatSpan(42 * MIN)).toBe('42 min')
  expect(formatSpan(130 * MIN)).toBe('2 h 10 min')
  expect(formatSpan((3 * 24 + 4) * HOUR)).toBe('3 d 4 h')
  expect(handoffFile('/Users/ahenaol/Downloads')).toBe('Users-ahenaol-Downloads.md')
})

test('formatea tokens, ventana y modelo', () => {
  expect(formatTokens(221_000)).toBe('221k')
  expect(formatTokens(1_000_000)).toBe('1M')
  expect(formatTokens(1_500_000)).toBe('1.5M')
  expect(formatModel('claude-fable-5-1')).toBe('fable-5-1')
  expect(formatModel('claude-haiku-4-5-20251001')).toBe('haiku-4-5')
})

test('el aviso de cierre de tarea funciona con y sin git', () => {
  const base = {
    tokens: 60_000,
    window: 1_000_000,
    soft: 100_000,
    fullPercent: 70,
    taskDone: false,
    turnsSinceHandoff: 0,
    longTurns: 30,
  }
  expect(contextHint(base)).toBeNull()
  // Ventana casi llena: prioridad máxima.
  expect(contextHint({ ...base, tokens: 720_000 })?.kind).toBe('full')
  expect(contextHint({ ...base, tokens: 120_000 })?.kind).toBe('heavy')
  // Un commit sugiere tarea nueva, pero no es necesario: sin git, las sesiones largas la sugieren.
  expect(contextHint({ ...base, taskDone: true })?.kind).toBe('task')
  expect(contextHint({ ...base, turnsSinceHandoff: 30 })?.kind).toBe('long')
  // Sin tamaño de ventana conocido no se evalúa el porcentaje.
  expect(contextHint({ ...base, window: 0, tokens: 720_000 })?.kind).toBe('heavy')
})

test('la cuota no muestra datos viejos: ventana renovada y lectura vieja', () => {
  const H = 3_600_000
  const now = 10 * H
  expect(quotaView(40, now - 1, 5 * H, now, now, 80)).toEqual({ kind: 'renewed' })
  const fresh = quotaView(40, now + 2.5 * H, 5 * H, now, now - 60_000, 80)
  expect(fresh.kind === 'live' && fresh.isStale).toBe(false)
  expect(fresh.kind === 'live' && Math.round(fresh.projected)).toBe(80)
  const old = quotaView(40, now + 2.5 * H, 5 * H, now, now - 20 * 60_000, 80)
  expect(old.kind === 'live' && old.isStale).toBe(true)
})

test('la barra se parte en tramos y el tiempo corto es compacto', () => {
  expect(barRuns(25, 50, 12).map(r => r.kind)).toEqual(['fill', 'mark', 'fill', 'rest'])
  expect(barRuns(0, 0, 4)).toEqual([{ kind: 'mark', text: '▼' }, { kind: 'rest', text: '────' }])
  expect(formatShort(42 * 60_000)).toBe('42m')
  expect(formatShort(202 * 60_000)).toBe('3h 22m')
  expect(formatShort((5 * 24 + 17) * 3_600_000)).toBe('5d 17h')
})

test('Retomar limpio con caché tibia solo con algo que decidir', () => {
  const heavy = { kind: 'heavy' as const, text: '' }
  const task = { kind: 'task' as const, text: '' }
  expect(showResumeWarm(null, false, 0)).toBe(false)
  expect(showResumeWarm(task, false, 0)).toBe(true)
  expect(showResumeWarm(heavy, false, 0)).toBe(true)
  expect(showResumeWarm(heavy, true, 7)).toBe(true)
  expect(showResumeWarm(null, true, 0)).toBe(true)
  expect(showResumeWarm(null, true, 1)).toBe(false)
})

test('el esfuerzo se refleja apenas termina /effort o /model', () => {
  const settings = { effortLevel: 'medium', modelSettings: { 'claude-opus-5-5': { effortLevel: 'high' } } }
  const base = { command: 'effort', args: '', model: 'claude-opus-5-5', settings }
  // Lo que respondió el comando manda sobre todo lo demás.
  expect(effortAfterCommand({ ...base, args: 'low', output: 'Set effort level to xhigh (saved as your default)' })).toBe('xhigh')
  // Sin respuesta, lo escrito tras /effort.
  expect(effortAfterCommand({ ...base, args: ' MAX ' })).toBe('max')
  // Sin ninguno de los dos (el selector), la configuración del modelo antes que la general.
  expect(effortAfterCommand(base)).toBe('high')
  expect(effortAfterCommand({ ...base, model: 'claude-sonnet-5-5' })).toBe('medium')
  // Tras /model, sus argumentos no son un nivel.
  expect(effortAfterCommand({ ...base, command: 'model', args: 'high', model: 'otro', settings: null })).toBe(null)
  expect(effortAfterCommand({ ...base, args: 'auto', settings: { effortLevel: 'turbo' } })).toBe(null)
})

test('handoff: hora con fecha si no es de hoy, atraso y comandos frente a mensajes', () => {
  const now = new Date(2026, 9, 8, 15, 40).getTime()
  expect(formatClock(new Date(2026, 9, 8, 9, 5).getTime(), now)).toBe('09:05')
  expect(formatClock(new Date(2026, 9, 6, 15, 36).getTime(), now)).toBe('06/10 15:36')
  expect(behindOf(7, 4)).toBe(3)
  expect(behindOf(7, 7)).toBe(0)
  // Conteo por debajo del del handoff: no se da por al día.
  expect(behindOf(3, 20)).toBe(3)
  expect(behindOf(0, 5)).toBe(1)
  expect(isCommandText('/model opus')).toBe(true)
  expect(isCommandText('/plugin:cmd')).toBe(true)
  expect(isCommandText('!ls -la')).toBe(true)
  expect(isCommandText('/Users/yo/notas.md revisa')).toBe(false)
  expect(isCommandText('hola /model')).toBe(false)
  expect(hasHistory([{ role: 'user' }])).toBe(false)
  expect(hasHistory([{ role: 'user' }, { role: 'assistant' }])).toBe(true)
})

// La alerta escala con la urgencia; con TTL de 5 min los umbrales se acotan para no vivir en amarillo.
test('nivel de la caché, reloj que se vacía y cuenta regresiva', () => {
  const MIN = 60_000
  expect(cacheLevel(42 * MIN, '1h')).toBe('calm')
  expect(cacheLevel(5 * MIN, '1h')).toBe('soon')
  expect(cacheLevel(60_000, '1h')).toBe('last')
  expect(cacheLevel(3 * MIN, '5m')).toBe('calm')
  expect(cacheLevel(70_000, '5m')).toBe('soon')
  expect(cacheLevel(30_000, '5m')).toBe('last')
  expect([55, 40, 20, 5].map(m => cacheGlyph(m * MIN, '1h')).join('')).toBe('●◕◑◔')
  expect(formatSeconds(48_000)).toBe('0:48')
  expect(formatSeconds(60_000)).toBe('1:00')
  expect(formatSeconds(-5)).toBe('0:00')
})

// El contexto se mide contra el umbral de compactación automática cuando es menor que la ventana.
test('contextLimit prefiere el umbral de compactación', () => {
  expect(compactLimitOf({ autoCompactThreshold: 400_000, isAutoCompactEnabled: true })).toBe(400_000)
  expect(compactLimitOf({ autoCompactThreshold: 400_000, isAutoCompactEnabled: false })).toBe(0)
  expect(compactLimitOf({ isAutoCompactEnabled: true })).toBe(0)
  expect(compactLimitOf(null)).toBe(0)
  expect(contextLimit(1_000_000, 400_000)).toBe(400_000)
  expect(contextLimit(1_000_000, 0)).toBe(1_000_000)
  expect(contextLimit(200_000, 400_000)).toBe(200_000)
  expect(contextLimit(0, 400_000)).toBe(400_000)
  // Al 85 % de 400k (340k) ya es rojo; antes, con la ventana de 1M, no lo sería.
  const hint = { soft: 100_000, fullPercent: 85, taskDone: false, turnsSinceHandoff: 0, longTurns: 30 }
  expect(contextHint({ ...hint, tokens: 345_000, window: contextLimit(1_000_000, 400_000) })?.kind).toBe('full')
  expect(contextHint({ ...hint, tokens: 345_000, window: 1_000_000 })?.kind).toBe('heavy')
})

// ── Semanal en días hábiles ──
// Fechas en hora local, como las corta el mod. Semana de prueba: del jueves 17/12/2026 a las 10:00
// al jueves 24/12/2026 a las 10:00, con el viernes 18 como festivo.
const at = (d: number, h = 0) => new Date(2026, 11, d, h).getTime()
const W = 7 * 24 * 3_600_000
const sinFestivos = { holidays: new Set<string>() }
const conFestivo = { holidays: parseHolidays('2026-12-18, 2027-01-01; basura') }

test('parseHolidays toma solo fechas AAAA-MM-DD', () => {
  expect([...conFestivo.holidays]).toEqual(['2026-12-18', '2027-01-01'])
})

test('el fin de semana no cuenta como tiempo hábil', () => {
  // Del viernes 18 a las 00:00 al lunes 21 a las 00:00: solo el viernes.
  expect(workMs(at(18), at(21), sinFestivos)).toBe(24 * 3_600_000)
  expect(workMs(at(18), at(21), conFestivo)).toBe(0)
})

test('el ideal semanal en días hábiles no sube el fin de semana', () => {
  const reset = at(24, 10)
  const sabado = workIdealPercent(reset, W, at(19, 12), sinFestivos)
  const domingo = workIdealPercent(reset, W, at(20, 23), sinFestivos)
  expect(sabado).toBe(domingo)
  // Hábil total: jue 14 h + vie 24 + lun 24 + mar 24 + mié 24 + jue 10 = 120 h; al sábado van 38 h.
  expect(Math.abs(sabado - (38 / 120) * 100) < 1e-9).toBe(true)
})

test('un festivo tampoco suma al ideal', () => {
  const reset = at(24, 10)
  // Sin el viernes: 96 h hábiles; al lunes 21 a mediodía van 14 + 12 = 26 h.
  expect(Math.abs(workIdealPercent(reset, W, at(21, 12), conFestivo) - (26 / 96) * 100) < 1e-9).toBe(true)
})

test('el tiempo seco en días hábiles cuenta desde que llegarías a 100 %', () => {
  const reset = at(24, 10)
  // Proyección 200 %: llegas a 100 % con la mitad de lo hábil (60 de 120 h), el lunes 21 a las 22:00.
  expect(workDryMs(200, reset, W, sinFestivos)).toBe(reset - at(21, 22))
  expect(workDryMs(90, reset, W, sinFestivos)).toBe(0)
})

test('el tiempo seco en días hábiles no cuenta el fin de semana', () => {
  // Ventana que renueva el lunes 21 a las 9:00: hábil total = lun 15 h + mar a vie 96 h + lun 9 h = 120 h.
  const reset = at(21, 9)
  // Proyección 110 %: llegas a 100 % con 109,1 h hábiles, el viernes en la noche. Sin cuota quedan
  // las 10,9 h hábiles restantes (viernes tarde y lunes temprano), no los 2 días y pico corridos.
  const dry = workDryMs(110, reset, W, sinFestivos)
  expect(Math.abs(dry - 120 * HOUR * (1 - 100 / 110)) < 1000).toBe(true)
  expect(dry < 12 * HOUR).toBe(true)
})

test('agotada en días hábiles, el tiempo sin cuota es lo hábil que falta', () => {
  const reset = at(21, 9)
  // Sábado 19 a mediodía, agotada: falta solo el lunes de 0:00 a 9:00.
  const v = quotaView(100, reset, W, at(19, 12), at(19, 12), 90, sinFestivos)
  expect(v.kind === 'live' && v.dryMs).toBe(9 * HOUR)
})
