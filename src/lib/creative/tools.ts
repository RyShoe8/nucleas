import tools from './tools.json';
/** Web tools and the generated desktop taskbar menu share this catalog. */
export const CREATIVE_TOOLS = tools as {id:string;title:string;detail:string;moduleId:string;payload:Record<string,string>}[];
