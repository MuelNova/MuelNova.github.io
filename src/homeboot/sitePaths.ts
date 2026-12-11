import {presentationFiles} from './presentation.ts'
// Guest paths only. The /assets mount supplies the original bytes.
// The editable site and per-process runtime files live on the guest filesystem.
const www='/var/www',run='/run/zm.md'
export const sitePaths={
  www,elf:www+'/zm.md',source:www+'/zm.c',
  run,events:run+'/events',sessionFiles:presentationFiles.map(name=>run+'/'+name),
} as const

// Prepare a fresh VM exactly once. Attaching another debugger must not reset
// edited files or replace the FIFO already held open by the site process.
export function siteSetupCommands():string[]{
  const {www,run,elf,source,events}=sitePaths
  return [
    'mkdir -p '+www+' '+run,
    'cp /assets/zm.md '+elf,
    'cp /assets/zm.c '+source,
    'chmod 755 '+elf,
    'mkfifo '+events,
  ]
}
