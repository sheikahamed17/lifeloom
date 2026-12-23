export type Hlc = {
  physicalMs: number
  logical: number
  deviceId: string
}

export function createHlc(deviceId: string, physicalMs: number): Hlc {
  return { physicalMs, logical: 0, deviceId }
}

// Lexicographically sortable: <16-digit physicalMs>-<6-digit logical>-<deviceId>
const PHYSICAL_PAD = 16
const LOGICAL_PAD = 6

export function serializeHlc(h: Hlc): string {
  const p = h.physicalMs.toString().padStart(PHYSICAL_PAD, '0')
  const l = h.logical.toString().padStart(LOGICAL_PAD, '0')
  return `${p}-${l}-${h.deviceId}`
}

export function parseHlc(s: string): Hlc {
  const [p, l, ...rest] = s.split('-')
  if (!p || !l || rest.length === 0) {
    throw new Error(`Invalid HLC serialization: ${s}`)
  }
  return {
    physicalMs: Number.parseInt(p, 10),
    logical: Number.parseInt(l, 10),
    deviceId: rest.join('-'), // deviceId may contain hyphens (e.g. UUIDs)
  }
}

export function compareHlc(a: Hlc, b: Hlc): number {
  if (a.physicalMs !== b.physicalMs) return a.physicalMs - b.physicalMs
  if (a.logical !== b.logical) return a.logical - b.logical
  return a.deviceId < b.deviceId ? -1 : a.deviceId > b.deviceId ? 1 : 0
}

// Advance the local HLC using current wall-clock reading
export function tickHlc(local: Hlc, physicalMsNow: number): Hlc {
  if (physicalMsNow > local.physicalMs) {
    return { physicalMs: physicalMsNow, logical: 0, deviceId: local.deviceId }
  }
  return { physicalMs: local.physicalMs, logical: local.logical + 1, deviceId: local.deviceId }
}

// Incorporate a received HLC from a remote device (e.g. inside an op we just received)
export function receiveHlc(local: Hlc, remote: Hlc, physicalMsNow: number): Hlc {
  const maxPhysical = Math.max(local.physicalMs, remote.physicalMs, physicalMsNow)

  if (maxPhysical === local.physicalMs && maxPhysical === remote.physicalMs) {
    return { physicalMs: maxPhysical, logical: Math.max(local.logical, remote.logical) + 1, deviceId: local.deviceId }
  }
  if (maxPhysical === local.physicalMs) {
    return { physicalMs: maxPhysical, logical: local.logical + 1, deviceId: local.deviceId }
  }
  if (maxPhysical === remote.physicalMs) {
    return { physicalMs: maxPhysical, logical: remote.logical + 1, deviceId: local.deviceId }
  }
  return { physicalMs: maxPhysical, logical: 0, deviceId: local.deviceId }
}

// ── Keeping this device's clock honest ───────────────────────────────────────
// A remote HLC further ahead of this device's wall clock than this is not
// merged: one peer with a clock far ahead would otherwise drag every later edit
// here ahead with it (the server already refuses ops more than a day ahead).
export const MAX_RECEIVE_AHEAD_MS = 60 * 60 * 1000
// A stored local HLC more than this ahead of the wall clock came from a clock
// that was wrong once and has since been fixed. Ticking from it would stamp
// every later edit that far ahead, and the server holds back ops more than a
// day ahead (src/lib/sync-server.ts), so nothing from this device would reach
// the others until real time caught up.
export const MAX_LOCAL_AHEAD_MS = 24 * 60 * 60 * 1000

/** The local HLC after seeing `remote` (an op pulled from the server). */
export function mergeRemoteHlc(local: Hlc, remote: Hlc, physicalMsNow: number): Hlc {
  if (remote.physicalMs > physicalMsNow + MAX_RECEIVE_AHEAD_MS) return local
  if (compareHlc({ ...remote, deviceId: local.deviceId }, local) <= 0) return local
  return receiveHlc(local, remote, physicalMsNow)
}

/** The HLC to tick from: the stored one, unless it is further ahead than any honest clock. */
export function tickBase(stored: Hlc, physicalMsNow: number): Hlc {
  return stored.physicalMs > physicalMsNow + MAX_LOCAL_AHEAD_MS ? createHlc(stored.deviceId, physicalMsNow) : stored
}
