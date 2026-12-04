import {describe,it,expect} from 'vitest';
import {columnWidth} from './ColumnDivider';
describe('Comms column sizing',()=>{
 it('bounds the summary width and retains at least 320 pixels for reading',()=>{
  expect(columnWidth(900,900)).toBe(580);expect(columnWidth(100,900)).toBe(240);expect(columnWidth(500,1200)).toBe(500);expect(columnWidth(NaN)).toBe(360);
 });
});
