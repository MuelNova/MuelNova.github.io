// Each generation holds only immutable compressed files used by that debugger build.
import type {CachedBlob, RuntimeBlobCache} from './indexedRuntime.ts'

const prefix = 'zm-pwndbg-blobs-v1-'
const url = (ref: CachedBlob) => '/lab/gdb-runtime/indexed/' + ref.sha256 + (ref.kind === 'pack' ? '.pack.bin' : '.gz.bin')

export function browserBlobCache(generation: string): RuntimeBlobCache | undefined {
  if (!/^[a-f0-9]{64}$/.test(generation)) return
  const name = prefix + generation
  let storage: CacheStorage
  let opened: Promise<Cache | undefined>
  try {
    storage = globalThis.caches
    if (!storage) return
    opened = storage.open(name).catch(() => undefined)
  } catch {
    return
  }
  // Keep the preceding build during rollouts. An older open tab can still read its files.
  void opened.then(async cache => {
    if (!cache) return
    const names = (await storage.keys()).filter(key => key.startsWith(prefix))
    if (names.at(-1) === name) {
      await Promise.all(names.slice(0, -2).map(key => storage.delete(key)))
    }
  }).catch(() => {})

  return {
    async read(ref) {
      const cache = await opened
      const response = await cache?.match(url(ref))
      if (response) return new Uint8Array(await response.arrayBuffer())
    },
    async write(ref, bytes) {
      const cache = await opened
      if (cache) await cache.put(url(ref), new Response(bytes))
    },
  }
}
