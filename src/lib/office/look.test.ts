import { expect, it } from 'vitest';
import { cleanLook } from './look';
it('keeps known style names, colours and a sane height only', () => {
  expect(cleanLook({ hair: 'bun', topColor: '#E2603E', height: 1.034, evil: 'x', skin: 'url(javascript:1)' })).toEqual({ hair: 'bun', topColor: '#E2603E', height: 1.03 });
  expect(cleanLook({ height: 3 })).toBeNull();
  expect(cleanLook('bun')).toBeNull();
  expect(cleanLook([])).toBeNull();
});
