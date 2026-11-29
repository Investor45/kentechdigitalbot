const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const vm = require('node:vm')
const { createChoices } = require('../download-choice')
const { translate } = require('../translation')
const { downloadFallback } = require('../youtube-fallback')

test('quality numbers are isolated, validated, expire, and only deliver once concurrently', async () => {
  let time = 0, calls = 0, release
  const choices = createChoices({ now: () => time, ttl: 100 })
  const sent = []
  const message = { jid: 'group', participant: 'alice', send: async text => { sent.push(text); return { key: { id: 'menu' } } } }
  const deliver = async () => { calls++; await new Promise(resolve => { release = resolve }) }
  await choices.offer(message, [{ text: 'HD' }], 'Quality', deliver)
  assert.equal(await choices.select({ ...message, participant: 'bob' }, '1'), false)
  assert.equal(await choices.select({ ...message, jid: 'other' }, '1'), false)
  assert.equal(await choices.select({ ...message, reply_message: { id: 'unrelated' } }, '1'), false)
  await choices.select(message, '2')
  assert.equal(calls, 0)
  const pending = choices.select(message, '1')
  assert.equal(await choices.select(message, '1'), false)
  await new Promise(resolve => setImmediate(resolve))
  release(); await pending
  assert.equal(calls, 1)
  assert.equal(await choices.select(message, '1'), false)
  await choices.offer(message, [{ text: 'SD' }], 'Quality', deliver)
  time = 100
  assert.equal(await choices.select(message, '1'), false)
})

test('failed deliveries can be retried and a new platform menu replaces the old menu', async () => {
  const choices = createChoices(), message = { jid: 'chat', send: async () => ({ key: { id: 'menu' } }) }
  let calls = 0
  await choices.offer(message, [{ text: 'HD' }], 'Facebook', async () => { calls++; if (calls === 1) throw new Error('network') })
  await choices.select(message, '1'); await choices.select(message, '1')
  assert.equal(calls, 2)
  await choices.offer(message, [{ text: 'HD' }], 'Facebook', () => assert.fail('stale menu'))
  await choices.offer(message, [{ text: '480p' }], 'YouTube', async () => { calls++ })
  await choices.select(message, '1')
  assert.equal(calls, 3)
})

test('translation joins all sentences, defaults source detection, and rejects bad responses', async () => {
  const result = await translate('Bonjour. Salut.', 'en', undefined, { get: async (url, options) => {
    assert.equal(options.params.sl, 'auto'); assert.equal(options.params.tl, 'en')
    assert.equal(options.params.q, 'Bonjour. Salut.'); assert.equal(options.timeout, 15000)
    return { data: [[['Hello. ', 'Bonjour.'], ['Hi.', 'Salut.']]] }
  } })
  assert.equal(result, 'Hello. Hi.')
  await assert.rejects(translate('hello', 'invalid code'), /language code/)
  await assert.rejects(translate('hello', 'en', 'auto', { get: async () => ({ data: '<html>' }) }), /unavailable/)
})

test('translation falls back after rate limiting for detected and explicit source languages', async () => {
  for (const from of ['auto', 'fr']) {
    const result = await translate('Bonjour le monde', 'en', from, { get: async url => {
      if (url.endsWith('/single')) throw new Error('429')
      return { data: from === 'auto' ? [['Hello world', 'fr']] : ['Hello world'] }
    } })
    assert.equal(result, 'Hello world')
  }
})

async function plugin(name, library, dependencies = {}) {
  const entries = []
  vm.runInNewContext(await fs.readFile(path.join(__dirname, '../../plugins', name), 'utf8'), {
    require: name => name === '../lib' || name === '../lib/' ? { ...library, bot: (options, handler) => entries.push({ options, handler }) } : dependencies[name],
  })
  return entries
}

test('Facebook command and numeric event deliver the chosen quality', async () => {
  const choices = createChoices(), delivered = [], sent = []
  const entries = await plugin('facebook.js', {
    isUrl: text => text, facebook: async () => [{ url: 'https://cdn.example/sd', quality: 'SD' }, { url: 'https://cdn.example/hd', quality: 'HD' }],
    lang: { plugins: { fb: { desc: 'Facebook', quality: 'Quality' } } },
  }, { '../lib/download-choice': { choices }, '../lib/download-presentation': { sendDownloadedUrl: async (_, source, url) => delivered.push([source, url]) } })
  const message = { jid: 'chat', participant: 'user', send: async text => { sent.push(text); return { key: { id: 'menu' } } } }
  await entries[0].handler(message, 'https://facebook.com/video')
  await entries[1].handler({ ...message, text: '2' })
  assert.deepEqual(delivered, [['facebook', 'https://cdn.example/hd']])
})

test('trt handles no quote and translates with no context or language arguments', async () => {
  const sent = [], calls = []
  const entries = await plugin('trt.js', { lang: { plugins: { trt: { desc: 'Translate', usage: 'Reply to text' } } } },
    { '../lib/translation': { translate: async (...args) => { calls.push(args); return 'Hello' } } })
  const message = { send: async text => sent.push(text) }
  await entries[0].handler(message)
  assert.equal(sent[0], 'Reply to text')
  await entries[0].handler({ ...message, reply_message: { text: 'Bonjour' } })
  assert.equal(calls[0][1], 'en'); assert.equal(sent[1], 'Hello')
})

test('ytv numeric choices and old menu commands use the shared video downloader', async () => {
  const choices = createChoices(), downloaded = [], delivered = []
  const id = '5yMPFXf7trs'
  const entries = await plugin('y2mate.js', { lang: { plugins: { y2mate: {} } } }, {
    '../lib/download-choice': { choices },
    '../lib/youtube-download': { youtubeId: () => id, downloadYouTube: async (...args) => { downloaded.push(args); return Buffer.from('video') } },
    '../lib/download-presentation': { sendDownload: async (...args) => delivered.push(args) },
  })
  const message = { jid: 'chat', send: async () => ({ key: { id: 'menu' } }) }
  await entries[0].handler(message, `https://youtu.be/${id}`)
  await choices.select(message, '3')
  assert.equal(downloaded[0][0], id); assert.equal(downloaded[0][1].videoQuality, '720p')
  assert.equal(delivered[0][1], 'youtube'); assert.equal(delivered[0][4], 'video')
  await entries[0].handler(message, `y2mate;480p;${id}`)
  assert.equal(downloaded[1][1].videoQuality, '480p')
})

test('YouTube fallback bounds quality and process time, validates bytes, and cleans scratch files', async () => {
  let directory
  const buffer = await downloadFallback('5yMPFXf7trs', { videoQuality: '720p' }, async (_, args, options) => {
    assert.equal(options.timeout, 150000)
    assert.match(args[args.indexOf('-f') + 1], /height<=720/)
    const output = args[args.indexOf('-o') + 1].replace('%(ext)s', 'mp4')
    directory = path.dirname(output)
    await fs.writeFile(output, Buffer.from('0000ftypisom0000'))
  })
  assert.equal(buffer.toString('ascii', 4, 8), 'ftyp')
  await assert.rejects(fs.access(directory))
  await assert.rejects(downloadFallback('5yMPFXf7trs', {}, async (_, args) => {
    const output = args[args.indexOf('-o') + 1].replace('%(ext)s', 'mp4')
    directory = path.dirname(output)
    await fs.writeFile(output, '<html>not a video</html>')
  }), /Invalid/)
  await assert.rejects(fs.access(directory))
})

test('quality selection follows raw sender keys and nested menu IDs across device wrappers', async () => {
  const choices=createChoices(),sent=[],delivered=[]
  const command={jid:'group@g.us',participant:'wrapper@lid',message:{key:{remoteJid:'group@g.us',participant:'alice:1@s.whatsapp.net'}},send:async text=>{sent.push(text);return {message:{key:{id:'menu-key'}}}}}
  await choices.offer(command,[{text:'HD'}],'Choose',async m=>delivered.push(m))
  const reply={...command,participant:'other@lid',message:{key:{remoteJid:'group@g.us',participant:'alice:2@s.whatsapp.net'},message:{extendedTextMessage:{text:'1',contextInfo:{stanzaId:'menu-key'}}}}}
  assert.equal(await choices.select({...reply,message:{...reply.message,key:{...reply.message.key,participant:'bob@s.whatsapp.net'}}}),false)
  assert.equal(await choices.select({...reply,reply_message:{key:{id:'other-menu'}}}),false)
  assert.equal(await choices.select(reply),true)
  assert.equal(delivered.length,1);assert.match(sent[1],/Downloading/)
})

test('trt supports inline and original quoted-message text', async () => {
  const calls=[],sent=[]
  const entries=await plugin('trt.js',{lang:{plugins:{trt:{usage:'Reply to text'}}}},{'../lib/translation':{translate:async (...args)=>{calls.push(args);return 'Translated'}}})
  const message={send:async text=>sent.push(text)}
  await entries[0].handler(message,'en Bonjour le monde')
  assert.deepEqual(calls[0],['Bonjour le monde','en',undefined])
  await entries[0].handler({...message,message:{message:{extendedTextMessage:{contextInfo:{quotedMessage:{conversation:'Hello world'}}}}}},'fr')
  assert.deepEqual(calls[1],['Hello world','fr',undefined]);assert.equal(sent.length,2)
})

test('an explicitly failed media send leaves the quality menu retryable',async()=>{
 const choices=createChoices(),message={jid:'chat',send:async()=>({key:{id:'menu'}})};let attempts=0
 await choices.offer(message,[{text:'HD'}],'Quality',async()=>++attempts===1?false:{key:{id:'sent'}})
 assert.equal(await choices.select(message,'1'),true)
 assert.equal(await choices.select(message,'1'),true)
 assert.equal(attempts,2)
 assert.equal(await choices.select(message,'1'),false)
})
