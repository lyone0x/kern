export interface UpdateState {
  revision: number
  status: string
  current: string
  kind: string
  automatic: boolean
  candidate: { version: string; name: string; size: number; digest: string; releaseURL: string } | null
  received: number
  code: string
  message: string
  retryAt: string
  checkedAt: string
}
export interface UpdatePort {
  state(): Promise<UpdateState>
  check(): Promise<UpdateState>
  download(): Promise<UpdateState>
  cancel(): Promise<void>
  automatic(value: boolean): Promise<void>
  reveal(): Promise<void>
  prepare(): Promise<void>
  abortInstall(): Promise<void>
  install(): Promise<void>
  listen(callback: (state: UpdateState) => void): Promise<() => void>
}
