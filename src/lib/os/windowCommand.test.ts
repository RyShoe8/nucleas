import { expect,it } from 'vitest';
import { parseWindowCommand } from './windowCommand';
const windows=[{id:'comms:{}',moduleId:'comms',title:'Comms',active:false,minimized:false}];
it('only permits bounded actions on observed windows',()=>{
 expect(parseWindowCommand('{"action":"close","id":"comms:{}"}',windows)).toEqual({action:'close',id:'comms:{}'});
 expect(parseWindowCommand('{"action":"close","id":"foreign"}',windows)).toBeNull();
 expect(parseWindowCommand('{"action":"delete","id":"comms:{}"}',windows)).toBeNull();
 expect(parseWindowCommand('not json',windows)).toBeNull();
 expect(parseWindowCommand('{"action":"none"}',windows)).toEqual({action:'none'});
 expect(parseWindowCommand('{"action":"clarify","message":"Which company window?"}',windows)).toMatchObject({action:'clarify'});
});
