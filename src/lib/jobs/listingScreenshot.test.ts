import {expect,it} from 'vitest';
import {screenshotCandidates} from './listingScreenshot';
it('prioritizes the product overview and excludes games, brand marks and test captures',()=>{
    const paths=['platform/public/games/pool/screenshot-1.png','press-kit/logo.png','screenshots/tests/login.png','platform/public/brand/friend-view.png','docs/screenshots/dashboard.png'];
    const files=paths.map(path=>({path,size:3000,type:'blob',sha:'abcd'}));
    expect(screenshotCandidates(files).map(file=>file.path)).toEqual([paths[4],paths[3]]);
});
