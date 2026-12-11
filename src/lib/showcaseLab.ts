// Reading the file is useful on browsers without JSPI, and never starts a VM.
export type { LinuxLab as LinuxSession } from "./linuxLab";
export async function openLinux(signal?: AbortSignal) {
  const runtime = await import("./linuxLab");
  return runtime.openLinux(signal);
}

export function inspectElf(bytes: Uint8Array): { strings: string[]; sections: string[] } {
  const malformed = () => new Error("无法解析这个文件的 ELF64 节表。");
  if (bytes.length < 64 || bytes[0] !== 0x7f || bytes[1] !== 69 ||
      bytes[2] !== 76 || bytes[3] !== 70 || bytes[4] !== 2 || bytes[5] !== 1) throw malformed();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (i: number) => view.getUint16(i, true);
  const u32 = (i: number) => view.getUint32(i, true);
  const u64 = (i: number) => Number(view.getBigUint64(i, true));
  const inside = (at: number, size: number) =>
    Number.isSafeInteger(at) && Number.isSafeInteger(size) && at >= 0 && size >= 0 && at <= bytes.length - size;
  const table = u64(40), stride = u16(58), count = u16(60), index = u16(62);
  if (stride < 64 || index >= count || !inside(table, stride * count)) throw malformed();
  const namesHeader = table + stride * index;
  const names = u64(namesHeader + 24), namesLength = u64(namesHeader + 32);
  if (!inside(names, namesLength)) throw malformed();
  const decoder = new TextDecoder();
  const sections: string[] = [];
  for (let i = 1; i < count; i++) {
    const pos = table + i * stride;
    const off = u32(pos), size = u64(pos + 32);
    if (off >= namesLength) throw malformed();
    const end = bytes.indexOf(0, names + off);
    if (end < names + off || end >= names + namesLength) throw malformed();
    const name = decoder.decode(bytes.subarray(names + off, end));
    sections.push(name.padEnd(14) + "0x" + u64(pos + 24).toString(16).padStart(4, "0") + "    " + size + " B");
  }
  const strings: string[] = [];
  for (let i = 0, start = 0; i <= bytes.length; i++) {
    if (i < bytes.length && bytes[i] >= 32 && bytes[i] <= 126) continue;
    if (i - start >= 4) strings.push(decoder.decode(bytes.subarray(start, i)));
    start = i + 1;
  }
  return { strings, sections };
}

export async function inspectNova(signal?: AbortSignal) {
  const res = await fetch("/lab/nova", { signal });
  if (!res.ok) throw new Error("无法读取 nova 文件（HTTP " + res.status + "）。");
  return inspectElf(new Uint8Array(await res.arrayBuffer()));
}
