import axios from 'axios'

// Import this first: every signed Flickr call the app makes is then answered here, by method name, and nothing ever leaves the Mac.
export type Reply = (params: URLSearchParams) => Record<string, unknown>
export const replies: Record<string, Reply> = {}
export const asked: string[] = []
export const answers = { afterMs: 0 }   // how long each answer takes

const create = axios.create.bind(axios)
;(axios as unknown as { create: unknown }).create = (config: object) => create({ ...config, adapter: async (c: { url?: string }) => {
  const params = new URL(c.url!).searchParams, method = params.get('method') ?? ''
  asked.push(method)
  if (answers.afterMs) await new Promise(r => setTimeout(r, answers.afterMs))
  const reply = replies[method]
  return { data: reply ? { stat: 'ok', ...reply(params) } : { stat: 'fail', message: `Not pretended: ${method}` }, status: 200, statusText: 'OK', headers: {}, config: c }
} } as never)
