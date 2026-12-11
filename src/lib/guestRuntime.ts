import type {CreateKernelOptions,FsSource,MountOptions,Mount} from 'unkernel'
type Child = {
  readonly pid?:number
  kill?(signal?:string):void
  stdin: WritableStream<Uint8Array>
  stdout: ReadableStream<Uint8Array>
  stderr: ReadableStream<Uint8Array>
  ended: Promise<{type: string; code?: number}>
}
export type VM = {
  mount?(path:string,fs:FsSource,opts?:MountOptions):Promise<Mount>
  stop(): unknown
  exec(command: string, args: string[]): Promise<{exitCode: number; stderr: string; stdout?: string}>
  spawn(command: string, args: string[], options: {pty: false}): Promise<Child>
}
export type SDK = {
  checkSupport(): Promise<{ok: boolean; problems: string[]}>
  createKernel(options: Pick<CreateKernelOptions,'cpus'|'memoryMiB'|'mounts'|'onProgress'|'onOutput'|'signal'> & {worker?:boolean}): Promise<VM>
}
type Availability = {available: true} | {available: false; reason: string}

export async function getLiveAvailability(signal?: AbortSignal): Promise<Availability> {
  signal?.throwIfAborted()
  if (typeof document !== 'undefined' && document.documentElement.hasAttribute('data-offline-remix'))
    return {available: false, reason: 'Offline replay only.'}
  if (typeof WebAssembly === 'undefined' || !('Suspending' in WebAssembly))
    return {available: false, reason: 'This browser cannot run the Linux guest.'}
  try {
    const res = await fetch('/lab/runtime/state.json', {cache: 'no-cache', signal})
    const state = res.ok && await res.json()
    if (state?.available === true) return {available: true}
    return {available: false, reason: 'This build has no Linux runtime.'}
  } catch {
    signal?.throwIfAborted()
    return {available: false, reason: 'Could not check the Linux runtime.'}
  }
}

export function bounded<T>(promise: Promise<T>, signal: AbortSignal, ms?: number, message = 'Operation timed out.') {
  signal.throwIfAborted()
  return new Promise<T>((resolve, reject) => {
    const finish = () => { clearTimeout(timer); signal.removeEventListener('abort', abort) }
    const abort = () => { finish(); reject(signal.reason) }
    const timer = ms === undefined ? undefined : setTimeout(() => { finish(); reject(Error(message)) }, ms)
    signal.addEventListener('abort', abort, {once: true})
    promise.then(value => {finish(); resolve(value)}, error => {finish(); reject(error)})
  })
}

export const shut = (vm: VM) => {
  try { void Promise.resolve(vm.stop()).catch(() => {}) } catch { /* already stopped */ }
}
