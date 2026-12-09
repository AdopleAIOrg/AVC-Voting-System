export function preparePendingAutomaticRetry(pending) {
  const retryCount = Number.isInteger(pending?.automaticRetryCount)
    ? pending.automaticRetryCount
    : 0
  if (retryCount >= 1) return null
  return { ...pending, automaticRetryCount: retryCount + 1 }
}

export async function submitWithIdempotencyCollisionRetry(
  pending,
  { submit, persist, makeKey, onRetryPending },
) {
  try {
    return { pending, receipt: await submit(pending) }
  } catch (error) {
    const retryCount = Number.isInteger(pending.idempotencyCollisionRetryCount)
      ? pending.idempotencyCollisionRetryCount
      : 0
    if (error?.code !== 'IDEMPOTENCY_KEY_REUSED' || retryCount >= 1) throw error

    const replacementKey = makeKey()
    if (typeof replacementKey !== 'string' || !replacementKey || replacementKey === pending.payload.idempotency_key) {
      throw error
    }

    const retry = {
      ...pending,
      idempotencyCollisionRetryCount: 1,
      payload: { ...pending.payload, idempotency_key: replacementKey },
    }
    if (!persist(retry)) throw error
    onRetryPending?.(retry)
    return { pending: retry, receipt: await submit(retry) }
  }
}
