const {test}=require('node:test'),assert=require('node:assert/strict')
const vm=require('node:vm'),fs=require('node:fs')

test('actual status command preserves on/download, off and explicit no-dl modes',async()=>{
  const registrations=[],saved=[]
  const lang=new Proxy(()=>'',{get:()=>lang})
  const library={bot:(spec,handler)=>registrations.push({spec,handler}),lang,
    setVar:async(values,id)=>saved.push({values,id})}
  vm.runInNewContext(fs.readFileSync(require.resolve('../../plugins/misc'),'utf8'),{require:()=>library})
  const command=registrations.find(x=>x.spec.pattern==='status ?(.*)')
  assert.equal(command.spec.fromMe,true)
  const message={id:7,send:async()=>{}}
  for(const [input,expected]of [['on','true'],[' ON ','true'],['off','false'],['no-dl','no-dl'],['only-view 123','only-view 123']]){
    await command.handler(message,input)
    assert.equal(saved.at(-1).id,7);assert.equal(saved.at(-1).values.AUTO_STATUS_VIEW,expected)
  }
})
