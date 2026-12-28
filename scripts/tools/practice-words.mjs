// The checked-in snapshot keeps study available without an IIS/Python dictionary.
import { readFileSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { fileURLToPath } from 'node:url'

const path = rel => fileURLToPath(new URL('../../' + rel, import.meta.url))
const read = rel => JSON.parse(readFileSync(path(rel), 'utf8'))
const source = new Set(read('scripts/verify-independent/out/exam-words.json'))
const corrections = new Map(Object.entries(read('src/domain/content/spelling-corrections.json')))
const exam = new Set([...source].map(key => corrections.get(key) ?? key))
const roots = new Set(read('src/domain/content/words.json').map(w => w.word.toLowerCase()))
const compounds = new Set(read('src/domain/content/compounds.json').words.map(row => row[0]).filter(w => !roots.has(w)))
const out = 'src/domain/content/practice-words.json'
const normalize = s => s.toLowerCase().replace(/[^a-z]/g, '')

// Keep standard punctuation and common senses where the dictionary lists an abbreviation first.
const edits = {
  cdrom: ['CD-ROM', '只读光盘'], firstrate: ['first-rate', '一流的，极好的'],
  f: ['F', '英文字母表的第六个字母'], upsidedown: ['upside-down', '颠倒的，倒置的'],
  socalled: ['so-called', '所谓的'], tshirt: ['T-shirt', 'T恤衫'], xray: ['X-ray', 'X 射线，X 光'],
  ie: ['i.e.', '也就是，换句话说'], bc: ['B.C.', '公元前'], pm: ['p.m.', '午后，下午'],
  will: ['will', '将要，愿意；意志'], go: ['go', '去，走'], give: ['give', '给，给予'],
  make: ['make', '制作，使得'], say: ['say', '说，讲'], get: ['get', '得到，变得'],
  as: ['as', '作为；当……时'], this: ['this', '这，这个'], time: ['time', '时间，次数'],
  take: ['take', '拿，带走；花费'], find: ['find', '找到，发现'], like: ['like', '喜欢；像'],
  a: ['a', '一个，一件（不定冠词）'], i: ['I', '我（主格）'], am: ['am', '是（与 I 连用）'],
  the: ['the', '这个，那个（定冠词）'], can: ['can', '能，可以；罐头'], good: ['good', '好的，优良的'],
  apple: ['apple', '苹果'], book: ['book', '书；预订'], play: ['play', '玩，演奏；戏剧'],
  work: ['work', '工作；作品'], study: ['study', '学习，研究；书房'], help: ['help', '帮助，帮忙'],
  happy: ['happy', '快乐的，幸福的'], eye: ['eye', '眼睛，视力'], year: ['year', '年，年份'],
  china: ['China', '中国'], shanghai: ['Shanghai', '上海'], vector: ['vector', '向量，矢量；传播媒介'],
  wrench: ['wrench', '扳手；猛扭，扭伤'], reservoir: ['reservoir', '水库，蓄水池；储备'],
  dr: ['Dr', '博士，医生（称谓）'], vcd: ['VCD', '视频光盘'], aids: ['AIDS', '艾滋病'],
  data: ['data', '数据，资料'], path: ['path', '小路，路径'], device: ['device', '设备，装置'],
  mode: ['mode', '方式，模式'], install: ['install', '安装，设置'], edit: ['edit', '编辑，修改'],
  verify: ['verify', '核实，查证'], cance: ['Cance', '坎斯（人名）'], grants: ['grants', '补助金，拨款'],
  mean: ['mean', '意思是，意味着；刻薄的'], meet: ['meet', '遇见，会面；满足'],
  kid: ['kid', '小孩；开玩笑'], miss: ['miss', '想念，错过；未击中'], hello: ['hello', '你好，喂'],
  hi: ['hi', '嗨，你好'], mouse: ['mouse', '老鼠；鼠标'], cat: ['cat', '猫'], dog: ['dog', '狗'],
  goose: ['goose', '鹅'], donkey: ['donkey', '驴'], bird: ['bird', '鸟'], bee: ['bee', '蜜蜂'],
  blue: ['blue', '蓝色的；忧郁的'], noodle: ['noodle', '面条'], spoon: ['spoon', '勺子，调羹'],
  school: ['school', '学校；上学'], rain: ['rain', '雨；下雨'], read: ['read', '读，阅读'],
  word: ['word', '单词，词语；消息'], room: ['room', '房间；空间'], table: ['table', '桌子；表格'],
  chair: ['chair', '椅子；主席'], bus: ['bus', '公共汽车'], run: ['run', '跑；运转，经营'],
  milk: ['milk', '牛奶；挤奶'], cream: ['cream', '奶油；乳霜'], ice: ['ice', '冰；使冷却'],
  paper: ['paper', '纸，报纸；论文'], may: ['may', '可能，可以'], march: ['march', '行进，游行'],
  crew: ['crew', '全体船员，机组人员；工作组'], drunk: ['drunk', '喝醉的；drink 的过去分词'],
  innocent: ['innocent', '无辜的，天真的'], nasty: ['nasty', '令人不快的，恶劣的'],
  he: ['he', '他'],
}
function gloss(raw) {
  const senses = raw.replace(/\\n/g, '；').split(/[;；]/).filter(t => !t.trim().startsWith('['))
    .map(t => t.replace(/^\s*[a-z.]{1,8}\.\s*/i, '').trim().split(/[,，]/).slice(0, 2).map(s => s.trim()).join('，'))
    .filter(Boolean)
  return [...new Set(senses)].slice(0, 2).join('；') || raw
}
if (process.argv.includes('--build')) {
  const db = new DatabaseSync(path('App_Data/dict.db'), { readOnly: true })
  const get = db.prepare('SELECT word, phonetic, meaning, bnc FROM words WHERE word_lower=?')
  const rows = []
  for (const key of exam) {
    if (roots.has(key) || compounds.has(key)) continue
    const edit = edits[key]
    const row = get.get(edit?.[0].toLowerCase() ?? key) ?? get.get(key)
    if (!row && !edit) throw Error('Missing ' + key)
    rows.push([edit?.[0] ?? row.word, row?.phonetic ?? '', edit?.[1] ?? gloss(row.meaning), row?.bnc || 999999])
  }
  db.close()
  rows.sort((a,b) => a[3]-b[3] || a[0].localeCompare(b[0], 'en'))
  writeFileSync(path(out), '[\n' + rows.map(row => JSON.stringify(row.slice(0,3))).join(',\n') + '\n]\n')
}
const extra = read(out)
const simple = new Set(extra.map(row => normalize(row[0])))
if (simple.size !== extra.length || extra.some(([w,p,m]) => !w.trim() || !m.trim() || /\uFFFD|DOS[内外]部命令/.test(w+p+m))) {
  throw Error('Duplicate, empty or damaged practice entry')
}
for (const [typo, target] of corrections) {
  if (!source.has(typo) || !source.has(target) || simple.has(typo) || !simple.has(target)) {
    throw Error('Invalid spelling correction: ' + typo)
  }
}
const totals = [roots,compounds,simple].map(set => [...exam].filter(w => set.has(w)).length)
const missing = [...exam].filter(w => !roots.has(w) && !compounds.has(w) && !simple.has(w))
const rate = 100 * (1 - missing.length / exam.size)
console.log('原始考试词 ' + source.size + '，纠错合并 ' + (source.size - exam.size) + '，独立练习占原表 ' + (100 * (exam.size - missing.length) / source.size).toFixed(2) + '%')
console.log('纠错去重后 ' + exam.size + '，词根题 ' + totals[0] + '，复合题 ' + totals[1] + '，整词题 ' + totals[2] + '，覆盖 ' + rate.toFixed(2) + '%')
console.log('本地词库 ' + roots.size + ' + ' + compounds.size + ' + ' + simple.size + '，未覆盖', missing)
if (rate < 95 || totals.reduce((a,b) => a+b,0) !== exam.size - missing.length) process.exitCode = 1
