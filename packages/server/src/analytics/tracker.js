// Website tracker served at /script.js. Speaks Umami's tracker API (data-website-id, data-umami-event,
// window.umami.track), so a site switches by changing the script's URL. No cookies, no storage.
(() => {
  const script = document.currentScript
  if (!script)
    return
  const attr = name => script.getAttribute(`data-${name}`)
  const website = attr('website-id')
  const host = (attr('host-url') || new URL(script.src).origin).replace(/\/$/, '')
  const endpoint = `${host}/ingest/events`
  const domains = (attr('domains') || '').split(',').map(d => d.trim()).filter(Boolean)
  const autoTrack = attr('auto-track') !== 'false'
  const respectDnt = attr('do-not-track') === 'true'
  const excludeSearch = attr('exclude-search') === 'true'
  const excludeHash = attr('exclude-hash') === 'true'
  const tag = attr('tag') || undefined
  const origin = location.origin

  const normalize = (raw) => {
    try {
      const url = new URL(raw, location.href)
      if (excludeSearch)
        url.search = ''
      if (excludeHash)
        url.hash = ''
      return url.toString()
    }
    catch {
      return raw
    }
  }
  // Same-origin referrers are internal navigation, not a source.
  const stripOrigin = url => url && (url === origin || url.startsWith(`${origin}/`)) ? url.slice(origin.length) : url

  let currentUrl = normalize(location.href)
  let currentRef = document.referrer
  let identity

  const disabled = () => {
    const dnt = navigator.doNotTrack || window.doNotTrack
    try {
      if (localStorage.getItem('umami.disabled'))
        return true
    }
    catch {}
    return !website
      || (domains.length > 0 && !domains.includes(location.hostname))
      || (respectDnt && (dnt === '1' || dnt === 'yes'))
  }

  const payload = () => ({
    website,
    hostname: location.hostname,
    url: currentUrl,
    referrer: stripOrigin(currentRef),
    title: document.title,
    language: navigator.language,
    screen: `${screen.width}x${screen.height}`,
    tag,
    id: identity,
  })

  const send = async (body, type = 'event') => {
    if (disabled() || !body)
      return
    try {
      // text/plain keeps it a simple request: no CORS preflight. keepalive survives a page change.
      await fetch(endpoint, { method: 'POST', keepalive: true, body: JSON.stringify({ type, payload: body }), headers: { 'Content-Type': 'text/plain' } })
    }
    catch {}
  }

  const track = (name, data) => {
    if (typeof name === 'string')
      return send({ ...payload(), name, data })
    if (typeof name === 'function')
      return send(name(payload()))
    if (name && typeof name === 'object')
      return send(name)
    return send(payload())
  }

  const identify = (id, data) => {
    if (typeof id === 'string')
      identity = id
    else if (id?.id)
      identity = id.id
    return send({ ...payload(), data: typeof id === 'object' ? id : data }, 'identify')
  }

  const onNavigate = (url) => {
    if (!url)
      return
    currentRef = currentUrl
    currentUrl = normalize(url)
    if (currentUrl !== currentRef)
      setTimeout(track, 300)
  }

  const hook = (method) => {
    const original = history[method]
    history[method] = function (...args) {
      const result = original.apply(this, args)
      onNavigate(args[2])
      return result
    }
  }

  // <a data-umami-event="signup" data-umami-event-plan="pro">: tracked on click, props from data-umami-event-*.
  const onClick = (event) => {
    const el = event.target?.closest?.('[data-umami-event]')
    if (!el)
      return
    const data = {}
    for (const name of el.getAttributeNames()) {
      const match = name.match(/^data-umami-event-([\w-]+)$/)
      if (match)
        data[match[1]] = el.getAttribute(name)
    }
    track(el.getAttribute('data-umami-event'), data)
  }

  window.umami = { track, identify }

  if (autoTrack) {
    track()
    hook('pushState')
    hook('replaceState')
    window.addEventListener('popstate', () => onNavigate(location.href))
  }
  document.addEventListener('click', onClick, true)
})()
