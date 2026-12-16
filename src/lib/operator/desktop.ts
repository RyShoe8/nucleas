export type Gesture={action:'click'|'doubleClick'|'rightClick'|'scrollUp'|'scrollDown'|'drag';x:number;y:number;toX?:number;toY?:number};
export type DesktopRequest={mode:'preview'|'manual'}|({mode:'point'}&Gesture)|{mode:'pick'|'stop'|'inspect'|'navigate'}|{mode:'act';layout:string;id:string;action:string;navigate?:boolean;value?:string};
export type DesktopControl={scroll?:number|null;selected?:boolean|null;on?:boolean|null;id:string;ops:string[];kind:string;label:string;x:number;y:number;w:number;h:number};
export type DesktopFrame={app?:string;image?:string;dispatched?:boolean;name:string;layout:string;controls:DesktopControl[];changed?:boolean;cancelled?:boolean;stopped?:boolean};

// Only this vocabulary may leave the selected window. Never send title, control
// values, document contents, UIA runtime IDs or arbitrary accessibility names.
const vocabulary=new Set('preview search next previous filter sort find view back home insert layout format refresh details options play pause zoom in out show more expand collapse settings tools edit file image text media export video audio color size page library layers timeline review project list table data results chart design content help'.split(' '));
const kinds=new Set('TabItem ListItem TreeItem RadioButton CheckBox Button Edit ComboBox Pane Group List Window Tree DataGrid Table ScrollBar Custom MenuItem SplitButton Hyperlink Slider'.split(' '));
export function abstractControls(controls:DesktopControl[]){
    return controls.map(({kind,label,ops,x,y,w,h},index)=>({index,kind:kinds.has(kind)?kind:'Other',ops,x,y,w,h,
        label:label.toLowerCase().split(/[^a-z]+/).filter(w=>vocabulary.has(w)).slice(0,4).join(' ')}));
}
export function validProposal(answer:string,controls:ReturnType<typeof abstractControls>){
    const match=/^(\d{1,2}) (\w+)$/.exec(answer.trim());
    if(!match)return;
    const control=controls[Number(match[1])];
    if(control?.ops.includes(match[2]))return {index:control.index,action:match[2]};
}
