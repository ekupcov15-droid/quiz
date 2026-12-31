// замена Supabase: всё идёт через ноутбук
export function createClient() {
  const id = Math.random().toString(36).slice(2)
  const handlers = {}
  let started = false
  const channel = {
    on(type, { event }, fn) { handlers[event] = fn; return channel },
    subscribe(cb) {
      const es = new EventSource('/events?id=' + id)
      es.onopen = () => { if (!started) { started = true; cb('SUBSCRIBED') } }
      es.onmessage = e => { const m = JSON.parse(e.data); handlers[m.event]?.({ payload: m.payload }) }
    },
    send({ event, payload }) {
      fetch('/send?id=' + id, { method: 'POST', body: JSON.stringify({ event, payload }) })
    }
  }
  // счёт хранится на странице ведущего, в базу ничего писать не нужно
  const from = table => {
    const q = {
      then(ok, fail) {
        const data = table === 'questions' ? fetch('/questions.json').then(r => r.json()) : Promise.resolve([])
        return data.then(d => ({ data: d, error: null })).then(ok, fail)
      }
    }
    for (const m of ['select', 'order', 'upsert', 'insert', 'update', 'eq', 'limit']) q[m] = () => q
    return q
  }
  return { channel: () => channel, from }
}
