import { z } from 'zod';
export const humanInputSchema = z.discriminatedUnion('type', [
    z.object({ type: z.literal('click'), x: z.number().finite().min(0).max(10000), y: z.number().finite().min(0).max(10000) }).strict(),
    z.object({ type: z.literal('text'), text: z.string().max(1000) }).strict(),
    z.object({ type: z.literal('key'), key: z.enum(['Enter','Tab','Backspace','Delete','Escape','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Home','End','PageUp','PageDown','Control+a']) }).strict(),
    z.object({ type: z.literal('scroll'), deltaY: z.number().finite().min(-2000).max(2000), x:z.number().finite().min(0).max(10000).optional(), y:z.number().finite().min(0).max(10000).optional() }).strict(),
    z.object({ type:z.literal('drag'), x:z.number().finite().min(0).max(10000), y:z.number().finite().min(0).max(10000), toX:z.number().finite().min(0).max(10000), toY:z.number().finite().min(0).max(10000) }).strict(),
]);
