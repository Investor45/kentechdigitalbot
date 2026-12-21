const {test}=require('node:test')
const assert=require('node:assert/strict')
const {socketOptions}=require('../connection-policy')

test('unbounded legacy IQ waits receive a finite timeout without replacing authentication or filters',()=>{
  const auth={creds:{private:'not-logged'}},filter=()=>true,getMessage=async()=>({})
  for(const timeout of [undefined,null,0,-1,Infinity,NaN,120000]) {
    const original={auth,shouldIgnoreJid:filter,getMessage,defaultQueryTimeoutMs:timeout}
    const options=socketOptions(original,{})
    assert.equal(options.defaultQueryTimeoutMs,15000)
    assert.equal(options.auth,auth);assert.equal(options.shouldIgnoreJid,filter)
    assert.equal(options.getMessage,getMessage);assert.equal(original.defaultQueryTimeoutMs,timeout)
  }
  assert.equal(socketOptions({defaultQueryTimeoutMs:30000},{}).defaultQueryTimeoutMs,30000)
})

test('explicit auto-view admits live statuses while retaining every other ignore decision',()=>{
  const context={},calls=[]
  function filter(jid,flag){assert.equal(this,context);calls.push([jid,flag]);return jid.endsWith('@broadcast')}
  for(const mode of ['no-dl','true','only-view 123','hide-view no-dl']){
    const input={shouldIgnoreJid:filter}
    const options=socketOptions(input,{AUTO_STATUS_VIEW:mode})
    assert.equal(options.shouldIgnoreJid('status@broadcast'),false)
    assert.equal(options.shouldIgnoreJid.call(context,'other@broadcast','flag'),true)
    assert.equal(options.shouldIgnoreJid.call(context,'123@s.whatsapp.net','flag'),false)
    assert.equal(input.shouldIgnoreJid,filter)
  }
  assert.equal(calls.length,8)
  for(const mode of ['', 'false','off','0'])
    assert.equal(socketOptions({shouldIgnoreJid:filter},{AUTO_STATUS_VIEW:mode}).shouldIgnoreJid,filter)
  assert.equal(socketOptions({}, {AUTO_STATUS_VIEW:'no-dl'}).shouldIgnoreJid,undefined)
})

test('managed bots skip history downloads while standalone history preferences and live filters remain intact',()=>{
  const history=()=>true,live=()=>false
  const input={shouldSyncHistoryMessage:history,shouldIgnoreJid:live,syncFullHistory:true}
  const managed=socketOptions(input,{BOT_INSTANCE_ID:'a'.repeat(32)})
  assert.equal(managed.shouldSyncHistoryMessage({syncType:3}),false)
  assert.equal(managed.syncFullHistory,false);assert.equal(managed.shouldIgnoreJid,live)
  assert.equal(input.shouldSyncHistoryMessage,history);assert.equal(input.syncFullHistory,true)
  const standalone=socketOptions(input,{BOT_INSTANCE_ID:'personal-bot'})
  assert.equal(standalone.shouldSyncHistoryMessage,history);assert.equal(standalone.syncFullHistory,true)
})
