import type { UpdatePort, UpdateState } from './updateContract'
const api = () => import('../../bindings/github.com/lyone0x/kern/internal/service/updateservice')
export const desktopUpdate: UpdatePort = {
  state: async () => (await api()).GetState(),
  check: async () => (await api()).Check(),
  download: async () => (await api()).Download(),
  cancel: async () => (await api()).Cancel(),
  automatic: async value => (await api()).SetAutomatic(value),
  reveal: async () => (await api()).RevealDownload(),
  prepare: async () => (await api()).Prepare(),
  abortInstall: async () => (await api()).AbortInstall(),
  install: async () => (await api()).Install(),
  async listen(callback) { const { Events } = await import('@wailsio/runtime'); return Events.On('update:state', event => callback(event.data as UpdateState)) },
}
