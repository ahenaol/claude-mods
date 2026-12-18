import { expect, test } from 'claude-code/testing'

import { HOUR, NOW, command, fakeSession, mountBand, start, turn } from './fake-session'

const MIN = 60_000

// Un paso del hilo principal que responde con `written` tokens escritos en caché de `total` de entrada.
// `after` es lo que el motor informa de la caché al terminar la petición.
function stepWith(on: any, f: any, written: () => number, total: number, after?: () => void) {
  on('turn.step', async function* (_$: any, e: any) {
    after?.()
    return {
      turnId: e.turnId,
      index: e.index,
      answer: '',
      toolUses: [],
      stopReason: 'end_turn',
      usage: {
        input_tokens: 0,
        output_tokens: 100,
        cache_read_input_tokens: total - written(),
        cache_creation_input_tokens: written(),
        model: f.model,
      },
    }
  } as never)
}

async function step($: any) {
  await $.turn.start({ text: 'hola', turnId: 'tx' } as never)
  for await (const _ of $.turn.step({ turnId: 'tx', index: 0, model: 'claude-opus-5-5', messageCount: 2 } as never)) {
    // Solo se consume el stream.
  }
  await $.turn.complete({ reason: 'answer', answer: '', durationMs: 1, isAborted: false, turnId: 'tx' } as never)
}

test('el vencimiento y el TTL salen del motor, no de la última respuesta', async ($, on) => {
  const { f } = fakeSession(on)
  // El motor dice que vence en 20 min con TTL de 5 min: la última respuesta (ahora) diría otra cosa.
  f.promptCache = { isWarm: true, ttl: '5m', expiresAt: NOW + 20 * MIN, recacheTokens: 250_000 }
  await start($)
  await turn($, f, 300_000)
  expect(f.store.get('cg.ttl.engine')).toBe('5m')
  const ui = await mountBand($)
  expect(await ui.find({ type: 'Text', text: /vence en 20/ })).toBeDefined()
  await ui.unmount()
})

test('sin dato del motor, el reloj sigue midiendo desde la última respuesta', async ($, on) => {
  const { f } = fakeSession(on)
  await start($)
  await turn($, f, 300_000)
  const ui = await mountBand($)
  expect(await ui.find({ type: 'Text', text: /vence en 59|vence en 1 ?h|vence en 60/ })).toBeDefined()
  await ui.unmount()
})

test('la caché fría dice los tokens que reescribe según el motor', async ($, on) => {
  const { f, clock } = fakeSession(on)
  f.promptCache = { isWarm: true, ttl: '1h', expiresAt: NOW + HOUR, recacheTokens: 250_000 }
  await start($)
  await turn($, f, 300_000)
  await clock.advance(2 * HOUR)
  const ui = await mountBand($)
  expect(await ui.find({ type: 'Text', text: /reescribe 250k tokens/ })).toBeDefined()
  await ui.unmount()
})

test('un fallo con la caché tibia avisa la causa y queda en /guardian', async ($, on) => {
  const { f } = fakeSession(on)
  f.promptCache = { isWarm: true, ttl: '1h', expiresAt: NOW + HOUR, recacheTokens: 100_000 }
  stepWith(on, f, () => 70_000, 100_000, () => {
    f.promptCache = { ...f.promptCache!, lastMissCauses: ['tools_changed'] }
  })
  await start($)
  await turn($, f, 100_000)
  await step($)
  expect(f.toasts.some(t => t.includes('La caché se reescribió (cambiaron las herramientas): 70k tokens'))).toBe(true)
  const r = await command($, 'guardian')
  expect(r.text).toMatch(/Fallos de caché en esta conversación \(1\)/)
})

test('un acierto no avisa nada', async ($, on) => {
  const { f } = fakeSession(on)
  f.promptCache = { isWarm: true, ttl: '1h', expiresAt: NOW + HOUR, recacheTokens: 100_000 }
  stepWith(on, f, () => 1_500, 100_000)
  await start($)
  await turn($, f, 100_000)
  await step($)
  expect(f.toasts.some(t => t.includes('reescribió'))).toBe(false)
})

test('/model avisa antes y el fallo que sigue se anota sin repetir el aviso', async ($, on) => {
  const { f } = fakeSession(on)
  f.promptCache = { isWarm: true, ttl: '1h', expiresAt: NOW + HOUR, recacheTokens: 100_000 }
  on('command.run', { command: 'model' }, async () => {
    f.model = 'claude-sonnet-5-5'
    return { text: '' }
  })
  stepWith(on, f, () => 90_000, 100_000, () => {
    f.promptCache = { ...f.promptCache!, lastMissCauses: ['model_changed'] }
  })
  await start($)
  await turn($, f, 100_000)
  await command($, 'model')
  expect(f.toasts.some(t => t.startsWith('Cambiaste de modelo: tu próximo mensaje reescribe 100k tokens'))).toBe(true)
  await step($)
  expect(f.toasts.some(t => t.includes('La caché se reescribió'))).toBe(false)
  const r = await command($, 'guardian')
  expect(r.text).toMatch(/cambio de modelo · 90k tokens/)
})

test('/effort no avisa: no rompe la caché', async ($, on) => {
  const { f } = fakeSession(on)
  f.promptCache = { isWarm: true, ttl: '1h', expiresAt: NOW + HOUR, recacheTokens: 100_000 }
  on('command.run', { command: 'effort' }, async () => ({ text: 'high' }))
  await start($)
  await turn($, f, 100_000)
  await command($, 'effort')
  expect(f.toasts.some(t => t.includes('reescribe'))).toBe(false)
})
