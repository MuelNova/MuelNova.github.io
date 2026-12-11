"""Build a static AArch64 executable from a freestanding translation unit."""
from pathlib import Path
import os, re, struct, subprocess, sys, tempfile
here=Path(__file__).resolve().parent
source, out = (map(Path, sys.argv[1:]) if len(sys.argv) == 3 else (here / "server.c", here.parent.parent / "public/lab/card-httpd"))
with tempfile.TemporaryDirectory() as tmp:
    asm=Path(tmp)/"server.s";obj=Path(tmp)/"server.o"
    clang=os.environ.get("CC","clang")
    subprocess.run([clang,"--target=aarch64-linux-gnu","-Oz","-ffreestanding","-fno-builtin","-fno-stack-protector","-fno-pic","-mno-outline-atomics","-mcmodel=tiny","-mgeneral-regs-only","-S",str(source),"-o",str(asm)],check=True)
    # Put code and literals in one ELF section, so adr and branches resolve
    # during assembly. Fail rather than shipping any unresolved relocation.
    s=re.sub(r'^\s*\.section\s+\.rodata[^\n]*$', '\n\t.text', asm.read_text(),flags=re.M)
    asm.write_text(s)
    subprocess.run([clang,"--target=aarch64-linux-gnu","-c",str(asm),"-o",str(obj)],check=True)
    data=obj.read_bytes()
    off,=struct.unpack_from("<Q",data,40);stride,count,sti=struct.unpack_from("<HHH",data,58)
    headers=[struct.unpack_from("<IIQQQQIIQQ",data,off+i*stride) for i in range(count)]
    def blob(h):return data[h[4]:h[4]+h[5]]
    def name(tab,offset):return tab[offset:].split(b'\0',1)[0]
    names=blob(headers[sti])
    for h in headers:
        if h[1] in (4,9) and h[5]:raise RuntimeError("unresolved relocation in "+str(name(names,h[0])))
    idx=next(i for i,h in enumerate(headers) if name(names,h[0])==b".text")
    code=blob(headers[idx])
    assert not any(h[2]&2 and h[5] and i!=idx for i,h in enumerate(headers)), "unexpected loadable section"
    sh=next(h for h in headers if h[1]==2)
    symbols=blob(sh); symbol_names=blob(headers[sh[6]])
    symbol=next(sym for sym in struct.iter_unpack("<IBBHQQ",symbols) if name(symbol_names,sym[0])==b"_start" and sym[3]==idx)
    base=0x400000;start=64+2*56;size=start+len(code)
    eh=struct.pack("<16sHHIQQQIHHHHHH",b"\x7fELF\x02\x01\x01",2,183,1,base+start+symbol[4],64,0,0,64,56,2,0,0,0)
    ph=struct.pack("<IIQQQQQQ",1,5,0,base,base,size,size,4096)+struct.pack("<IIQQQQQQ",0x6474e551,6,0,0,0,0,0,16)
    out.write_bytes(eh+ph+code);out.chmod(0o755)
    print(out,size)
