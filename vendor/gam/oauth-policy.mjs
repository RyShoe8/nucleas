// Enforce the network again on the actual request, after URL normalization.
export function permit(network,input,init,operations=new Set(),approved=false){
    const url=new URL(input);
    if(!/^\d+$/.test(network)||url.username||url.password||url.port||url.protocol!=='https:')return false;
    const method=init.method||'GET';
    if(url.hostname==='ads.google.com'){
        const codes=[...String(init.body).matchAll(/<ns1:networkCode>([^<]*)<\/ns1:networkCode>/g)];
        return method==='POST'&&/^\/apis\/ads\/publisher\/v\d+\/\w+Service$/.test(url.pathname)&&
            codes.length===1&&codes[0][1]===network;
    }
    if(url.hostname!=='admanager.googleapis.com'||/%(?:2f|5c|25)/i.test(url.pathname))return false;
    // Report-run operation IDs are global. Permit only exact IDs returned to this worker.
    if(method==='GET'&&operations.has(url.pathname)&&!url.search)return true;
    const prefix='/v1/networks/'+network;
    if(!url.pathname.startsWith(prefix))return false;
    const tail=url.pathname.slice(prefix.length);
    if(method==='GET')return !tail||tail.startsWith('/')||tail.startsWith(':');
    if(approved && ['POST','PATCH'].includes(method) && /^\/[a-zA-Z][a-zA-Z0-9]*(?:\/[a-zA-Z0-9_-]+)*(?::[a-zA-Z]+)?$/.test(tail))
        return [...url.searchParams.keys()].every(k=>k==='updateMask');
    return method==='POST'&&/^(?::run(?:AvailabilityForecast|DeliveryForecast|TrafficData)|\/reports(?:\/\d+:run)?|\/lineItems\/\d+\/creatives\/\d+:preview)$/.test(tail);
}
