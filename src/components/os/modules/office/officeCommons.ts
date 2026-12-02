/** Floor anchors and approach positions shared by rendering and navigation. */
export const COMMONS = {
    pool: { point: { x: 880, y: 430 }, width: 180, height: 126 },
    coffee: { point: { x: 800, y: 215 }, width: 150, height: 115 },
    water: { point: { x: 960, y: 225 }, width: 67, height: 110 },
    gaming: { point: { x: 1140, y: 290 }, width: 170, height: 145 },
    couch: { point: { x: 1140, y: 500 }, width: 190, height: 115 },
    reception: { point: { x: 320, y: 620 }, width: 120, height: 70 },
} as const;
export const POOL_PLACES = [{ x: 750, y: 410 }, { x: 1010, y: 410 }] as const;
export const COMMONS_HALL_Y = 650;
export const COMMONS_SIDE_AISLE = 1020;
