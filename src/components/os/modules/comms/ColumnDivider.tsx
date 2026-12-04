'use client';
import {useEffect,useRef,useState} from 'react';
import styles from './Comms.module.css';
export function columnWidth(value:number,available=1000){return Math.round(Math.max(240,Math.min(Number.isFinite(value)?value:360,640,Math.max(240,available-320))));}
export default function ColumnDivider({userId}:{userId:string}){
 const ref=useRef<HTMLDivElement>(null),drag=useRef<{x:number;width:number}|null>(null),current=useRef(360);
 const [width,setWidth]=useState(360);
 const key=`nucleas.comms.column:${userId}`;
 const apply=(value:number)=>{const el=ref.current;if(!el)return;const next=columnWidth(value,el.parentElement?.clientWidth);current.current=next;el.closest<HTMLElement>('[data-comms-layout]')?.style.setProperty('--comms-list-width',`${next}px`);el.setAttribute('aria-valuenow',String(next));};
 const save=()=>{setWidth(current.current);try{localStorage.setItem(key,String(current.current));}catch{}};
 useEffect(()=>{let value=360;try{const stored=localStorage.getItem(key);if(stored)value=Number(stored);}catch{}current.current=columnWidth(value);ref.current?.closest<HTMLElement>('[data-comms-layout]')?.style.setProperty('--comms-list-width',`${current.current}px`);setWidth(current.current);},[key]);
 return <div ref={ref} role="separator" tabIndex={0} aria-label="Resize conversation summary column" aria-orientation="vertical" aria-valuemin={240} aria-valuemax={640} aria-valuenow={width} title="Drag to resize. Double-click to reset." className={styles.columnDivider}
 onPointerDown={e=>{if(e.button!==0)return;const el=e.currentTarget;drag.current={x:e.clientX,width:el.previousElementSibling?.getBoundingClientRect().width??width};el.setPointerCapture(e.pointerId);e.preventDefault();}}
 onPointerMove={e=>{if(drag.current)apply(drag.current.width+e.clientX-drag.current.x);}}
 onPointerUp={e=>{if(!drag.current)return;drag.current=null;save();if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);}}
 onPointerCancel={()=>{drag.current=null;save();}} onLostPointerCapture={()=>{if(drag.current){drag.current=null;save();}}}
 onDoubleClick={()=>{apply(360);save();}}
 onKeyDown={e=>{if(!['ArrowLeft','ArrowRight','Home','End'].includes(e.key))return;e.preventDefault();apply(e.key==='Home'?240:e.key==='End'?640:current.current+(e.key==='ArrowLeft'?-20:20));save();}}/>;
}
