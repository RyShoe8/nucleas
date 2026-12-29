// Shared with the remote planner. Never accept matching rules from a web page.
export const listingFieldGroups = [['companyname','businessname','productname','softwarename','communityname','websitename','companywebsitename','productsoftwarename','sitename','listingname'],['website','websiteurl','websitelink','websiteurlrequired','companywebsite','companyurl','url','siteurl','businesswebsite'],['email','emailaddress','youremail','contactemail','contactemailaddress'],['description','jobdescription','companydescription','businessdescription','listingdescription','communitydescription','productdescription','websitedescription'],['tagline','shortdescription','shortdescriptor'],['category','primarycategory','suggestedprimarycategory'],['yourname','contactname','fullname']];
export function validPacket(value) {
  if(!value||value.version!==1||typeof value.title!=='string'||value.title.length>200||!Array.isArray(value.fields)||value.fields.length>40)return false;
  try {
    const url=new URL(value.url);
    const host=url.hostname.replace(/\.$/,'');
    if(url.protocol!=='https:'||url.username||url.password||url.port&&url.port!=='443'||!host.includes('.')||/^(localhost|.*\.(?:local|localhost|internal|lan|home))$/.test(host)||/^\d+\.\d+\.\d+\.\d+$/.test(host)||host.includes(':'))return false;
  }catch{return false;}
  if(value.execute && (!/^[a-f0-9]{64}$/.test(value.executionToken)||typeof value.target!=='string'||!value.target.startsWith('https://')))return false;
  return value.fields.every(field=>field&&typeof field.label==='string'&&field.label.length<=200&&typeof field.value==='string'&&field.value.length<=10000&&!/password|secret|token|verification code/i.test(field.label));
}
export const originPattern=packet=>new URL(packet.url).origin+'/*';
