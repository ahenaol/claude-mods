import { expect, test } from 'claude-code/testing'

import { NOW, fakeSession, start, turn } from './fake-session'

// La franja dibuja la cuota (5 h y semanal) con marca de ideal, color y renovación.
test('la franja muestra las dos ventanas de cuota en la terminal', async ($, on) => {
  const now = NOW
  fakeSession(on)
  await $.session.measure({
    context: { window: 1_000_000, tokens: 60_000, percent: 6 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 62, resetsAt: new Date(now + 2 * 3_600_000).toISOString() },
      { kind: 'seven_day', percentUsed: 31, resetsAt: new Date(now + 4 * 86_400_000).toISOString() },
    ],
    changed: ['rateLimits'],
  } as never)
  const ui = await $.ui.mount({
    plugin: 'cache-guardian',
    surface: 'terminal',
    component: 'AbovePrompt',
    props: { hasSurvey: false } as never,
  })
  expect(await ui.find({ type: 'Text', text: /5h/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /sem/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /→/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /↻/ })).toBeDefined()
  await ui.unmount()
})

// En una terminal ancha las dos ventanas comparten una sola línea.
test('la franja ancha junta las ventanas en una línea', async ($, on) => {
  const now = NOW
  fakeSession(on)
  await $.session.measure({
    context: { window: 1_000_000, tokens: 60_000, percent: 6 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 19, resetsAt: new Date(now + 4 * 3_600_000).toISOString() },
      { kind: 'seven_day', percentUsed: 3, resetsAt: new Date(now + 6 * 86_400_000).toISOString() },
    ],
    changed: ['rateLimits'],
  } as never)
  const ui = await $.ui.mount({
    plugin: 'cache-guardian',
    surface: 'terminal',
    component: 'AbovePrompt',
    props: { hasSurvey: false, bodyColumns: 140 } as never,
  })
  expect(await ui.find({ type: 'Text', text: /5h/ })).toBeDefined()
  expect(await ui.find({ type: 'Text', text: /sem/ })).toBeDefined()
  // Ancho: la proyección va junto a cada barra, unidas por el separador de zona.
  expect(await ui.find({ type: 'Text', text: /→/ })).toBeDefined()
  await ui.unmount()
})

// Con déficit, la flecha lleva el tiempo sin cuota en vez del % proyectado.
test('la franja dice cuánto tiempo quedarías sin cuota', async ($, on) => {
  const now = NOW
  fakeSession(on)
  await $.session.measure({
    context: { window: 1_000_000, tokens: 60_000, percent: 6 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 60, resetsAt: new Date(now + 3 * 3_600_000).toISOString() },
      { kind: 'seven_day', percentUsed: 20, resetsAt: new Date(now + 3.5 * 86_400_000).toISOString() },
    ],
    changed: ['rateLimits'],
  } as never)
  const ui = await $.ui.mount({
    plugin: 'cache-guardian',
    surface: 'terminal',
    component: 'AbovePrompt',
    props: { hasSurvey: false, bodyColumns: 140 } as never,
  })
  expect(await ui.find({ type: 'Text', text: /sin cuota 1h 40m/ })).toBeDefined()
  // La semanal va holgada: sigue con el % proyectado.
  expect(await ui.find({ type: 'Text', text: '40%' })).toBeDefined()
  await ui.unmount()
})

// En escritorio la letra no es de ancho fijo: las etiquetas van en su propia columna y las barras apiladas.
test('en escritorio las barras de cuota arrancan en el mismo punto', async ($, on) => {
  const now = NOW
  fakeSession(on)
  await $.session.measure({
    context: { window: 1_000_000, tokens: 60_000, percent: 6 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 62, resetsAt: new Date(now + 2 * 3_600_000).toISOString() },
      { kind: 'seven_day', percentUsed: 31, resetsAt: new Date(now + 4 * 86_400_000).toISOString() },
    ],
    changed: ['rateLimits'],
  } as never)
  const ui = await $.ui.mount({
    plugin: 'cache-guardian',
    surface: 'desktop',
    component: 'AbovePrompt',
    props: { hasSurvey: false, bodyColumns: 140 } as never,
  })
  // Las etiquetas son textos sueltos, en su columna; cada barra arranca en su propio texto.
  const texts = (await ui.findAll({ type: 'Text' })).map((n: any) => n.text)
  expect(texts).toContain('5h')
  expect(texts).toContain('sem')
  expect(texts.some((t: string) => t.startsWith('━') && t.includes('62%'))).toBe(true)
  expect(texts.some((t: string) => t.startsWith('━') && t.includes('31%'))).toBe(true)
  await ui.unmount()
})

// Look retro (3.15.0): cada zona abre con su título sobre una regla que llega justo al borde.
const ancho = (t: string) => [...t].filter(c => c !== '\uFE0E').length

for (const columns of [140, 90]) {
  test(`las zonas abren con su título y la regla llega al borde (${columns} columnas)`, async ($, on) => {
    const now = NOW
    const { f } = fakeSession(on)
    await start($)
    // Un turno con 60k de contexto: caché tibia y sin avisos, así que la sesión no lleva botones.
    await turn($, f, 60_000)
    await $.session.measure({
      context: { window: 1_000_000, tokens: 60_000, percent: 6 },
      rateLimits: [
        { kind: 'five_hour', percentUsed: 60, resetsAt: new Date(now + 3 * 3_600_000).toISOString() },
        { kind: 'seven_day', percentUsed: 20, resetsAt: new Date(now + 3.5 * 86_400_000).toISOString() },
      ],
      changed: ['rateLimits'],
    } as never)
    const ui = await $.ui.mount({
      plugin: 'cache-guardian',
      surface: 'terminal',
      component: 'AbovePrompt',
      props: { hasSurvey: false, bodyColumns: columns } as never,
    })
    const texts = (await ui.findAll({ type: 'Text' })).map((n: any) => String(n.text))
    const cuota = texts.find(t => t.startsWith('── CUOTA ── '))
    const sesion = texts.find(t => t.startsWith('── SESIÓN ─ '))
    expect(cuota).toBeDefined()
    expect(sesion).toBeDefined()
    expect(ancho(cuota!)).toBe(columns)
    expect(ancho(sesion!)).toBe(columns)
    expect(sesion!).toMatch(/60k\/1M 6% │ ● caché vence en/)
    expect(cuota!.endsWith('──')).toBe(true)
    if (columns >= 120) {
      // Ancho: las dos ventanas en la fila del título.
      expect(cuota!).toMatch(/5h .*sin cuota 1h 40m.* ─ sem /)
    } else {
      // Angosto: la semanal en su propia fila, alineada con la de 5 h.
      const sem = texts.find(t => t.startsWith(' '.repeat(12) + 'sem '))
      expect(sem).toBeDefined()
      expect(ancho(sem!)).toBe(columns)
    }
    await ui.unmount()
  })
}
