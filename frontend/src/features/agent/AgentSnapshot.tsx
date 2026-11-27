import {useLayoutEffect,useRef} from 'react'
import { EditorView, Decoration, lineNumbers } from '@codemirror/view'
import { EditorState,RangeSetBuilder } from '@codemirror/state'
import {codeTheme} from '../../editor/codeTheme'
import type {Inspection} from '../../platform/agentContract'

export default function Snapshot({view,id}:{view:Inspection;id:string}){const host=useRef<HTMLDivElement>(null);useLayoutEffect(()=>{if(!host.current)return;const doc=EditorState.create({doc:view.content}).doc;const start=Math.min(Math.max(view.start,1),doc.lines),end=Math.min(Math.max(start,view.end),doc.lines);const marks=new RangeSetBuilder<Decoration>();const mark=Decoration.line({class:'agent-changed-line'});for(let n=start;n<=end;n++){const pos=doc.line(n).from;marks.add(pos,pos,mark)};const cm=new EditorView({parent:host.current,state:EditorState.create({doc,extensions:[lineNumbers(),EditorState.readOnly.of(true),EditorView.editable.of(false),EditorView.contentAttributes.of({'aria-label':'Agent 版本（只读）',tabindex:'0'}),EditorView.decorations.of(marks.finish()),codeTheme]})});cm.dispatch({effects:EditorView.scrollIntoView(doc.line(start).from,{y:'center'})});return()=>cm.destroy()},[id,view]);return <div className="agent-snapshot" ref={host}/>}
