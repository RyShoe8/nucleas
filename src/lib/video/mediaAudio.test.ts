import {expect,it} from 'vitest';
import {movieHasNoAudio} from './mediaAudio';
it('distinguishes a verified silent movie from missing metadata and undecodable audio',()=>{
  const make=(info:unknown)=>({project:{items:{1:{name:'abc.mp4',kind:{Media:{info}}}}}});
  expect(movieHasNoAudio(make({kind:'Movie',audio_streams:[]}),'abc')).toBe(true);
  expect(movieHasNoAudio(make({kind:'Movie',audio_streams:[{codec:'AAC'}]}),'abc')).toBe(false);
  expect(movieHasNoAudio(make({kind:'Movie'}),'abc')).toBe(false);
  expect(movieHasNoAudio(make({kind:'Movie',audio_streams:[]}),'another-company')).toBe(false);
  expect(movieHasNoAudio(null,'abc')).toBe(false);
});
