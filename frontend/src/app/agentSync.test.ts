import { beforeEach,expect,it,vi } from 'vitest'
import type { Activity } from '../platform/agentContract'
const native=vi.hoisted(()=>({kind:'wails',agent:{state:vi.fn(),merge:vi.fn(),finish:vi.fn()}}));vi.mock('../platform',()=>({platform:native}))
import { useAppStore } from './store'
import { reviewPatch } from './agentSync'
import { useAgent } from './agentState'
const a:Activity={id:'patch',time:'',path:'C:\\Notes\\A.md',sectionId:'A',action:'doc patch',status:'staged',version:'next'}
beforeEach(()=>{native.agent.state.mockResolvedValue({id:'test',paused:false,activities:[]});vi.clearAllMocks();useAgent.setState({reviewing:false,error:''});useAppStore.setState({startup:'ready',closingWindow:false,composing:false,tabs:['d'],activeId:'d',documents:{d:{id:'d',path:a.path,name:'A.md',content:'human',savedContent:'base',revision:1,reloadVersion:0,mode:'source',saveState:'idle',sizeBytes:4,modTime:1,version:'disk',forceCM6:false}}})})
it('never accepts a late merge over newer typing',async()=>{let finish!:(s:string)=>void;native.agent.merge.mockImplementation(()=>new Promise(r=>{finish=r}));const op=reviewPatch(a,true);useAppStore.getState().editDocument('d','last keystroke');finish('obsolete');await op;expect(useAppStore.getState().documents.d.content).toBe('last keystroke');expect(native.agent.finish).not.toHaveBeenCalled()})
it('accepts into the draft only, retains disk baseline',async()=>{native.agent.merge.mockResolvedValue('both');await reviewPatch(a,true);expect(useAppStore.getState().documents.d).toMatchObject({content:'both',savedContent:'base',revision:2});expect(native.agent.finish).toHaveBeenCalledWith('patch',true)})
