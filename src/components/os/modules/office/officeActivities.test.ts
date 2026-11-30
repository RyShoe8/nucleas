import { describe, expect, it } from 'vitest';
import { AMENITIES, validVisits, type OfficeVisit } from './officeActivities';
import { buildOffice } from './officeState';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

describe('shared office activities', () => {
    it('returns members to their desks when real work or a review needs them', () => {
        const rooms = buildOffice({ companies: [{ id: 'owned', name: 'Company', relationship: 'owned' }, { id: 'client', name: 'Client', relationship: 'client' }], jobs: [], activity: [], today: [], assignments: [{companyId:'owned',role:'design',active:true,displayName:'Designer'},{companyId:'client',role:'marketing',active:true,displayName:'Marketer'}] });
        const visits: OfficeVisit[] = [
            { companyId: 'owned', role: 'design', amenity: 'pool' },
            { companyId: 'client', role: 'marketing', amenity: 'gaming' },
        ];
        expect(validVisits(visits, rooms)).toHaveLength(2);
        rooms.find(r => r.companyId === 'owned')!.desks.find(d => d.role === 'design')!.state = 'working';
        expect(validVisits(visits, rooms)).toEqual([visits[1]]);
        rooms.find(r => r.companyId === 'client')!.desks.find(d => d.role === 'marketing')!.state = 'waiting';
        expect(validVisits(visits, rooms)).toEqual([]);
        expect(validVisits(visits, [])).toEqual([]);
    });
    it('ships small transparent furnishings for every selectable amenity', async () => {
        let total = 0;
        for (const name of Object.keys(AMENITIES)) {
            const buffer = await readFile(path.join(process.cwd(), 'public/office/amenities', `${name}.webp`));
            const metadata = await sharp(buffer).metadata();
            expect(metadata).toMatchObject({ width: 384, height: 384, hasAlpha: true });
            total += buffer.length;
        }
        expect(total).toBeLessThan(400_000);
    });
    it('ships complete transparent directional staff and furniture atlases within the transfer budget',async()=>{
        let bytes=0;
        for(const name of ['staff','studio']){
            const buffer=await readFile(path.join(process.cwd(),'public/office/pixel',`${name}-atlas.webp`));bytes+=buffer.length;
            expect(await sharp(buffer).metadata()).toMatchObject({width:1536,height:1024,hasAlpha:true});
            const {data,info}=await sharp(buffer).ensureAlpha().raw().toBuffer({resolveWithObject:true});
            for(let cell=0;cell<24;cell++){
                let visible=0,clear=0;
                for(let y=0;y<256;y++)for(let x=0;x<256;x++){const alpha=data[((Math.floor(cell/6)*256+y)*info.width+(cell%6)*256+x)*4+3];if(alpha>180)visible++;if(alpha===0)clear++;}
                expect(visible).toBeGreaterThan(1000);expect(clear).toBeGreaterThan(1000);
            }
        }
        expect(bytes).toBeLessThan(3_000_000);
    });
});
