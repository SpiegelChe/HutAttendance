const isMakePreview =
  '__PREVIEW_IFRAME_INITIAL_OPTIONS__' in window ||
  /(?:^|\.)makeproxy(?:-[a-z0-9]+)?\.figma\.site$/.test(window.location.hostname)

if (isMakePreview && !('getModifierState' in Event.prototype)) {
  // Make's capture listener also sees keydown events without a KeyboardEvent
  // prototype. Provide a fallback without overriding native modifier handling.
  Object.defineProperty(Event.prototype, 'getModifierState', {
    configurable: true,
    get(this: Event) {
      return this.type === 'keydown' ? getFallbackModifierState : undefined
    },
  })
}

function getFallbackModifierState(this: Partial<KeyboardEvent>, modifier: string) {
  switch (modifier) {
    case 'Alt': return this.altKey === true
    case 'Control': return this.ctrlKey === true
    case 'Meta': return this.metaKey === true
    case 'Shift': return this.shiftKey === true
    default: return false
  }
}
