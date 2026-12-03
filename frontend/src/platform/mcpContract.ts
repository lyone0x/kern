export interface MCPState { enabled: boolean; running: boolean; port: number; token: string; urls: string[]; error: string }
export interface MCPPort {
  state(): Promise<MCPState>
  configure(enabled: boolean, port: number): Promise<MCPState>
  resetToken(): Promise<MCPState>
}
