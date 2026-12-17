import {expect,it} from 'vitest';
import {logoCandidates,screenshotCandidates} from './listingScreenshot';
it('prioritizes the product overview and excludes games, brand marks and test captures',()=>{
    const paths=['platform/public/games/pool/screenshot-1.png','press-kit/logo.png','screenshots/tests/login.png','platform/public/brand/friend-view.png','docs/screenshots/dashboard.png'];
    const files=paths.map(path=>({path,size:3000,type:'blob',sha:'abcd'}));
    expect(screenshotCandidates(files).map(file=>file.path)).toEqual([paths[4],paths[3]]);
});

it('only takes matching company marks from public brand folders',()=>{
    const files=['platform/public/brand/playbound-logo-120.png','public/brand/other-logo.png','private/public/brand/playbound-logo.png','public/games/playbound-logo.png'].map(path=>({path,size:500,type:'blob',sha:'abc'}));
    expect(logoCandidates(files,'https://playbound.club')).toEqual([files[0]]);
});
