import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import {isFileLoadingAllowed,resolveConfig} from 'vite'

test('development server can serve page sources and excludes local author inputs',async()=>{
  const config=await resolveConfig({logLevel:'silent'},'serve')
  const allowed=name=>isFileLoadingAllowed(config,path.join(config.root,name))
  for(const file of ['src/pages/Home.tsx','public/lab/zm.c'])assert.equal(allowed(file),true,file)
  for(const file of ['.author.local/native/example.c','.author.local/client/example.tsx','.author.local/tests/example.mjs','.env','.env.local','.git/config','private.pem'])assert.equal(allowed(file),false,file)
})
