import {importEditorFile,type CraftApi} from './client';
import {isBundledBumper} from './bumperAssets';
export async function loadPlayBoundBumpers(api:CraftApi, names:string[]) {
  for(const name of new Set(names)) {
    if(!isBundledBumper(name) || name.includes('/')) throw Error('Unknown PlayBound bumper.');
    const response=await fetch('/video-studio/playbound/'+name);
    if(!response.ok) throw Error('Could not load the PlayBound bumper.');
    await importEditorFile(api,'filmcraft',new File([await response.blob()],name,{type:'video/mp4'}));
  }
}
