using System;
using System.Linq;
using System.Collections.Generic;
using System.Diagnostics;
using System.Text;
using System.Windows.Automation;
using System.Web.Script.Serialization;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Windows.Forms;

// Accessibility patterns or explicitly approved window-local gestures.
partial class Operator {
    [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr handle);
    [DllImport("user32.dll")] static extern bool IsIconic(IntPtr handle);
    [DllImport("user32.dll")] static extern bool IsWindowEnabled(IntPtr handle);
    static JavaScriptSerializer json=new JavaScriptSerializer();
    static string Hash(string s){using(var h=SHA256.Create())return BitConverter.ToString(h.ComputeHash(Encoding.UTF8.GetBytes(s))).Replace("-","");}
    delegate bool Visit(IntPtr h,IntPtr data);
    [DllImport("user32.dll")] static extern bool EnumWindows(Visit visit,IntPtr data);
    [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr h,out int pid);
    [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetWindowText(IntPtr h,StringBuilder buf,int size);
    static string Title(IntPtr h){var b=new StringBuilder(2048);GetWindowText(h,b,b.Capacity);return b.ToString();}
    static bool Eligible(Process p,IntPtr h){
        int pid;GetWindowThreadProcessId(h,out pid);
        if(pid!=p.Id)return false;
        return h!=IntPtr.Zero && IsWindowVisible(h) && IsWindowEnabled(h) && !IsIconic(h)
          && !System.Text.RegularExpressions.Regex.IsMatch(p.ProcessName,@"^(?:electron|nucleas|explorer|cmd|conhost|powershell.*|pwsh|windowsterminal|regedit|mmc|taskmgr|credentialuibroker|consent|mstsc|keepass.*|1password|bitwarden|shellexperiencehost|searchhost|startmenuexperiencehost|applicationframehost|systemsettings|lockapp|lsass|logonui|winlogon|dwm|textinputhost|chrome|firefox|msedge|brave|opera|code|devenv)$",System.Text.RegularExpressions.RegexOptions.IgnoreCase);
    }
    static string Key(Process p,IntPtr h){return Hash(p.Id+"|"+p.StartTime.ToUniversalTime().Ticks+"|"+h+"|"+Title(h));}
    static string Clean(string s){return new string((s??"").Where(c=>!Char.IsControl(c)&&Char.GetUnicodeCategory(c)!=System.Globalization.UnicodeCategory.Format).Take(72).ToArray()).Trim();}
    [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
    struct InputStamp {public uint size,time;}
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern bool GetLastInputInfo(ref InputStamp info);
    [System.Runtime.InteropServices.DllImport("user32.dll")] static extern IntPtr GetForegroundWindow();
    static uint Tick(){var info=new InputStamp{size=8};if(!GetLastInputInfo(ref info))throw new Exception();return info.time;}
    public class Request {public uint inputTick{get;set;} public int x{get;set;} public int y{get;set;} public int toX{get;set;} public int toY{get;set;} public string mode{get;set;} public string window{get;set;} public string id{get;set;} public string action{get;set;} public string value{get;set;} public string layout{get;set;} public int pid{get;set;} public bool navigate{get;set;}}
    static object Run(Request req,bool authorized=false){
        if(req.mode=="list"){
            var windows=new List<object>();
            int sessionId=Process.GetCurrentProcess().SessionId;
            EnumWindows((h,data)=>{
                try{
                    if(!IsWindowVisible(h)||IsIconic(h)||Title(h).Length==0)return true;
                    int pid;GetWindowThreadProcessId(h,out pid);
                    using(var p=Process.GetProcessById(pid)){
                        if(p.SessionId==sessionId&&Eligible(p,h))
                            windows.Add(new {pid=p.Id,key=Key(p,h),name=Clean(p.ProcessName+" - "+Title(h))});
                    }
                }catch{}
                return true;
            },IntPtr.Zero);
            return windows;
        }
        using(var p=Process.GetProcessById(req.pid)){
            // A dropdown can temporarily become Process.MainWindowHandle.
            var handle=IntPtr.Zero;
            EnumWindows((h,data)=>{
                if(Eligible(p,h)&&Key(p,h)==req.window){handle=h;return false;}
                return true;
            },IntPtr.Zero);
            if(handle==IntPtr.Zero)throw new Exception();
            var root=AutomationElement.FromHandle(handle);
            if(req.mode=="preview"||req.mode=="point"||req.mode=="manual"){
                if(root.FindFirst(TreeScope.Descendants,new PropertyCondition(AutomationElement.IsPasswordProperty,true))!=null)throw new Exception();
                return Visual(req,p,handle);
            }
            var bounds=root.Current.BoundingRectangle;
            var controls=new List<object>();
            var targets=new Dictionary<string,Action>();
            var labels=new Dictionary<string,string>();
            var clock=Stopwatch.StartNew();
            var queue=new Queue<AutomationElement>();
            queue.Enqueue(root);
            var walker=TreeWalker.ControlViewWalker;
            int visited=0;
            while(queue.Count>0 && visited++<420 && controls.Count<80){
                if(clock.ElapsedMilliseconds>6500)throw new Exception();
                var el=queue.Dequeue();
                var c=el.Current;
                if(c.ProcessId!=p.Id || c.IsPassword || !c.IsEnabled || c.IsOffscreen)continue;
                string label=Clean(c.Name);
                if(System.Text.RegularExpressions.Regex.IsMatch(label,@"password|captcha|security check|verification code|credit card|one.time|authorization code",System.Text.RegularExpressions.RegexOptions.IgnoreCase))throw new Exception();
                var r=c.BoundingRectangle;
                if(r.IsEmpty||r.Width<3||r.Height<3||!bounds.IntersectsWith(r))continue;
                var kind=c.ControlType.ProgrammaticName.Replace("ControlType.","");
                var ops=new List<string>(); double? scroll=null; bool? selected=null, on=null;
                object pattern;
                var id=Hash(string.Join(".",el.GetRuntimeId())+"|"+kind+"|"+c.AutomationId+"|"+label);
                Action<string,Action> add=(op,fn)=>{ops.Add(op);targets[id+op]=fn;labels[id+op]=kind+" "+label;};
                if(kind!="Edit"&&kind!="Document"&&el.TryGetCurrentPattern(ExpandCollapsePattern.Pattern,out pattern)){
                    var e=(ExpandCollapsePattern)pattern;
                    if(e.Current.ExpandCollapseState==ExpandCollapseState.Collapsed)add("expand",e.Expand);
                    if(e.Current.ExpandCollapseState==ExpandCollapseState.Expanded)add("collapse",e.Collapse);
                }
                if((kind=="TabItem"||kind=="ListItem"||kind=="RadioButton"||kind=="TreeItem")&&el.TryGetCurrentPattern(SelectionItemPattern.Pattern,out pattern)){
                    var s=(SelectionItemPattern)pattern;
                    selected=s.Current.IsSelected;
                    if(!selected.Value)add("select",s.Select);
                }
                if(kind=="CheckBox"&&el.TryGetCurrentPattern(TogglePattern.Pattern,out pattern)){
                    var t=(TogglePattern)pattern;
                    if(t.Current.ToggleState!=ToggleState.Indeterminate)on=t.Current.ToggleState==ToggleState.On;
                    add(t.Current.ToggleState==ToggleState.On?"uncheck":"check",t.Toggle);
                }
                if((kind=="Edit"||kind=="Document")&&el.TryGetCurrentPattern(ValuePattern.Pattern,out pattern)){
                    var v=(ValuePattern)pattern;
                    if(!v.Current.IsReadOnly){
                        var before=v.Current.Value;
                        if(before.Length<=5000){
                            id=Hash(id+"|"+before);
                            add(before.Length==0?"fill":"replace",()=>{if(v.Current.Value!=before)throw new Exception();v.SetValue(req.value);if(v.Current.Value!=req.value)throw new Exception();});
                        }
                    }
                }
                if(kind=="Slider"&&el.TryGetCurrentPattern(RangeValuePattern.Pattern,out pattern)){
                    var range=(RangeValuePattern)pattern;
                    var info=range.Current;
                    if(!info.IsReadOnly&&info.Maximum>info.Minimum){
                        var delta=info.SmallChange>0?info.SmallChange:(info.Maximum-info.Minimum)/100;
                        id=Hash(id+"|"+info.Value);
                        if(info.Value<info.Maximum)add("increase",()=>range.SetValue(Math.Min(info.Maximum,info.Value+delta)));
                        if(info.Value>info.Minimum)add("decrease",()=>range.SetValue(Math.Max(info.Minimum,info.Value-delta)));
                    }
                }
                if(el.TryGetCurrentPattern(ScrollPattern.Pattern,out pattern)){
                    var s=(ScrollPattern)pattern;
                    if(s.Current.VerticallyScrollable){
                        scroll=s.Current.VerticalScrollPercent;
                        if(s.Current.VerticalScrollPercent<100)add("down",()=>s.Scroll(ScrollAmount.NoAmount,ScrollAmount.LargeIncrement));
                        if(s.Current.VerticalScrollPercent>0)add("up",()=>s.Scroll(ScrollAmount.NoAmount,ScrollAmount.LargeDecrement));
                    }
                }
                if((kind=="Button"||kind=="MenuItem"||kind=="SplitButton"||kind=="Hyperlink")&&label.Length>0&&el.TryGetCurrentPattern(InvokePattern.Pattern,out pattern))add("invoke",((InvokePattern)pattern).Invoke);
                if(ops.Count>0 || selected==true)controls.Add(new {id,kind,label,ops,selected,on,scroll,x=(int)(r.Left-bounds.Left),y=(int)(r.Top-bounds.Top),w=(int)r.Width,h=(int)r.Height});
                if(kind=="Edit")continue;
                for(var child=walker.GetFirstChild(el);child!=null&&queue.Count+visited<420;child=walker.GetNextSibling(child))queue.Enqueue(child);
            }
            var layout=Hash(json.Serialize(controls));
            if(req.mode=="inspect")return new {layout,controls,inputTick=Tick(),app=Hash(p.MainModule.FileName.ToLowerInvariant())};
            string k=req.id+req.action;
            if(req.mode!="act"||layout!=req.layout||!targets.ContainsKey(k))throw new Exception();
            if((req.action=="fill"||req.action=="replace")&&(String.IsNullOrWhiteSpace(req.value)||req.value.Length>500))throw new Exception();
            string text=Clean(Title(handle))+"\n\n"+req.action+"  "+labels[k]+(req.action=="fill"||req.action=="replace"?"\n\n"+req.value:"");
            if(req.navigate && (req.action=="expand"||req.action=="up"||req.action=="down"))authorized=true;
            if(!authorized){
                if(MessageBox.Show(text,"Nucleas - allow this one action?",MessageBoxButtons.OKCancel,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2,MessageBoxOptions.DefaultDesktopOnly)!=DialogResult.OK)return new {cancelled=true};
                return Run(req,true);
            }
            p.Refresh();
            if(!Eligible(p,handle)||Key(p,handle)!=req.window)throw new Exception();
            if(req.navigate && GetForegroundWindow()==handle && Tick()!=req.inputTick)return new {interrupted=true};
            targets[k]();
            return new {applied=true};
        }
    }
    [STAThread] static void Main(){
        SetProcessDPIAware();
        Console.InputEncoding=new UTF8Encoding(false);
        Console.OutputEncoding=new UTF8Encoding(false);
        try{ Console.Write(json.Serialize(Run(json.Deserialize<Request>(Console.In.ReadToEnd())))); }
        catch{ Console.Write("{\"error\":\"Window changed or unavailable. Refresh before continuing.\"}"); }
    }
}
