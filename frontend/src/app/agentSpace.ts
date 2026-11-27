import { create } from 'zustand'
import { useAppStore } from './store'
import { useAgent } from './agentState'
import { platform } from '../platform'
export const useSpace=create<{agent:boolean; selected:string|null; flow:boolean; files:boolean}>(()=>({agent:false,selected:null,flow:true,files:true}))
let returnFocus: HTMLElement | null=null
export function toggleSpace(enter=!useSpace.getState().agent){if(!platform.agent || enter===useSpace.getState().agent)return
 if(enter){const s=useAppStore.getState();if(s.startup!=='ready'||s.composing||s.closeRequest||s.closingWindow||s.overlay)return;returnFocus=document.activeElement instanceof HTMLElement?document.activeElement:null; useSpace.setState({agent:true,...(window.innerWidth<1024?{files:false,flow:false}:{})})}
 else {useSpace.setState({agent:false});const before=returnFocus;requestAnimationFrame(()=>{if(!useSpace.getState().agent&&before?.isConnected)before.focus({preventScroll:true})})}}
export function selectActivity(id:string){useSpace.setState({selected:id,...(window.innerWidth<1024?{flow:false,files:false}:{})})}
export function toggleAgentPane(side:'left'|'right'){const k=side==='left'?'files':'flow',other=side==='left'?'flow':'files';useSpace.setState(s=>({[k]:!s[k],...(window.innerWidth<1024&&!s[k]?{[other]:false}:{})}))}
export function useSelection(){const records=useAgent(s=>s.session.activities),id=useSpace(s=>s.selected);return records.find(a=>a.id===id)??records.find(a=>a.path)??records[0]}
