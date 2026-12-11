// Linux/AArch64 portfolio card. The complete file is laid out here so the
// "readelf" view corresponds directly to this source. No libc or linker.
.section .image,"a",@progbits
.set base, 0x400000
image:
    .ascii "\177ELF"                   // ELF64, little endian, System V
    .byte 2, 1, 1, 0, 0
    .zero 7
    .short 2, 183                      // ET_EXEC, EM_AARCH64
    .long 1
    .quad base + (entry - image)
    .quad phdrs - image, shdrs - image
    .long 0
    .short 64, 56, 2, 64, 7, 6         // sizes, entry counts, shstrndx

phdrs:
    .long 1, 5                         // PT_LOAD, PF_R | PF_X
    .quad 0, base, base
    .quad mapped - image, mapped - image, 65536
    .long 0x6474e551, 6                // PT_GNU_STACK, read/write
    .quad 0, 0, 0, 0, 0, 16

// write(STDOUT_FILENO, greeting, length), then exit(0).
.balign 4
entry:
    mov x0, #1
    adr x1, greeting
    mov x2, #(mapped - greeting)
    mov x8, #64
    svc #0
    mov x0, #0
    mov x8, #93
    svc #0
entry_end:

greeting:
    .ascii "Muel Nova / Miao Zhao\n"
    .ascii "Security researcher. PKU CS, BUPT alumnus.\n"
    .ascii "I study memory safety and build tools for debugging Linux.\n"
    .ascii "zm.md  |  github.com/MuelNova\n"
mapped:

// This section is visible to readers of the file but is never mapped.
sidequests:
    .asciz "SIDE A / rhinebar: a taskbar for a very particular desktop."
    .asciz "SIDE B / beancount-gs: a little bookkeeping, in Go."
    .asciz "LINER NOTE / The shortest version of this CV is already on stdout."
sidequests_end:

.balign 8, 0
symbols:
    .zero 24
    .long 1
    .byte 0x12, 0                      // STB_GLOBAL | STT_FUNC
    .short 1
    .quad base + (entry - image), entry_end - entry
symbols_end:
strtab:
    .asciz ""
    .asciz "_start"
strtab_end:
names:
    .asciz ""
n_text:     .asciz ".text"
n_rodata:   .asciz ".rodata"
n_quests:   .asciz ".sidequests"
n_symbols:  .asciz ".symtab"
n_strings:  .asciz ".strtab"
n_names:    .asciz ".shstrtab"
names_end:

// ELF64 section records. Arguments correspond to Elf64_Shdr, in order.
.macro sh name, kind, flags, addr, pos, end, link, info, alignment, entsize
    .long (\name - names), \kind
    .quad \flags, \addr, (\pos - image), (\end - \pos)
    .long \link, \info
    .quad \alignment, \entsize
.endm
.balign 8, 0
shdrs:
    .zero 64
    sh n_text,    1, 6, base+(entry-image),    entry,      entry_end,      0, 0, 4, 0
    sh n_rodata,  1, 2, base+(greeting-image), greeting,   mapped,         0, 0, 1, 0
    sh n_quests,  1, 0, 0,                     sidequests, sidequests_end, 0, 0, 1, 0
    sh n_symbols, 2, 0, 0,                     symbols,    symbols_end,    5, 1, 8, 24
    sh n_strings, 3, 0, 0,                     strtab,     strtab_end,     0, 0, 1, 0
    sh n_names,   3, 0, 0,                     names,      names_end,      0, 0, 1, 0
