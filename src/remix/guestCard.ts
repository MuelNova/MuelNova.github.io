// vm.fetch reaches only the guest's loopback over unkernel's vsock.
// Browser fetch is used solely for a fixed same-origin, bundled fallback ELF.
export interface GuestHttpVm {
  exec(bin: string, args: string[]): Promise<{ stdout: string; stderr: string; exitCode: number }>;
  fetch?(url: string, init?: RequestInit): Promise<Response>;
  mount?(path: string, tree: Record<string, Uint8Array>, opts: {readOnly: boolean}): Promise<{unmount(): Promise<void>}>;
}
export type ServedCard = { html: string; css: string; origin: string };
const origin = "http://127.0.0.1:8719";
const www = "/site/card";
const startup = [
  "busybox --list | busybox grep -qx httpd || { echo 'HTTPD_UNAVAILABLE' >&2; exit 69; }",
  "test -f " + www + "/index.html && test -f " + www + "/style.css || { echo 'CARD_MISSING' >&2; exit 66; }",
  // Default mode forks, returning after the listening socket is bound.
  "busybox httpd -p 127.0.0.1:8719 -h " + www + " </dev/null >/dev/null",
].join("\n");

function abortable<T>(task: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason);
    signal.addEventListener("abort", abort, {once:true});
    task.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

async function readText(response: Response, signal: AbortSignal) {
  if (!response.ok || response.status !== 200) throw Error("项目卡服务返回 HTTP " + response.status + "。");
  const limit = 65536; // allows a 16K text file encoded as UTF-8.
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel().catch(()=>{});
    throw Error("项目卡文件太大。");
  }
  const reader = response.body?.getReader();
  if (!reader) throw Error("项目卡响应缺少文件内容。");
  let size = 0, text = "";
  const decoder = new TextDecoder();
  const cancel = () => { void reader.cancel().catch(()=>{}); };
  signal.addEventListener("abort", cancel, {once:true});
  try {
    for (;;) {
      signal.throwIfAborted();
      const {done, value} = await abortable(reader.read(),signal);
      if (done) break;
      size += value.byteLength;
      if (size > limit) {cancel(); throw Error("项目卡文件太大。");}
      text += decoder.decode(value,{stream:true});
    }
    return text + decoder.decode();
  } finally {
    signal.removeEventListener("abort",cancel);
    reader.releaseLock();
  }
}

type HelperLoader = (signal: AbortSignal) => Promise<Uint8Array>;
async function loadHelper(signal: AbortSignal) {
  const response = await fetch("/lab/card-httpd", {signal});
  if (!response.ok) throw Error("无法加载本站的项目卡 HTTP 程序。");
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes.length < 176 || bytes.length > 16384 || bytes[0] !== 127 || bytes[1] !== 69 ||
      bytes[2] !== 76 || bytes[3] !== 70 || bytes[4] !== 2 || bytes[5] !== 1 ||
      new DataView(bytes.buffer, bytes.byteOffset).getUint16(18,true) !== 183)
    throw Error("项目卡服务文件不是预期的 ARM64 ELF。");
  return bytes;
}
async function startHelper(vm: GuestHttpVm, load: HelperLoader, signal: AbortSignal) {
  if (!vm.mount) throw Error("当前 BusyBox 没有 httpd，SDK 也未提供挂载接口。仍可在文件编辑器预览。");
  const bytes = await load(signal);
  signal.throwIfAborted();
  const mount = await vm.mount("/mnt/zm-card-httpd", {server:bytes}, {readOnly:true});
  try {
    signal.throwIfAborted();
    const r = await vm.exec("sh",["-c","cp /mnt/zm-card-httpd/server /tmp/zm-card-httpd && chmod 500 /tmp/zm-card-httpd && /tmp/zm-card-httpd </dev/null >/dev/null 2>&1"]);
    if (r.exitCode !== 0) throw Error("访客项目卡服务启动失败，请检查回环端口 8719。");
  } finally {
    await mount.unmount().catch(()=>{});
  }
}

const servers = new WeakMap<GuestHttpVm, Promise<void>>();
export async function readGuestCard(vm: GuestHttpVm, outerSignal?: AbortSignal, load: HelperLoader = loadHelper): Promise<ServedCard> {
  if (typeof vm.fetch !== "function") throw Error("这个 Linux SDK 没有访客 HTTP 接口。仍可在文件编辑器预览卡片。");
  const deadline = AbortSignal.timeout(8000);
  const signal = outerSignal ? AbortSignal.any([outerSignal,deadline]) : deadline;
  signal.throwIfAborted();
  let boot = servers.get(vm);
  if (!boot) {
    boot = vm.exec("sh", ["-c",startup]).then(async r => {
      if (r.exitCode === 0) return;
      if (r.stderr.includes("HTTPD_UNAVAILABLE")) { await startHelper(vm,load,signal); return; }
      if (r.stderr.includes("CARD_MISSING")) throw Error("项目卡文件缺失，请先创建 index.html 和 style.css。");
      throw Error("访客 Linux 未能在回环端口 8719 启动项目卡服务。");
    });
    servers.set(vm, boot);
    void boot.catch(() => { if (servers.get(vm) === boot) servers.delete(vm); });
  }
  await abortable(boot,signal);
  try {
    const load = async (path: string) => {
      const r = await abortable(vm.fetch!(origin + path, {signal,redirect:'manual'}),signal);
      return readText(r,signal);
    };
    const [html,css] = await Promise.all([load("/index.html"), load("/style.css")]);
    return {html,css,origin};
  } catch (e) {
    // Keep the live daemon across invalid/oversize responses. It exits with
    // the VM; a refused connection permits a restart on the next request.
    if (e instanceof Error && /ECONNREFUSED|connection refused/i.test(e.message)) servers.delete(vm);
    throw e;
  }
}
