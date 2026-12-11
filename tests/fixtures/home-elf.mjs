// Locate a named symbol in the shipped little-endian ELF64, without executing it.
export function symbols(elf){
  const section=i=>Number(elf.readBigUInt64LE(40))+i*elf.readUInt16LE(58)
  const result=new Map
  for(let i=0;i<elf.readUInt16LE(60);i++){
    const table=section(i)
    if(elf.readUInt32LE(table+4)!==2)continue
    const strings=Number(elf.readBigUInt64LE(section(elf.readUInt32LE(table+40))+24))
    const at=Number(elf.readBigUInt64LE(table+24)),len=Number(elf.readBigUInt64LE(table+32)),stride=Number(elf.readBigUInt64LE(table+56))
    for(let p=at;p<at+len;p+=stride){
      const nameAt=strings+elf.readUInt32LE(p),name=elf.subarray(nameAt,elf.indexOf(0,nameAt)).toString()
      if(!name)continue
      const address=elf.readBigUInt64LE(p+8),size=Number(elf.readBigUInt64LE(p+16)),owner=section(elf.readUInt16LE(p+6))
      if(owner+32>elf.length)continue
      const offset=Number(elf.readBigUInt64LE(owner+24)+address-elf.readBigUInt64LE(owner+16))
      result.set(name,{address,size,offset})
    }
  }
  return result
}
