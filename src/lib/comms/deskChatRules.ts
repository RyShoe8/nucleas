/** The key that gives each person exactly one desk conversation with each teammate. */
export const deskKey = (role: string, userId: string) => `desk:${role}:${userId}`;
