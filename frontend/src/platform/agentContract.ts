export interface Activity { id: string; time: string; action: string; path: string; sectionId?: string; beforeVersion?: string; version: string; status: string; canRollback?: boolean; undoOf?: string }
export interface AgentState { id: string; paused: boolean; activities: Activity[] }
export interface Probe { id: string; path: string }
export interface Inspection { path:string; content:string; start:number; end:number }
export interface AgentPort {
  inspect(id:string):Promise<Inspection>; authorizeTakeover(id:string):Promise<void>
  state(): Promise<AgentState>; pause(value: boolean): Promise<void>; undo(id: string): Promise<void>
  merge(id: string, version: string, draft: string): Promise<string>; finish(id: string, accepted: boolean): Promise<void>
  answer(id: string, kind: string, version: string): Promise<void>
  listen(handlers: { probe(p: Probe): void; release(p: Probe): void; activity(a: Activity): void }): Promise<() => void>
}
