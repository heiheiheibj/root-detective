#!/usr/bin/env node
/**
 * 把 App_Data/dict.db 转成前端可懒加载的词典分片。
 *
 * 词形按首字母分片，中文释义按释义开头汉字所在的 Unicode 区段分片。
 * 这样前端查英文时只取一个小文件，查中文时也不需要把整本词典搬进内存。
 */
import { DatabaseSync } from 'node:sqlite'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../..')
const dbPath = join(root, 'App_Data', 'dict.db')
const outDir = join(root, 'public', 'dict-shards')

if (!existsSync(dbPath)) {
  console.error(`[dict] 未找到数据库：${dbPath}`)
  process.exit(1)
}

const db = new DatabaseSync(dbPath, { readOnly: true })
const wordShards = new Map()
const meaningShards = new Map()

function wordKey(word) {
  const compact = String(word).toLowerCase().replace(/[^a-z0-9]/g, '')
  return compact.slice(0, 1) || '_'
}

function meaningKeys(meaning) {
  const keys = new Set()
  for (const match of String(meaning).matchAll(/[\u3400-\u9fff\uf900-\ufaff]/g)) {
    keys.add((match[0].codePointAt(0) >> 8).toString(16))
  }
  return keys.size ? keys : new Set(['other'])
}

function add(map, key, entry) {
  const list = map.get(key)
  if (list) list.push(entry)
  else map.set(key, [entry])
}

const rows = db.prepare(`
  SELECT w.word, w.phonetic, w.meaning, c.part1, c.part2
  FROM words w
  LEFT JOIN compounds c ON c.word_lower = w.word_lower
`).all()

for (const row of rows) {
  const entry = {
    word: String(row.word ?? ''),
    phonetic: String(row.phonetic ?? ''),
    meaning: String(row.meaning ?? ''),
    ...(row.part1 != null && row.part2 != null
      ? { compound: { parts: [String(row.part1), String(row.part2)] } }
      : {}),
  }
  add(wordShards, wordKey(entry.word), entry)
  // 中文查询不一定从释义开头开始。把词条放入释义中出现的每个汉字区段，
  // 这样按查询首字取一个分片后，仍能在其中找到完整的中文短语。
  for (const key of meaningKeys(entry.meaning)) add(meaningShards, key, entry)
}

rmSync(outDir, { recursive: true, force: true })
mkdirSync(join(outDir, 'word'), { recursive: true })
mkdirSync(join(outDir, 'meaning'), { recursive: true })

function writeShards(map, dir) {
  for (const [key, entries] of map) {
    entries.sort((a, b) => a.word.length - b.word.length || a.word.localeCompare(b.word, 'en'))
    const path = join(outDir, dir, `${key}.json`)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify(entries), 'utf8')
  }
}

writeShards(wordShards, 'word')
writeShards(meaningShards, 'meaning')
writeFileSync(join(outDir, 'manifest.json'), JSON.stringify({
  version: 1,
  rows: rows.length,
  wordShards: wordShards.size,
  meaningShards: meaningShards.size,
}), 'utf8')

db.close()
console.log(`[dict] 已生成 ${rows.length} 条词典记录，词形分片 ${wordShards.size} 个，释义分片 ${meaningShards.size} 个`)
