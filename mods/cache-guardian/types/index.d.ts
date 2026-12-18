export type QuotaWindow = {
  kind: string
  percentUsed: number
  resetsAt?: string
}

export type Handoff = {
  text: string
  at: number
  turns: number
  cwd: string
  // Conversación que lo escribió; falta en los guardados antes de la versión 3.2.
  sessionId?: string
  isConsumed: boolean
}

// Un fallo de caché con la caché tibia (4.0): cuándo, cuántos tokens reescribió, la causa en palabras y su
// costo en % de la ventana de 5 h (null mientras el mod no lo ha aprendido).
export type Miss = {
  at: number
  tokens: number
  cause: string
  share: number | null
}

export type Guardian = {
  text: string
  coldMs: number
  tokens: number
  hasHandoff: boolean
  missedTurns: number
}

declare module 'claude-code' {
  interface PluginState {
    'cache-guardian': {
      // Inicio del reloj de caché: el vencimiento del motor menos el TTL, o la última respuesta si el
      // motor no lo informa.
      lastEnd: number | null
      // TTL que informa el motor; el último visto mientras no informe.
      cacheTtl: '1h' | '5m'
      // Tokens que reescribe la próxima petición si la caché está fría, según el motor; null sin dato.
      recache: number | null
      misses: Miss[]
      tokens: number
      isBusy: boolean
      turns: number
      tick: number
      quota: QuotaWindow[]
      handoff: Handoff | null
      isWriting: boolean
      isAttaching: boolean
      isTaskDone: boolean
      pending: Handoff | null
      guardian: Guardian | null
      windowSize: number
      // Umbral de la compactación automática; 0 si está apagada o no se ha leído.
      compactAt: number
      modelName: string
      effortLevel: string
      quotaAt: number
      sessionKey: string
      owner: string
      // % de la ventana de 5 h por dólar, ya aprendido; null mientras falten muestras.
      quotaRate: number | null
      // Dólares por token de entrada, por modelo (clave de modelKey), solo los ya aprendidos.
      prices: Record<string, number>
    }
  }
}
