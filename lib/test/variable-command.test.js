const { test } = require('node:test')
const assert = require('node:assert/strict')
const vm = require('node:vm')
const fs = require('node:fs')
const { parseVariable } = require('../variable-command')

test('setvar supports equals, colon and whitespace without losing embedded separators', () => {
  for (const input of ['auto_status_view=no-dl', 'AUTO_STATUS_VIEW : no-dl', 'AUTO_STATUS_VIEW no-dl'])
    assert.deepEqual(parseVariable(input), { key: 'AUTO_STATUS_VIEW', value: 'no-dl' })
  assert.deepEqual(parseVariable('EXAMPLE=a=b:c'), { key: 'EXAMPLE', value: 'a=b:c' })
  assert.equal(parseVariable('AUTO_STATUS_VIEW on').value, 'no-dl')
  assert.equal(parseVariable('AUTO_STATUS_VIEW OFF').value, 'false')
  for (const input of [undefined, null, '', 'KEY', '=value', 'KEY=', 'KEY : ', '1KEY=value'])
    assert.equal(parseVariable(input), null)
})

function fixture() {
  const commands=[],saved=[],replies=[],states={7:{env:{AUTO_STATUS_VIEW:'false'}}}
  let fail=false
  const library={bot:(spec,handler)=>commands.push({spec,handler}),
    setVar:async(value,id)=>{if(fail)throw Error('isolated store failure');saved.push({value,id})},
    lang:{plugins:{getvar:{},delvar:{},setvar:{desc:'Set a variable'}}}}
  vm.runInNewContext(fs.readFileSync(require.resolve('../../plugins/vars'),'utf8'),{
    require:name=>name==='../lib'?library:name==='../lib/config'?states:require(name.replace('../lib/','../')),
  })
  const command=commands.find(c=>c.spec.pattern?.startsWith('setvar'))
  const own={id:7,jid:'123@s.whatsapp.net',message:{key:{fromMe:true,id:'owner-1',remoteJid:'123@s.whatsapp.net'}},send:async text=>replies.push(text)}
  return {commands,saved,replies,states,own,run:command.handler,fail:()=>{fail=true}}
}

test('actual setvar plugin saves and applies status setting to the correct live session', async()=>{
  const f=fixture();await f.run(f.own,'AUTO_STATUS_VIEW:on')
  assert.equal(f.saved.length,1);assert.equal(f.saved[0].id,7)
  assert.equal(f.saved[0].value.AUTO_STATUS_VIEW,'no-dl')
  assert.equal(f.states[7].env.AUTO_STATUS_VIEW,'no-dl')
  assert.equal(f.replies[0],'AUTO_STATUS_VIEW updated.')
})
test('owner text fallback accepts .setvar, deduplicates and denies other users',async()=>{
  const f=fixture(),fallback=f.commands.find(c=>c.spec.type==='setvarOwner')
  f.own.text='.setvar AUTO_STATUS_VIEW=no-dl'
  await fallback.handler(f.own);await f.run(f.own,'AUTO_STATUS_VIEW=no-dl')
  assert.equal(f.saved.length,1)
  await f.run({...f.own,message:{key:{fromMe:false,id:'intruder',remoteJid:'999@s.whatsapp.net'}}},'AUTO_STATUS_VIEW=false')
  assert.equal(f.saved.length,1)
})
test('missing input, group commands and failed storage do not mutate settings',async()=>{
  for(const scenario of ['missing','group','failed']){
    const f=fixture();if(scenario==='group')f.own.isGroup=true;if(scenario==='failed')f.fail()
    await f.run(f.own,scenario==='missing'?undefined:'AUTO_STATUS_VIEW=no-dl')
    assert.equal(f.saved.length,0);assert.equal(f.states[7].env.AUTO_STATUS_VIEW,'false');assert.equal(f.replies.length,1)
  }
})
test('secret values are not echoed in setvar confirmation',async()=>{
  const f=fixture();await f.run(f.own,'EXAMPLE_API_KEY=isolated-test-value')
  assert.equal(f.saved.length,1);assert.ok(f.replies.every(text=>!text.includes('isolated-test-value')))
})

test('owner setvar turns disabled viewing on and emits one receipt for a redelivered status',async()=>{
  const f=fixture(),receipts=[];let dispatch
  const socket={ev:{process:fn=>{dispatch=fn}},sendReceipt:async(...args)=>receipts.push(args)}
  require('../status-viewer').attach(socket,{getSettings:()=>f.states[7].env})
  socket.ev.process(async()=>{})
  const event={'messages.upsert':{type:'notify',messages:[{key:{remoteJid:'status@broadcast',participant:'456@lid',id:'isolated-status'},messageTimestamp:Math.floor(Date.now()/1000),message:{conversation:'Isolated test'}}]}}
  await dispatch(event);await new Promise(resolve=>setImmediate(resolve));assert.equal(receipts.length,0)
  await f.run(f.own,'AUTO_STATUS_VIEW=on')
  await dispatch(event);await new Promise(resolve=>setImmediate(resolve));assert.equal(receipts.length,1)
  assert.deepEqual(receipts[0],['status@broadcast','456@lid',['isolated-status'],'read'])
  await dispatch(event);await new Promise(resolve=>setImmediate(resolve));assert.equal(receipts.length,1)
})
