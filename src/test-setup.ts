// jsdom has no IntersectionObserver. This one reports every element in view
// at once, so content that loads on sight (gallery previews) loads in tests.
class InViewObserver {
  constructor(private callback: IntersectionObserverCallback) {}
  observe(target: Element) {
    this.callback(
      [{ isIntersecting: true, target } as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    )
  }
  unobserve() {}
  disconnect() {}
  takeRecords() {
    return []
  }
}

globalThis.IntersectionObserver ??=
  InViewObserver as unknown as typeof IntersectionObserver

// jsdom has no animations either. These finish at once. Some tests run in Node.
if (typeof window !== "undefined") {
  Element.prototype.animate ??= () => {
    const animation = { onfinish: null as (() => void) | null, cancel() {} }
    queueMicrotask(() => animation.onfinish?.())
    return animation as unknown as Animation
  }
  window.matchMedia ??= (() => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  })) as unknown as typeof matchMedia
}
