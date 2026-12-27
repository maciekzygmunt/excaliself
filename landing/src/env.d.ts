/// <reference types="astro/client" />

interface Window {
  // OpenPanel's queue function, set in Layout.astro.
  op?: (...args: unknown[]) => void
}
