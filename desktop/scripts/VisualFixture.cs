using System;
using System.Drawing;
using System.Windows.Forms;
using System.Diagnostics;
using System.Threading;

partial class Operator {
    class Pad : Panel {
        public int moves;
        protected override void WndProc(ref Message msg){
            if(msg.Msg==0x200&&msg.WParam.ToInt32()==1)moves++;
            base.WndProc(ref msg);
        }
    }
    [STAThread] static void VerifyGestures(){
        SetProcessDPIAware();
        var ready=new ManualResetEvent(false);
        IntPtr hwnd=IntPtr.Zero;
        int presses=0,drags=0,rights=0,wheels=0,doubles=0;
        Form f=null;
        var ui=new Thread(()=>{
            f=new Form{Text="Disposable Nucleas visual fixture",Width=330,Height=260,StartPosition=FormStartPosition.Manual,Location=new Point(-10000,-10000),ShowInTaskbar=false};
            var panel=new Pad{BackColor=Color.Blue,Left=10,Top=10,Width=190,Height=170};
            f.Controls.Add(panel);
            panel.MouseDown+=(s,e)=>{if(e.Button==MouseButtons.Left)presses++;else if(e.Button==MouseButtons.Right)rights++;};
            panel.MouseMove+=(s,e)=>{drags=panel.moves;};
            panel.MouseWheel+=(s,e)=>wheels+=e.Delta;
            panel.MouseDoubleClick+=(s,e)=>doubles++;
            f.Shown+=(s,e)=>{hwnd=f.Handle;ready.Set();};
            Application.Run(f);
        });
        ui.IsBackground=true;ui.SetApartmentState(ApartmentState.STA);ui.Start();
        if(!ready.WaitOne(4000))throw new Exception("Fixture failed to start");
        try{
            Thread.Sleep(200);string first;
            using(var b=Snapshot(hwnd))first=Encode(b);
            f.Invoke(new Action(()=>{f.Controls[0].BackColor=Color.Red;f.Refresh();}));Thread.Sleep(300);
            using(var b=Snapshot(hwnd))if(Encode(b)==first)throw new Exception("Unchanged image");
            using(var p=Process.GetCurrentProcess()){
                Rect r;GetClientRect(hwnd,out r);
                var req=new Request{mode="point",window=Key(p,hwnd),action="click",layout=Hash(Key(p,hwnd)+"|"+r.right+"|"+r.bottom+"|"+first)};
                bool blocked=false;
                try{Visual(req,p,hwnd);}catch{blocked=true;}
                if(!blocked||presses!=0)throw new Exception("Stale image accepted");
                var a=ScalePoint(hwnd,200,200);var z=ScalePoint(hwnd,400,400);
                foreach(var op in new[]{"click","doubleClick","rightClick","drag","scrollDown"})Dispatch(hwnd,p.Id,op,a,z);
            }
            Console.WriteLine("clicks {0}, double {1}, right {2}, drag {3}, wheel {4}",presses,doubles,rights,drags,wheels);
            if(presses<3||rights!=1||drags!=16||wheels!=-120||doubles!=1)throw new Exception("Gesture missing");
        }finally{f.Invoke(new Action(f.Close));ui.Join(2000);}
    }
    public static void TestVisual(){VerifyGestures();}
}
class FixtureEntry { [STAThread] public static void Main(){Operator.TestVisual();} }
