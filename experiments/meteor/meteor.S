// Tiny, freestanding Linux/AArch64 guest. No libc or dynamic loader.
// The single object section contains a complete static ELF. Every address
// below is an assembly-time difference so native clang can cross-build it.
.text
.Limage:
.ascii "\177ELF"
.byte 2, 1, 1, 0
.zero 8
.hword 2,183
.word 1
.quad 0x400000 + (.Lstart - .Limage)
.quad .Lph - .Limage, .Lsh - .Limage
.word 0
.hword 64,56,2,64,6,5

.Lph:
.word 1,5                       // load read + execute
.quad 0,0x400000,0x400000,.Llimit-.Limage,.Llimit-.Limage,4096
.word 0x6474e551,6              // non-executable stack
.quad 0,0,0,0,0,16

.Lstart:
    sub sp, sp, #256
    mov x8, #172                // getpid
    svc #0
    mov x19, x0
    adr x1, .Lbreak
    mov x2, #6
    bl .Lwrite
    mov x1, sp
    mov x0, x19
    bl .Lnumber
    mov x2, sp
    sub x2, x1, x2
    mov x1, sp
    bl .Lwrite
    adr x1, .Linitial
    mov x2, #13
    bl .Lwrite
.Lspawn:                        // spawn_meteor() cooperative breakpoint
    mov x0, x19
    mov x1, #19                 // SIGSTOP; execution resumes after this trap
    mov x8, #129                // kill(getpid(), SIGSTOP)
    svc #0
    cbnz x0, .Lbad
    mov x20, #18
    mov x21, #12
    mov x0, #-100               // AT_FDCWD
    adr x1, .Lconfig
    mov x2, #0                  // O_RDONLY
    mov x3, #0
    mov x8, #56                 // openat
    svc #0
    cmn x0, #2                  // standalone default if no settings file
    b.eq .Lframes
    tbnz x0, #63, .Lbad
    mov x23, x0
    mov x1, sp
    mov x2, #64
    mov x8, #63                 // read
    svc #0
    mov x24, x0
    mov x0, x23
    mov x8, #57                 // close
    svc #0
    cmp x24, #63
    b.hi .Lbad
    strb wzr, [sp, x24]
    mov x1, sp
    bl .Lparse
    mov x20, x0
    ldrb w4, [x1]
    cmp w4, #32                 // at least one separator
    b.ne .Lbad
    bl .Lparse
    mov x21, x0
.Ltrailing:
    ldrb w4, [x1], #1
    cbz w4, .Lframes
    cmp w4, #32
    b.eq .Ltrailing
    cmp w4, #10
    b.eq .Ltrailing
    cmp w4, #13
    b.eq .Ltrailing
    b .Lbad

.Lframes:
    mov x22, #0
.Lnext:
    adr x1, .Lframe
    mov x2, #6
    bl .Lwrite
    mov x1, sp
    mov x3, #100
    mul x0, x22, x3             // t in ms
    bl .Lnumber
    mov w3, #32
    strb w3, [x1], #1
    mov x3, #500
    madd x0, x22, x20, x3      // x in tenths of a percent
    bl .Lnumber
    mov w3, #32
    strb w3, [x1], #1
    mov x3, #350
    madd x0, x22, x21, x3      // y in tenths of a percent
    bl .Lnumber
    mov w3, #10
    strb w3, [x1], #1
    mov x2, sp
    sub x2, x1, x2
    mov x1, sp
    bl .Lwrite
    add x22, x22, #1
    cmp x22, #30
    b.le .Lnext
    adr x1, .Lend
    mov x2, #4
    bl .Lwrite
    mov x0, #0
    b .Lexit
.Lbad:
    mov x0, #2
    adr x1, .Lerror
    mov x2, #(.LerrorEnd-.Lerror)
    mov x8, #64
    svc #0
    mov x0, #2
.Lexit:
    mov x8, #93
    svc #0
.LspawnEnd:

.Lwrite:                        // write all these small pieces to stdout
    mov x0, #1
    mov x8, #64
    svc #0
    ret

.Lparse:                        // signed integer in [-40,40] at *x1
    ldrb w3, [x1]
    cmp w3, #32
    b.ne .LpSign
    add x1, x1, #1
    b .Lparse
.LpSign:
    mov x6, #1
    cmp w3, #45
    b.ne .LpPlus
    mov x6, #-1
    b .LpSkip
.LpPlus:
    cmp w3, #43
    b.ne .LpFirst
.LpSkip:
    add x1, x1, #1
.LpFirst:
    mov x0, #0
    mov x5, #10
    ldrb w3, [x1]
    sub w3, w3, #48
    cmp w3, #9
    b.hi .Lbad
.LpDigit:
    madd x0, x0, x5, x3
    cmp x0, #40
    b.gt .Lbad
    add x1, x1, #1
    ldrb w3, [x1]
    sub w3, w3, #48
    cmp w3, #9
    b.ls .LpDigit
    mul x0, x0, x6
    ret

.Lnumber:                       // append signed decimal x0 to x1
    tbz x0, #63, .LnStart
    mov w3, #45
    strb w3, [x1], #1
    neg x0, x0
.LnStart:
    mov x3, x1
    mov x4, #10
.LnDigit:
    udiv x5, x0, x4
    msub x6, x5, x4, x0
    add w6, w6, #48
    strb w6, [x1], #1
    mov x0, x5
    cbnz x0, .LnDigit
    sub x4, x1, #1
.LnReverse:
    cmp x3, x4
    b.hs .LnDone
    ldrb w5, [x3]
    ldrb w6, [x4]
    strb w6, [x3], #1
    strb w5, [x4], #-1
    b .LnReverse
.LnDone:
    ret
.LtextEnd:
.Lrodata:
.Lbreak: .ascii "BREAK "
.Linitial: .ascii " 50 35 18 12\n"
.Lframe: .ascii "FRAME "
.Lend: .ascii "END\n"
.Lconfig: .asciz "/tmp/zm-meteor.velocity"
.Lerror: .ascii "meteor: expected two velocities in [-40,40]\n"
.LerrorEnd:
.LroEnd:
.Lstr:
.byte 0
.LsStart: .asciz "_start"
.LsSpawn: .asciz "spawn_meteor"
.LstrEnd:
.Lnames:
.byte 0
.LnText: .asciz ".text"
.LnRo: .asciz ".rodata"
.LnStr: .asciz ".strtab"
.LnSym: .asciz ".symtab"
.LnNames: .asciz ".shstrtab"
.LnamesEnd:
.balign 8,0
.Lsym:
.zero 24
.word .LsStart-.Lstr
.byte 0x12,0
.hword 1
.quad 0x400000+(.Lstart-.Limage),.Lspawn-.Lstart
.word .LsSpawn-.Lstr
.byte 0x12,0
.hword 1
.quad 0x400000+(.Lspawn-.Limage),.LspawnEnd-.Lspawn
.LsymEnd:

// name, type, flags, address, offset, size, link/info, alignment, entry size
.Lsh:
.zero 64
.word .LnText-.Lnames,1
.quad 6,0x400000+(.Lstart-.Limage),.Lstart-.Limage,.LtextEnd-.Lstart
.word 0,0
.quad 4,0
.word .LnRo-.Lnames,1
.quad 2,0x400000+(.Lrodata-.Limage),.Lrodata-.Limage,.LroEnd-.Lrodata
.word 0,0
.quad 1,0
.word .LnStr-.Lnames,3
.quad 0,0,.Lstr-.Limage,.LstrEnd-.Lstr
.word 0,0
.quad 1,0
.word .LnSym-.Lnames,2
.quad 0,0,.Lsym-.Limage,.LsymEnd-.Lsym
.word 3,1
.quad 8,24
.word .LnNames-.Lnames,3
.quad 0,0,.Lnames-.Limage,.LnamesEnd-.Lnames
.word 0,0
.quad 1,0
.Llimit:
