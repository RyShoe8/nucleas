const {execFileSync,spawn}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const dir=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'nucleas-fixture-'));
const exe=path.join(dir,'Fixture.exe'),src=path.join(dir,'Fixture.cs');
const helper=path.resolve(__dirname,'../native/bin/Operator.exe');
const call=request=>JSON.parse(execFileSync(helper,[],{input:JSON.stringify(request),windowsHide:true,timeout:10000}));
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function test(){
  const fw=path.join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319');
  execFileSync(path.join(fw,'csc.exe'),['/nologo','/main:FixtureEntry','/out:'+exe,'/reference:System.Web.Extensions.dll','/reference:System.Windows.Forms.dll','/reference:System.Drawing.dll',
    ...['UIAutomationClient.dll','UIAutomationTypes.dll','WindowsBase.dll'].map(f=>'/reference:'+path.join(fw,'WPF',f)),
    ...['VisualFixture.cs','../native/Visual.cs','../native/Operator.cs'].map(f=>path.resolve(__dirname,f))],{windowsHide:true,stdio:'inherit'});
  execFileSync(exe,[],{windowsHide:true,stdio:'inherit',timeout:12000});
  fs.writeFileSync(src, String.raw`
using System;
using System.Windows.Forms;
class Fixture:Form{
 protected override bool ShowWithoutActivation {get{return true;}}
 [STAThread] static void Main(){
  var f=new Fixture{Text="Nucleas operator fixture",Opacity=0.01,Width=300,Height=180};
  var a=new ComboBox{Left=20,Top=25,Width=200,AccessibleName="Filter",DropDownStyle=ComboBoxStyle.DropDownList};
  a.Items.Add("One");a.Items.Add("Two");f.Controls.Add(a);
  var observed=new CheckBox{Left=160,Top=70,AccessibleName="Expanded",Enabled=false};f.Controls.Add(observed);
  a.DropDown+=(s,e)=>{observed.Enabled=true;};
  f.Controls.Add(new TextBox{Top=70,Left=20,AccessibleName="Search"});
  f.Controls.Add(new TextBox{Top=100,Left=20,AccessibleName="Private",UseSystemPasswordChar=true});
  var t=new Timer{Interval=15000};t.Tick+=(s,e)=>f.Close();t.Start();Application.Run(f);
 }
}`);
  execFileSync(path.join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
    ['/nologo','/target:winexe','/out:'+exe,'/reference:System.Windows.Forms.dll',src],{windowsHide:true});
  const child=spawn(exe,[],{windowsHide:true});
  try{
    let win;
    for(let i=0;i<6&&!win;i++){
      await sleep(300);
      win=call({mode:'list'}).find(w=>w.pid===child.pid&&w.name.includes('Nucleas operator fixture'));
    }
    assert(win,'Fixture unavailable');
    const scope={pid:win.pid,window:win.key,mode:'inspect'};
    const frame=call(scope);
    assert(frame.controls,'Could not read fixture');
    assert.match(frame.app,/^[A-F0-9]{64}$/);
    assert.equal(call(scope).app,frame.app);
    assert(!frame.controls.some(c=>c.label==='Private'));
    assert(frame.controls.some(c=>c.ops.includes('fill')));
    const combo=frame.controls.find(c=>c.ops.includes('expand'));
    assert(combo,'Missing expandable fixture control');
    const action={...scope,mode:'act',navigate:true,id:combo.id,action:'expand',layout:frame.layout};
    assert(call({...action,layout:'stale'}).error);
    assert(call(action).applied);
    await sleep(180);
    assert(call(scope).controls.some(c=>c.label==='Expanded'&&c.on===false&&c.ops.includes('check')));
    assert(call(action).error);
    console.log('Windows UI Automation passed selection, password exclusion, stale rejection, expansion and replay rejection');
  }finally{
    if(child.exitCode===null){const closed=new Promise(resolve=>child.once('close',resolve));child.kill();await closed;}
  }
}
test().finally(()=>{for(const name of [src,exe])fs.rmSync(name,{force:true});fs.rmdirSync(dir)});
