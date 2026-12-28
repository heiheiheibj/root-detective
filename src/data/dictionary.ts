/**
 * 纯前端兜底词典。
 *
 * 主词库命中失败后，按首字母或中文释义区段懒加载 public/dict-shards/ 下的
 * 小 JSON 文件。这样开发和静态部署都不需要 ASP.NET、Node 或 Python 接口。
 */
export type DictEntry = { word: string; phonetic: string; meaning: string; compound?: { parts: string[] } }
export type DictResult = { entry: DictEntry | null; suggestions: DictEntry[]; unavailable?: boolean }

const shardCache = new Map<string, Promise<DictEntry[]>>()

function normalizeWord(word: string) {
  return word.trim().toLowerCase()
}

function wordShardKey(word: string) {
  return normalizeWord(word).replace(/[^a-z0-9]/g, '').slice(0, 1) || '_'
}

function firstCjk(word: string) {
  return word.match(/[\u3400-\u9fff\uf900-\ufaff]/)?.[0] ?? ''
}

function meaningShardKey(word: string) {
  const char = firstCjk(word)
  return char ? (char.codePointAt(0)! >> 8).toString(16) : 'other'
}

function isEntry(value: unknown): value is DictEntry {
  if (!value || typeof value !== 'object') return false
  const item = value as Partial<DictEntry>
  return typeof item.word === 'string' && item.word.trim().length > 0 &&
    typeof item.meaning === 'string' && item.meaning.trim().length > 0
}

async function loadShard(path: string): Promise<DictEntry[]> {
  const cached = shardCache.get(path)
  if (cached) return cached

  const pending = (async () => {
    // 分片 Promise 会被多个查询共享。不要把某个查询的 AbortSignal 传给
    // 共享 fetch，否则 React StrictMode 的 effect 清理会让后续查询拿到
    // 一个已经被中止的缓存 Promise。
    const res = await fetch(path)
    // 没有对应前缀分片代表本地词典没有候选词，不算服务故障。
    if (res.status === 404) return []
    if (!res.ok) throw Error('Dictionary shard unavailable')
    const data = await res.json() as unknown
    if (!Array.isArray(data)) throw Error('Invalid dictionary shard')
    return data.filter(isEntry).map((item) => ({
      word: item.word,
      phonetic: typeof item.phonetic === 'string' ? item.phonetic : '',
      meaning: item.meaning,
      ...(item.compound?.parts?.length === 2 ? { compound: { parts: item.compound.parts } } : {}),
    }))
  })()

  shardCache.set(path, pending)
  try {
    return await pending
  } catch (error) {
    shardCache.delete(path)
    throw error
  }
}

function withAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise
  if (signal.aborted) return Promise.reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
  return new Promise<T>((resolve, reject) => {
    const abort = () => reject(signal.reason ?? new DOMException('Aborted', 'AbortError'))
    const cleanup = () => signal.removeEventListener('abort', abort)
    signal.addEventListener('abort', abort, { once: true })
    promise.then(
      (value) => { cleanup(); resolve(value) },
      (error) => { cleanup(); reject(error) },
    )
  })
}

export function clearDictionaryCache() {
  shardCache.clear()
}

function sortSuggestions(items: DictEntry[]) {
  return [...items].sort((a, b) => a.word.length - b.word.length || a.word.localeCompare(b.word, 'en')).slice(0, 8)
}

export async function lookupDict(word: string, signal?: AbortSignal): Promise<DictResult> {
  const q = word.trim()
  if (!q) return { entry: null, suggestions: [] }

  try {
    const normalized = normalizeWord(q)
    const shard = firstCjk(q)
      ? await withAbort(loadShard(`/dict-shards/meaning/${meaningShardKey(q)}.json`), signal)
      : await withAbort(loadShard(`/dict-shards/word/${wordShardKey(q)}.json`), signal)

    const exact = shard.find((item) => normalizeWord(item.word) === normalized)
    if (exact) return { entry: exact, suggestions: [] }

    const suggestions = firstCjk(q)
      ? sortSuggestions(shard.filter((item) => item.meaning.includes(q)))
      : sortSuggestions(shard.filter((item) => normalizeWord(item.word).startsWith(normalized)))
    return { entry: null, suggestions }
  } catch {
    return { entry: null, suggestions: [], unavailable: true }
  }
}
