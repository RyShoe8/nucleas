import sharp from 'sharp';
import type {abstractControls} from './desktop';

// Render only ordinal numbers and control bounds. Even a hostile accessibility
// label cannot introduce XML, file paths, or remote resources.
export async function desktopMap(controls:ReturnType<typeof abstractControls>){
    const left=Math.min(...controls.map(c=>c.x)),top=Math.min(...controls.map(c=>c.y));
    const scale=Math.min(960/Math.max(1,...controls.map(c=>c.x+c.w-left)),680/Math.max(1,...controls.map(c=>c.y+c.h-top)),2);
    const shapes=[...controls].sort((a,b)=>b.w*b.h-a.w*a.h).map(c=>{
        const x=Math.round((c.x-left)*scale)+12,y=Math.round((c.y-top)*scale)+12;
        const color=c.ops.includes('fill')?'#04785a':c.ops.includes('expand')?'#905100':'#264e76';
        return `<rect x="${x}" y="${y}" width="${Math.max(18,c.w*scale)}" height="${Math.max(16,c.h*scale)}" rx="3" stroke="${color}" fill="#ffffff"/><text x="${x+2}" y="${y+13}" font-family="sans-serif" font-size="13" fill="${color}">${Number(c.index)}</text>`;
    });
    const png=await sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1000" height="720"><rect width="100%" height="100%" fill="#ebf0f4"/>${shapes.join('')}</svg>`)).png().toBuffer();
    return 'data:image/png;base64,'+png.toString('base64');
}
