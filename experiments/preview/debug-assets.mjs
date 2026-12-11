import { createHash } from 'node:crypto'

// Both offline entry points must replay the same captured executable.
export function embeddedDebugData(elf, traceText) {
  const trace = JSON.parse(traceText)
  if (createHash('sha256').update(elf).digest('hex') !== trace.elfSha256) {
    throw Error('nova-trace.json does not match public/lab/nova')
  }
  return `
    const raw = ${JSON.stringify(elf.toString('base64'))};
    const embedded = {
      trace: ${JSON.stringify(trace)},
      elf: Uint8Array.from(atob(raw), c => c.charCodeAt(0)),
      href: 'data:application/octet-stream;base64,' + raw,
    };
  `
}
