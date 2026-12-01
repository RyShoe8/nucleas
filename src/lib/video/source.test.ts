import {describe,it,expect} from 'vitest';
import {videoSourceReferences} from './source';
describe('portable editor sources',()=>{
  const id='a'.repeat(24);
  it('finds immutable media references in both actual editor schema shapes',()=>{
    expect(videoSourceReferences(JSON.stringify({schema_version:19,project:{items:{8:{kind:{Media:{media:{File:{path:`/files/${id}.png`}}}}}}}}),'fcproj')).toEqual([id]);
    expect(videoSourceReferences(JSON.stringify({schema:1,items:{2:{path:`/files/${id}.mp4`}}}),'ecproj')).toEqual([id]);
  });
  it('rejects unmanaged footage before a save can look portable',()=>{
    expect(()=>videoSourceReferences(JSON.stringify({schema:1,items:{2:{path:'/files/local-recording.mp4'}}}),'ecproj')).toThrow(/Import media/);
    expect(()=>videoSourceReferences(JSON.stringify({schema:1,items:{2:{path:'https://example.com/clip.mp4'}}}),'ecproj')).toThrow();
    expect(()=>videoSourceReferences('{}','fcproj')).toThrow();
  });
});
