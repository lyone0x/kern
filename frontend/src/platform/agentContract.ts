export interface Activity { id: string; taskId?: string; callId?: string; errorCode?: string; time: string; action: string; path: string; sectionId?: string; beforeVersion?: string; version: string; status: string; canRollback?: boolean; undoOf?: string; recoveryError?: string; recovered?: boolean }
export interface AgentTask { id: string; name: string; status: string; paused?: boolean; archived?: boolean; created: string; updated: string }
export interface AgentState { id: string; paused: boolean; activities: Activity[]; tasks?: AgentTask[]; calls?: Activity[] }
export interface Probe { id: string; path: string }
export interface Inspection { path:string; content:string; start:number; end:number }
export interface AgentPort {
  inspect(id:string):Promise<Inspection>; authorizeTakeover(id:string):Promise<void>
  retryRecovery(): Promise<void>; archive(id: string, archived: boolean): Promise<void>
  state(): Promise<AgentState>; pause(value: boolean): Promise<void>; pauseTask(id: string, value: boolean): Promise<void>; undo(id: string): Promise<void>
  merge(id: string, version: string, draft: string): Promise<string>; finish(id: string, accepted: boolean): Promise<void>
  answer(id: string, kind: string, version: string): Promise<void>
  listen(handlers: { probe(p: Probe): void; release(p: Probe): void; activity(a: Activity): void }): Promise<() => void>
}
